import type {
  MedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http"
import { ContainerRegistrationKeys } from "@medusajs/framework/utils"
import {
  completeCartWorkflow,
  createCartWorkflow,
  createPaymentCollectionForCartWorkflow,
  createPaymentSessionsWorkflow,
} from "@medusajs/medusa/core-flows"
import { addGiftCardToCartWorkflow } from "@medusajs/loyalty-plugin/workflows"
import { z } from "zod"
import {
  getDefaultStoreContext,
  lookupGiftCardSnapshot,
  resolveCartEligibilityItems,
} from "../../../../lib/eligibility"
import {
  evaluateGiftCardApplication,
  validateStock,
} from "../../../../lib/eligibility-rules"
import { storefrontEventBus } from "../../../../lib/events"
import { maskGiftCardCode } from "../../../../lib/masking"

const CheckoutSchema = z.object({
  items: z
    .array(
      z.object({
        variant_id: z.string().min(1),
        quantity: z.number().int().positive(),
      })
    )
    .min(1, "Your cart is empty. Add at least one item before checking out."),
  gift_card_code: z.string().optional(),
  idempotency_key: z.string().min(8).max(128),
  customer_email: z.string().email().optional(),
})

interface CheckoutReceipt {
  orderId: string
  displayId: number | string
  currencyCode: string
  subtotal: number
  paidByGiftCard: number
  paidSeparately: number
  updatedCardBalance: number | null
  maskedGiftCardCode: string | null
  items: Array<{
    title: string
    sku: string
    quantity: number
    unitPrice: number
    lineTotal: number
  }>
  createdAt: string
}

/**
 * In-process idempotency registry preventing duplicate checkouts from
 * double-clicks, retries, or concurrent requests sharing an idempotency key.
 * For multi-node deployments, back this with Redis or a Postgres unique table.
 */
const globalKey = "__brewpoints_idempotency__"
const globalObj = globalThis as typeof globalThis & {
  [globalKey]?: {
    completed: Map<string, CheckoutReceipt>
    inFlight: Map<string, Promise<CheckoutReceipt>>
  }
}

const idempotencyStore =
  globalObj[globalKey] ??
  (globalObj[globalKey] = {
    completed: new Map(),
    inFlight: new Map(),
  })

/**
 * POST /store/brewpoints/checkout
 *
 * Re-verifies product eligibility, live inventory stock, gift card expiry,
 * currency, and remaining balance strictly on the backend before completing
 * checkout via Medusa's built-in Cart, Payment, Order, and Loyalty workflows:
 *
 *   1. createCartWorkflow
 *   2. addGiftCardToCartWorkflow (@medusajs/loyalty-plugin)
 *   3. createPaymentCollectionForCartWorkflow
 *   4. createPaymentSessionsWorkflow (pp_system_default for simulated remainder)
 *   5. completeCartWorkflow (triggers loyalty-plugin hooks that atomically
 *      lock & debit the backing store_credit_account and link Order ↔ GiftCard!)
 *
 * Any rejected/failed checkout leaves stock and gift card balance untouched.
 */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const parsed = CheckoutSchema.safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({
      code: "INVALID_REQUEST",
      message:
        parsed.error.issues[0]?.message ||
        "Invalid checkout request payload.",
      issues: parsed.error.issues,
    })
    return
  }

  const { items: requestedItems, gift_card_code, idempotency_key, customer_email } =
    parsed.data
  const rawCode = gift_card_code?.trim() || undefined

  // Return cached receipt if this idempotency key already succeeded
  const existing = idempotencyStore.completed.get(idempotency_key)
  if (existing) {
    res.json({ receipt: existing, duplicatePrevented: true })
    return
  }

  // Coalesce concurrent requests with the same idempotency key
  const pending = idempotencyStore.inFlight.get(idempotency_key)
  if (pending) {
    try {
      const receipt = await pending
      res.json({ receipt, duplicatePrevented: true })
      return
    } catch (err: any) {
      res.status(err?.statusCode || 400).json({
        code: err?.code || "CHECKOUT_FAILED",
        message: err?.message || "Checkout failed.",
      })
      return
    }
  }

  const execute = async (): Promise<CheckoutReceipt> => {
    const container = req.scope
    const query = container.resolve(ContainerRegistrationKeys.QUERY)
    const { regionId, currencyCode, salesChannelId } =
      await getDefaultStoreContext(container)

    // 1. Load authoritative items (prices, stock, accepts_gift_cards) from DB
    const { items, missingVariantIds } = await resolveCartEligibilityItems(
      container,
      requestedItems,
      currencyCode
    )

    if (missingVariantIds.length > 0) {
      const err: any = new Error(
        "One or more products in your cart are unavailable or unpublished."
      )
      err.statusCode = 400
      err.code = "UNAVAILABLE_PRODUCT"
      throw err
    }

    if (items.length === 0) {
      const err: any = new Error(
        "Your cart is empty. Add items before checking out."
      )
      err.statusCode = 400
      err.code = "EMPTY_CART"
      throw err
    }

    // 2. Re-verify live stock levels
    const stockCheck = validateStock(items)
    if (!stockCheck.ok) {
      const err: any = new Error(stockCheck.message)
      err.statusCode = 409
      err.code = "OUT_OF_STOCK"
      throw err
    }

    const subtotal = items.reduce(
      (sum, item) => sum + item.unitPrice * item.quantity,
      0
    )

    // 3. Re-verify gift card eligibility, expiry, currency, and balance
    let paidByGiftCard = 0
    let paidSeparately = subtotal
    let maskedGiftCardCode: string | null = null
    let expectedBalanceAfter: number | null = null

    if (rawCode) {
      const cardSnapshot = await lookupGiftCardSnapshot(container, rawCode)
      const evaluation = evaluateGiftCardApplication(
        items,
        cardSnapshot,
        currencyCode,
        new Date()
      )

      if (!evaluation.valid) {
        const err: any = new Error(
          evaluation.message || "Gift card cannot be applied to this order."
        )
        err.statusCode = 400
        err.code = evaluation.code || "INVALID_GIFT_CARD"
        err.ineligibleItems = evaluation.ineligibleItems
        throw err
      }

      paidByGiftCard = evaluation.amountCovered
      paidSeparately = evaluation.amountDue
      expectedBalanceAfter = evaluation.projectedBalance
      maskedGiftCardCode = cardSnapshot
        ? maskGiftCardCode(cardSnapshot.code)
        : null
    }

    // 4. Create Medusa Cart in INR region with verified line items
    const { result: cart } = await createCartWorkflow(container).run({
      input: {
        region_id: regionId,
        sales_channel_id: salesChannelId,
        currency_code: currencyCode,
        email: customer_email || "guest@brewpoints.local",
        items: items.map((item) => ({
          variant_id: item.variantId,
          quantity: item.quantity,
          requires_shipping: false,
        })),
        metadata: {
          source: "brewpoints-storefront",
          idempotency_key,
        },
      },
    })

    // 5. Apply gift card using standard @medusajs/loyalty-plugin workflow
    if (rawCode) {
      await addGiftCardToCartWorkflow(container).run({
        input: {
          cart_id: cart.id,
          code: rawCode,
        },
      })
    }

    // 6. Initialize payment collection + system payment session for simulated payment
    const { result: paymentCollection } =
      await createPaymentCollectionForCartWorkflow(container).run({
        input: {
          cart_id: cart.id,
        },
      })

    await createPaymentSessionsWorkflow(container).run({
      input: {
        payment_collection_id: paymentCollection.id,
        provider_id: "pp_system_default",
      },
    })

    // 7. Complete cart — loyalty-plugin hooks atomically lock & debit the
    //    store_credit_account and link the created Order to the Gift Card!
    const { result: completed } = await completeCartWorkflow(container).run({
      input: {
        id: cart.id,
      },
    })

    const orderId = (completed as any)?.id
    if (!orderId) {
      const err: any = new Error(
        "Order completion did not return an order ID. No gift card balance was deducted."
      )
      err.statusCode = 500
      err.code = "ORDER_CREATION_FAILED"
      throw err
    }

    const { data: orders } = await query.graph({
      entity: "order",
      fields: ["id", "display_id", "created_at"],
      filters: { id: orderId },
    })
    const order = orders?.[0]

    // Read authoritative updated balance from Store Credit Module ledger
    let updatedCardBalance: number | null = null
    if (rawCode) {
      const refreshedCard = await lookupGiftCardSnapshot(container, rawCode)
      updatedCardBalance = refreshedCard
        ? refreshedCard.value
        : expectedBalanceAfter
    }

    // Broadcast stock change to all open storefronts immediately
    storefrontEventBus.emit({
      type: "inventory.updated",
    })

    const receipt: CheckoutReceipt = {
      orderId,
      displayId: order?.display_id ?? orderId,
      currencyCode,
      subtotal,
      paidByGiftCard,
      paidSeparately,
      updatedCardBalance,
      maskedGiftCardCode,
      items: items.map((item) => ({
        title: item.title,
        sku: item.sku,
        quantity: item.quantity,
        unitPrice: item.unitPrice,
        lineTotal: item.unitPrice * item.quantity,
      })),
      createdAt: order?.created_at
        ? String(order.created_at)
        : new Date().toISOString(),
    }

    idempotencyStore.completed.set(idempotency_key, receipt)
    return receipt
  }

  const promise = execute()
  idempotencyStore.inFlight.set(idempotency_key, promise)

  try {
    const receipt = await promise
    res.json({ receipt })
  } catch (err: any) {
    const status = err?.statusCode || 400
    if (status >= 500) {
      console.error("[brewpoints] Unexpected checkout error:", err)
    }
    res.status(status).json({
      code: err?.code || "CHECKOUT_FAILED",
      message:
        err?.message ||
        "Checkout failed. No stock or gift card balance was consumed.",
      ineligibleItems: err?.ineligibleItems,
    })
  } finally {
    idempotencyStore.inFlight.delete(idempotency_key)
  }
}
