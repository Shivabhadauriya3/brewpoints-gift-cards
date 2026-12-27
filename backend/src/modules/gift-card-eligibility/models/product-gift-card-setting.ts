import { model } from "@medusajs/framework/utils"

/**
 * Custom data model extending the Medusa Product Module via a Module Link.
 *
 * Notice we do NOT alter Medusa's core `product` table directly and do NOT
 * store eligibility in fragile metadata JSON. This model lives inside its own
 * isolated module (`giftCardEligibility`) with its own database migration.
 *
 * Extensibility note (see ARCHITECTURE.md):
 * To support category-level rules in the future, a sibling
 * `CategoryGiftCardRule` model can be added to this same module and linked
 * to `ProductModule.linkable.productCategory` with zero core changes.
 */
export const ProductGiftCardSetting = model.define("product_gift_card_setting", {
  id: model.id({ prefix: "pgcs" }).primaryKey(),
  accepts_gift_cards: model.boolean().default(true),
})
