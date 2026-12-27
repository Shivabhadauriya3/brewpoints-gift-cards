import type {
  MedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http"
import { z } from "zod"
import {
  getDefaultStoreContext,
  lookupGiftCardSnapshot,
  resolveCartEligibilityItems,
} from "../../../../../lib/eligibility"
import { evaluateGiftCardApplication } from "../../../../../lib/eligibility-rules"
import { maskGiftCardCode } from "../../../../../lib/masking"

const PreviewRequestSchema = z.object({
  items: z
    .array(
      z.object({
        variant_id: z.string().min(1),
        quantity: z.number().int().positive(),
      })
    )
    .default([]),
  gift_card_code: z.string().optional(),
})

/**
 * POST /store/brewpoints/gift-cards/preview
 *
 * Strictly read-only preview endpoint! Does NOT mutate cart, stock, or gift
 * card balance. All subtotal, coverage, amount due, and projected balance
 * calculations execute here on the backend using authoritative database records
 * from the Product Module, `giftCardEligibility` link, Loyalty Module, and
 * Store Credit Module. Internal `note` is never returned.
 */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const parsed = PreviewRequestSchema.safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({
      message: "Invalid preview request payload.",
      issues: parsed.error.issues,
    })
    return
  }

  const { currencyCode } = await getDefaultStoreContext(req.scope)
  const { items, missingVariantIds } = await resolveCartEligibilityItems(
    req.scope,
    parsed.data.items,
    currencyCode
  )

  if (missingVariantIds.length > 0) {
    res.status(400).json({
      valid: false,
      hasGiftCard: false,
      code: "UNAVAILABLE_PRODUCT",
      message:
        "One or more items in your cart are no longer available. Please refresh your cart.",
      subtotal: 0,
      amountCovered: 0,
      amountDue: 0,
      currentBalance: 0,
      projectedBalance: 0,
      currencyCode,
    })
    return
  }

  const subtotal = items.reduce(
    (sum, item) => sum + item.unitPrice * item.quantity,
    0
  )

  const ineligibleItems = items
    .filter((i) => !i.acceptsGiftCards)
    .map((i) => ({
      productId: i.productId,
      variantId: i.variantId,
      title: i.title,
      sku: i.sku,
    }))

  const rawCode = parsed.data.gift_card_code?.trim()

  // Cart quote only (no gift card entered)
  if (!rawCode) {
    res.json({
      valid: items.length > 0,
      hasGiftCard: false,
      ineligibleItems,
      subtotal,
      amountCovered: 0,
      amountDue: subtotal,
      currentBalance: 0,
      projectedBalance: 0,
      currencyCode,
    })
    return
  }

  const giftCard = await lookupGiftCardSnapshot(req.scope, rawCode)
  const evaluation = evaluateGiftCardApplication(
    items,
    giftCard,
    currencyCode,
    new Date()
  )

  res.json({
    ...evaluation,
    hasGiftCard: true,
    maskedCode: giftCard ? maskGiftCardCode(giftCard.code) : undefined,
    expiresAt: giftCard?.expiresAt ?? null,
    currencyCode,
  })
}
