import {
  ContainerRegistrationKeys,
  Modules,
} from "@medusajs/framework/utils"
import type { MedusaContainer } from "@medusajs/framework/types"
import { GIFT_CARD_ELIGIBILITY_MODULE } from "../modules/gift-card-eligibility"
import type GiftCardEligibilityModuleService from "../modules/gift-card-eligibility/service"
import type {
  CartEligibilityItem,
  GiftCardSnapshot,
} from "./eligibility-rules"

export interface StorefrontProductDTO {
  id: string
  variantId: string
  title: string
  description: string | null
  sku: string
  unitPrice: number
  currencyCode: string
  stock: number
  acceptsGiftCards: boolean
  updatedAt: string | null
}

const upsertLocks = new Map<string, Promise<unknown>>()

async function withProductLock<T>(productId: string, fn: () => Promise<T>): Promise<T> {
  const prev = upsertLocks.get(productId) ?? Promise.resolve()
  let release!: () => void
  const next = new Promise<void>((resolve) => {
    release = resolve
  })
  upsertLocks.set(productId, prev.then(() => next))
  await prev
  try {
    return await fn()
  } finally {
    release()
    if (upsertLocks.get(productId) === next) {
      upsertLocks.delete(productId)
    }
  }
}

/**
 * Retrieve the saved `accepts_gift_cards` setting for a product via the
 * Product ↔ giftCardEligibility module link. Defaults to `true` when no
 * row exists yet (new products default to Yes per spec).
 */
export async function getProductAcceptsGiftCards(
  container: MedusaContainer,
  productId: string
): Promise<{ settingId: string | null; acceptsGiftCards: boolean; updatedAt: string | null }> {
  const query = container.resolve(ContainerRegistrationKeys.QUERY)
  const { data } = await query.graph({
    entity: "product",
    fields: [
      "id",
      "product_gift_card_setting.id",
      "product_gift_card_setting.accepts_gift_cards",
      "product_gift_card_setting.updated_at",
    ],
    filters: { id: productId },
  })

  const linked = data?.[0]?.product_gift_card_setting
  if (!linked) {
    // Fallback check against the link entity directly (guards against cache/shape quirks)
    const { data: links } = await query.graph({
      entity: "product_product_gift_card_setting",
      fields: [
        "product_id",
        "product_gift_card_setting_id",
        "product_gift_card_setting.id",
        "product_gift_card_setting.accepts_gift_cards",
        "product_gift_card_setting.updated_at",
      ],
      filters: { product_id: productId },
    })
    const first = links?.[0]?.product_gift_card_setting
    if (!first) {
      return { settingId: null, acceptsGiftCards: true, updatedAt: null }
    }
    return {
      settingId: first.id,
      acceptsGiftCards: Boolean(first.accepts_gift_cards),
      updatedAt: first.updated_at ? String(first.updated_at) : null,
    }
  }

  return {
    settingId: linked.id,
    acceptsGiftCards: Boolean(linked.accepts_gift_cards),
    updatedAt: linked.updated_at ? String(linked.updated_at) : null,
  }
}

/**
 * Upsert and link a `ProductGiftCardSetting` record for a given product.
 * Race-safe: serialized per product and handles concurrent link creation
 * gracefully (e.g., `product.created` subscriber racing with seed script).
 */
export async function setProductAcceptsGiftCards(
  container: MedusaContainer,
  productId: string,
  acceptsGiftCards: boolean
): Promise<{ settingId: string; acceptsGiftCards: boolean; updatedAt: string | null }> {
  return withProductLock(productId, async () => {
    const eligibilityService =
      container.resolve<GiftCardEligibilityModuleService>(
        GIFT_CARD_ELIGIBILITY_MODULE
      )
    const link = container.resolve(ContainerRegistrationKeys.LINK)

    const current = await getProductAcceptsGiftCards(container, productId)
    if (current.settingId) {
      const updated = await eligibilityService.updateProductGiftCardSettings({
        id: current.settingId,
        accepts_gift_cards: acceptsGiftCards,
      })
      return {
        settingId: updated.id,
        acceptsGiftCards: Boolean(updated.accepts_gift_cards),
        updatedAt: updated.updated_at
          ? String(updated.updated_at)
          : new Date().toISOString(),
      }
    }

    const created = await eligibilityService.createProductGiftCardSettings({
      accepts_gift_cards: acceptsGiftCards,
    })

    try {
      await link.create({
        [Modules.PRODUCT]: { product_id: productId },
        [GIFT_CARD_ELIGIBILITY_MODULE]: {
          product_gift_card_setting_id: created.id,
        },
      })
      return {
        settingId: created.id,
        acceptsGiftCards: Boolean(created.accepts_gift_cards),
        updatedAt: created.updated_at
          ? String(created.updated_at)
          : new Date().toISOString(),
      }
    } catch (err: any) {
      // Concurrent writer created the link first: clean up orphan & update winner
      await eligibilityService
        .deleteProductGiftCardSettings(created.id)
        .catch(() => {})
      const winner = await getProductAcceptsGiftCards(container, productId)
      if (!winner.settingId) throw err
      const updated = await eligibilityService.updateProductGiftCardSettings({
        id: winner.settingId,
        accepts_gift_cards: acceptsGiftCards,
      })
      return {
        settingId: updated.id,
        acceptsGiftCards: Boolean(updated.accepts_gift_cards),
        updatedAt: updated.updated_at
          ? String(updated.updated_at)
          : new Date().toISOString(),
      }
    }
  })
}

/**
 * Load all published storefront products with authoritative INR pricing,
 * live inventory stock from the Inventory Module, and saved gift card
 * eligibility from the Product Module extension link.
 */
export async function listStorefrontProducts(
  container: MedusaContainer,
  currencyCode: string = "inr"
): Promise<StorefrontProductDTO[]> {
  const query = container.resolve(ContainerRegistrationKeys.QUERY)

  const { data: products } = await query.graph({
    entity: "product",
    fields: [
      "id",
      "title",
      "description",
      "status",
      "updated_at",
      "variants.id",
      "variants.sku",
      "variants.manage_inventory",
      "variants.prices.amount",
      "variants.prices.currency_code",
      "variants.inventory_items.inventory_item_id",
      "variants.inventory_items.inventory.location_levels.stocked_quantity",
      "variants.inventory_items.inventory.location_levels.reserved_quantity",
      "product_gift_card_setting.accepts_gift_cards",
      "product_gift_card_setting.updated_at",
    ],
    filters: {
      status: "published",
    },
  })

  const result: StorefrontProductDTO[] = []

  for (const product of products ?? []) {
    const variant = product.variants?.[0]
    if (!variant) continue

    const targetCurrency = currencyCode.toLowerCase()
    const prices = (variant as any).prices as
      | Array<{ amount?: number | string; currency_code?: string }>
      | undefined
    const priceEntry =
      prices?.find((p) => p.currency_code?.toLowerCase() === targetCurrency) ??
      prices?.[0]

    const unitPrice = priceEntry ? Number(priceEntry.amount) : 0
    const levels =
      ((variant as any).inventory_items?.[0]?.inventory?.location_levels as
        | Array<{ stocked_quantity?: number | string; reserved_quantity?: number | string }>
        | undefined) ?? []
    const stock = levels.reduce((sum: number, lvl) => {
      const stocked = Number(lvl.stocked_quantity ?? 0)
      const reserved = Number(lvl.reserved_quantity ?? 0)
      return sum + Math.max(0, stocked - reserved)
    }, 0)

    const linkedSetting = product.product_gift_card_setting
    const acceptsGiftCards =
      linkedSetting !== undefined && linkedSetting !== null
        ? Boolean(linkedSetting.accepts_gift_cards)
        : true

    result.push({
      id: product.id,
      variantId: variant.id,
      title: product.title,
      description: product.description ?? null,
      sku: variant.sku ?? "",
      unitPrice,
      currencyCode: priceEntry?.currency_code?.toLowerCase() ?? targetCurrency,
      stock,
      acceptsGiftCards,
      updatedAt: linkedSetting?.updated_at
        ? String(linkedSetting.updated_at)
        : product.updated_at
          ? String(product.updated_at)
          : null,
    })
  }

  return result.sort((a, b) => a.title.localeCompare(b.title))
}

/**
 * Resolve authoritative cart line items directly from the database.
 * Never trusts client-supplied prices, stock, or eligibility flags.
 */
export async function resolveCartEligibilityItems(
  container: MedusaContainer,
  requestedItems: Array<{ variant_id: string; quantity: number }>,
  currencyCode: string = "inr"
): Promise<{
  items: CartEligibilityItem[]
  missingVariantIds: string[]
}> {
  if (requestedItems.length === 0) {
    return { items: [], missingVariantIds: [] }
  }

  // Merge duplicate variant IDs safely
  const qtyByVariant = new Map<string, number>()
  for (const reqItem of requestedItems) {
    qtyByVariant.set(
      reqItem.variant_id,
      (qtyByVariant.get(reqItem.variant_id) ?? 0) + reqItem.quantity
    )
  }

  const allProducts = await listStorefrontProducts(container, currencyCode)
  const byVariant = new Map<string, StorefrontProductDTO>()
  for (const p of allProducts) {
    byVariant.set(p.variantId, p)
  }

  const items: CartEligibilityItem[] = []
  const missingVariantIds: string[] = []

  for (const [variantId, quantity] of qtyByVariant.entries()) {
    const product = byVariant.get(variantId)
    if (!product) {
      missingVariantIds.push(variantId)
      continue
    }
    items.push({
      productId: product.id,
      variantId: product.variantId,
      title: product.title,
      sku: product.sku,
      unitPrice: product.unitPrice,
      quantity,
      stock: product.stock,
      acceptsGiftCards: product.acceptsGiftCards,
    })
  }

  return { items, missingVariantIds }
}

/**
 * Look up a gift card by code using the Loyalty Module and compute its
 * authoritative remaining balance from the linked Store Credit Account
 * transaction ledger (`store_credit.retrieveAccountStats`).
 *
 * NOTE: Internal `note` is deliberately NOT included in the returned snapshot
 * so it can never leak onto storefront endpoints.
 */
export async function lookupGiftCardSnapshot(
  container: MedusaContainer,
  rawCode: string
): Promise<GiftCardSnapshot | null> {
  const code = rawCode.trim()
  if (!code) return null

  const query = container.resolve(ContainerRegistrationKeys.QUERY)
  const storeCreditService = container.resolve("store_credit") as {
    retrieveAccountStats: (input: {
      account_id: string
    }) => Promise<{ balance: number | string; credits: number | string; debits: number | string }>
  }

  const { data } = await query.graph({
    entity: "gift_cards",
    fields: [
      "id",
      "code",
      "status",
      "currency_code",
      "expires_at",
      "store_credit_account.id",
    ],
    filters: {
      code,
    },
  })

  const card = data?.[0]
  if (!card) return null

  let balance = 0
  const accountId = card.store_credit_account?.id
  if (accountId) {
    const stats = await storeCreditService.retrieveAccountStats({
      account_id: accountId,
    })
    balance = Number(stats?.balance ?? 0)
  }

  return {
    id: card.id,
    code: card.code,
    currencyCode: card.currency_code,
    value: balance,
    status: card.status,
    expiresAt: card.expires_at ? String(card.expires_at) : null,
  }
}

/**
 * Fetch the default INR region and sales channel created by the seed script.
 */
export async function getDefaultStoreContext(container: MedusaContainer): Promise<{
  regionId: string
  currencyCode: string
  salesChannelId: string
}> {
  const query = container.resolve(ContainerRegistrationKeys.QUERY)

  const { data: regions } = await query.graph({
    entity: "region",
    fields: ["id", "currency_code", "name"],
  })
  const inrRegion =
    regions?.find((r: any) => r.currency_code?.toLowerCase() === "inr") ??
    regions?.[0]

  if (!inrRegion) {
    throw new Error(
      "No region configured in Medusa. Run `npm --prefix backend run seed` first."
    )
  }

  const { data: channels } = await query.graph({
    entity: "sales_channel",
    fields: ["id", "name"],
  })
  const salesChannel = channels?.[0]
  if (!salesChannel) {
    throw new Error(
      "No sales channel configured in Medusa. Run `npm --prefix backend run seed` first."
    )
  }

  return {
    regionId: inrRegion.id,
    currencyCode: inrRegion.currency_code.toLowerCase(),
    salesChannelId: salesChannel.id,
  }
}
