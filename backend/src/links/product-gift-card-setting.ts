import { defineLink } from "@medusajs/framework/utils"
import ProductModule from "@medusajs/medusa/product"
import GiftCardEligibilityModule from "../modules/gift-card-eligibility"

/**
 * Links each Medusa Product (Product Module) to one ProductGiftCardSetting
 * (giftCardEligibility module).
 */
export default defineLink(
  ProductModule.linkable.product,
  GiftCardEligibilityModule.linkable.productGiftCardSetting
)
