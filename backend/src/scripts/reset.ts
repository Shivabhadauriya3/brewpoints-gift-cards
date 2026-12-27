import type { ExecArgs } from "@medusajs/framework/types"
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils"
import { deleteProductsWorkflow } from "@medusajs/medusa/core-flows"
import { setProductAcceptsGiftCards } from "../lib/eligibility"
import { storefrontEventBus } from "../lib/events"

const STARTING_STATE: Record<
  string,
  { stock: number; acceptsGiftCards: boolean }
> = {
  ESP: { stock: 10, acceptsGiftCards: true },
  CAP: { stock: 8, acceptsGiftCards: true },
  CLD: { stock: 6, acceptsGiftCards: true },
  PRM: { stock: 4, acceptsGiftCards: false },
  CKE: { stock: 12, acceptsGiftCards: true },
}

/**
 * Resets the BrewPoints starting inventory back to exact specification values:
 *   ESP: 10 (Yes), CAP: 8 (Yes), CLD: 6 (Yes), PRM: 4 (No), CKE: 12 (Yes)
 *
 * Set `RESET_EXTRA_PRODUCTS=true` to also delete products added during live
 * customization demos (such as Mocha / MOC).
 */
export default async function resetBrewPointsInventory({ container }: ExecArgs) {
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER)
  const query = container.resolve(ContainerRegistrationKeys.QUERY)
  const inventoryService = container.resolve(Modules.INVENTORY)

  const { data: products } = await query.graph({
    entity: "product",
    fields: [
      "id",
      "title",
      "variants.id",
      "variants.sku",
      "variants.inventory_items.inventory_item_id",
      "variants.inventory_items.inventory.location_levels.id",
      "variants.inventory_items.inventory.location_levels.location_id",
    ],
  })

  const extraProductIds: string[] = []

  for (const product of products ?? []) {
    const sku = product.variants?.[0]?.sku
    const target = sku ? STARTING_STATE[sku] : undefined

    if (!target) {
      if (process.env.RESET_EXTRA_PRODUCTS === "true") {
        extraProductIds.push(product.id)
      }
      continue
    }

    await setProductAcceptsGiftCards(
      container,
      product.id,
      target.acceptsGiftCards
    )

    const invItem = product.variants?.[0]?.inventory_items?.[0]
    const level = invItem?.inventory?.location_levels?.[0]
    if (invItem?.inventory_item_id && level?.location_id) {
      // Clear any open reservations so available stock equals exact target
      const reservations = await inventoryService.listReservationItems({
        inventory_item_id: invItem.inventory_item_id,
        location_id: level.location_id,
      })
      if (reservations.length > 0) {
        await inventoryService.deleteReservationItems(
          reservations.map((r) => r.id)
        )
      }
      await inventoryService.updateInventoryLevels([
        {
          inventory_item_id: invItem.inventory_item_id,
          location_id: level.location_id,
          stocked_quantity: target.stock,
        },
      ])
      logger.info(
        `[reset] ${sku} (${product.title}): stock=${target.stock}, accepts_gift_cards=${target.acceptsGiftCards}`
      )
    }
  }

  if (extraProductIds.length > 0) {
    await deleteProductsWorkflow(container).run({
      input: { ids: extraProductIds },
    })
    logger.info(
      `[reset] Removed ${extraProductIds.length} extra demo product(s).`
    )
  }

  storefrontEventBus.emit({ type: "inventory.updated" })
  logger.info("[reset] BrewPoints inventory reset complete.")
}
