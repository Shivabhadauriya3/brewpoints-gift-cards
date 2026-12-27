import type {
  MedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http"
import { z } from "zod"
import {
  getProductAcceptsGiftCards,
  setProductAcceptsGiftCards,
} from "../../../../../lib/eligibility"
import { storefrontEventBus } from "../../../../../lib/events"

const UpdateSettingSchema = z.object({
  accepts_gift_cards: z.boolean(),
})

/**
 * GET /admin/products/:id/gift-card-setting
 * Protected by Medusa Admin authentication middleware automatically.
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const productId = req.params.id
  const setting = await getProductAcceptsGiftCards(req.scope, productId)

  res.json({
    product_id: productId,
    accepts_gift_cards: setting.acceptsGiftCards,
    updated_at: setting.updatedAt,
  })
}

/**
 * POST /admin/products/:id/gift-card-setting
 * Authenticated shop owner toggles "Accepts gift cards" for any product.
 * Immediately broadcasts an SSE event so open storefronts update in < 2s.
 */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const productId = req.params.id
  const parsed = UpdateSettingSchema.safeParse(req.body)

  if (!parsed.success) {
    res.status(400).json({
      message: "Invalid request body. Expected { accepts_gift_cards: boolean }.",
      issues: parsed.error.issues,
    })
    return
  }

  const saved = await setProductAcceptsGiftCards(
    req.scope,
    productId,
    parsed.data.accepts_gift_cards
  )

  storefrontEventBus.emit({
    type: "eligibility.updated",
    productId,
    acceptsGiftCards: saved.acceptsGiftCards,
  })

  res.json({
    product_id: productId,
    accepts_gift_cards: saved.acceptsGiftCards,
    updated_at: saved.updatedAt,
  })
}
