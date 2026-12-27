import { MedusaService } from "@medusajs/framework/utils"
import { ProductGiftCardSetting } from "./models/product-gift-card-setting"

class GiftCardEligibilityModuleService extends MedusaService({
  ProductGiftCardSetting,
}) {}

export default GiftCardEligibilityModuleService
