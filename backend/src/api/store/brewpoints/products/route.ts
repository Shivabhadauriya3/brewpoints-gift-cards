import type {
  MedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http"
import { listStorefrontProducts } from "../../../../lib/eligibility"

/**
 * GET /store/brewpoints/products
 * Single catalogue source: reads published products directly from Medusa's
 * Product Module, inventory levels from the Inventory Module, and saved
 * `accepts_gift_cards` from the linked `giftCardEligibility` module.
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const products = await listStorefrontProducts(req.scope, "inr")
  res.json({ products })
}
