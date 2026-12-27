import type { SubscriberArgs, SubscriberConfig } from "@medusajs/framework"
import {
  getProductAcceptsGiftCards,
  setProductAcceptsGiftCards,
} from "../lib/eligibility"
import { storefrontEventBus } from "../lib/events"

/**
 * Product lifecycle subscriber:
 * 1. On `product.created`: ensure every newly created product immediately gets
 *    a linked `ProductGiftCardSetting` defaulting to `accepts_gift_cards = true`
 *    (Yes for new products, per spec), and broadcast to open storefronts.
 * 2. On `product.updated` / `product.deleted`: broadcast to open storefronts
 *    so changes made in Medusa Admin appear within 2 seconds without refresh.
 */
export default async function productEventsHandler({
  event,
  container,
}: SubscriberArgs<{ id: string }>) {
  const productId = event.data?.id
  if (!productId) return

  if (event.name === "product.created") {
    try {
      const current = await getProductAcceptsGiftCards(container, productId)
      if (!current.settingId) {
        await setProductAcceptsGiftCards(container, productId, true)
      }
    } catch (err) {
      console.error(
        `[brewpoints] Failed to initialize gift card setting for ${productId}:`,
        err
      )
    }
    storefrontEventBus.emit({
      type: "product.updated",
      productId,
      acceptsGiftCards: true,
    })
    return
  }

  storefrontEventBus.emit({
    type: "product.updated",
    productId,
  })
}

export const config: SubscriberConfig = {
  event: ["product.created", "product.updated", "product.deleted"],
}
