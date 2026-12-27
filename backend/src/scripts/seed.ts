import fs from "node:fs"
import path from "node:path"
import type { ExecArgs } from "@medusajs/framework/types"
import {
  ContainerRegistrationKeys,
  Modules,
  ProductStatus,
} from "@medusajs/framework/utils"
import {
  createApiKeysWorkflow,
  createInventoryLevelsWorkflow,
  createProductsWorkflow,
  createRegionsWorkflow,
  createSalesChannelsWorkflow,
  createStockLocationsWorkflow,
  createUsersWorkflow,
  linkSalesChannelsToApiKeyWorkflow,
  linkSalesChannelsToStockLocationWorkflow,
  updateStoresWorkflow,
} from "@medusajs/medusa/core-flows"
import { setProductAcceptsGiftCards } from "../lib/eligibility"

const STARTING_INVENTORY = [
  {
    sku: "ESP",
    title: "Espresso",
    handle: "espresso",
    description: "Rich, bold single-origin espresso shot pulled fresh to order.",
    unitPrice: 100,
    stock: 10,
    acceptsGiftCards: true,
  },
  {
    sku: "CAP",
    title: "Cappuccino",
    handle: "cappuccino",
    description: "Velvety steamed milk layered over a double espresso shot.",
    unitPrice: 180,
    stock: 8,
    acceptsGiftCards: true,
  },
  {
    sku: "CLD",
    title: "Cold Coffee",
    handle: "cold-coffee",
    description: "Chilled house brew blended smooth with milk and light cane sweetness.",
    unitPrice: 250,
    stock: 6,
    acceptsGiftCards: true,
  },
  {
    sku: "PRM",
    title: "Premium Coffee",
    handle: "premium-coffee",
    description: "Limited micro-lot single-estate pour-over. Excluded from gift card redemption.",
    unitPrice: 350,
    stock: 4,
    acceptsGiftCards: false,
  },
  {
    sku: "CKE",
    title: "Chocolate Cookie",
    handle: "chocolate-cookie",
    description: "Warm bakery cookie studded with dark couverture chocolate chunks.",
    unitPrice: 80,
    stock: 12,
    acceptsGiftCards: true,
  },
]

function writeStorefrontEnv(publishableKey: string) {
  const storefrontDir = path.resolve(process.cwd(), "..", "storefront")
  if (!fs.existsSync(storefrontDir)) return

  const envLocalPath = path.join(storefrontDir, ".env.local")
  const backendUrl =
    process.env.MEDUSA_BACKEND_URL || "http://localhost:9000"
  const content = [
    `NEXT_PUBLIC_MEDUSA_BACKEND_URL=${backendUrl}`,
    `NEXT_PUBLIC_MEDUSA_PUBLISHABLE_KEY=${publishableKey}`,
    "",
  ].join("\n")

  fs.writeFileSync(envLocalPath, content, "utf8")
  console.log(`[seed] Wrote publishable key to ${envLocalPath}`)
}

export default async function seedBrewPoints({ container }: ExecArgs) {
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER)
  const query = container.resolve(ContainerRegistrationKeys.QUERY)
  const link = container.resolve(ContainerRegistrationKeys.LINK)
  const storeService = container.resolve(Modules.STORE)
  const authService = container.resolve(Modules.AUTH)

  logger.info("[seed] Seeding BrewPoints Coffee Shop...")

  // 1. Default Sales Channel
  const { data: existingChannels } = await query.graph({
    entity: "sales_channel",
    fields: ["id", "name"],
  })
  let salesChannel: any = existingChannels?.[0]
  if (!salesChannel) {
    const { result } = await createSalesChannelsWorkflow(container).run({
      input: {
        salesChannelsData: [
          {
            name: "BrewPoints Storefront",
            description: "Online ordering storefront for BrewPoints",
          },
        ],
      },
    })
    salesChannel = result[0]
    logger.info(`[seed] Created sales channel: ${salesChannel.id}`)
  }

  // 2. Store currencies (INR default)
  const [store] = await storeService.listStores()
  if (store) {
    await updateStoresWorkflow(container).run({
      input: {
        selector: { id: store.id },
        update: {
          name: "BrewPoints",
          default_sales_channel_id: salesChannel.id,
          supported_currencies: [
            { currency_code: "inr", is_default: true },
          ],
        },
      },
    })
  }

  // 3. India Region (INR) with system default payment provider
  const { data: existingRegions } = await query.graph({
    entity: "region",
    fields: ["id", "name", "currency_code"],
  })
  let inrRegion: any = existingRegions?.find(
    (r: any) => r.currency_code?.toLowerCase() === "inr"
  )
  if (!inrRegion) {
    const { result } = await createRegionsWorkflow(container).run({
      input: {
        regions: [
          {
            name: "India",
            currency_code: "inr",
            countries: ["in"],
            payment_providers: ["pp_system_default"],
          },
        ],
      },
    })
    inrRegion = result[0]
    logger.info(`[seed] Created INR region: ${inrRegion.id}`)
  }

  // 4. Stock Location
  const { data: existingLocations } = await query.graph({
    entity: "stock_location",
    fields: ["id", "name"],
  })
  let stockLocation: any = existingLocations?.[0]
  if (!stockLocation) {
    const { result } = await createStockLocationsWorkflow(container).run({
      input: {
        locations: [
          {
            name: "BrewPoints Cafe",
            address: {
              city: "Bengaluru",
              country_code: "IN",
              address_1: "12 Roastery Lane",
            },
          },
        ],
      },
    })
    stockLocation = result[0]
    await linkSalesChannelsToStockLocationWorkflow(container).run({
      input: {
        id: stockLocation.id,
        add: [salesChannel.id],
      },
    })
    logger.info(`[seed] Created stock location: ${stockLocation.id}`)
  }

  // 5. Publishable API Key linked to sales channel
  const { data: existingKeys } = await query.graph({
    entity: "api_key",
    fields: ["id", "token", "type", "title"],
    filters: { type: "publishable" },
  })
  let publishableKey: any = existingKeys?.[0]
  if (!publishableKey) {
    const { result } = await createApiKeysWorkflow(container).run({
      input: {
        api_keys: [
          {
            title: "BrewPoints Storefront Key",
            type: "publishable",
            created_by: "",
          },
        ],
      },
    })
    publishableKey = result[0]
    await linkSalesChannelsToApiKeyWorkflow(container).run({
      input: {
        id: publishableKey.id,
        add: [salesChannel.id],
      },
    })
    logger.info(`[seed] Created publishable API key: ${publishableKey.token}`)
  }
  writeStorefrontEnv(publishableKey.token)

  // 6. Demo Admin User
  const adminEmail = process.env.ADMIN_EMAIL || "admin@brewpoints.local"
  const adminPassword = process.env.ADMIN_PASSWORD || "supersecret"
  const { data: existingUsers } = await query.graph({
    entity: "user",
    fields: ["id", "email"],
    filters: { email: adminEmail },
  })
  if (!existingUsers?.length) {
    const { result: createdUsers } = await createUsersWorkflow(container).run({
      input: {
        users: [
          {
            email: adminEmail,
            first_name: "BrewPoints",
            last_name: "Owner",
          },
        ],
      },
    })
    const userId = createdUsers[0].id
    const { authIdentity, error } = await authService.register("emailpass", {
      body: {
        email: adminEmail,
        password: adminPassword,
      },
    })
    if (error || !authIdentity) {
      logger.warn(
        `[seed] Could not register auth identity for ${adminEmail}: ${error}`
      )
    } else {
      await authService.updateAuthIdentities({
        id: authIdentity.id,
        app_metadata: {
          user_id: userId,
        },
      })
      logger.info(`[seed] Created admin user: ${adminEmail}`)
    }
  } else {
    logger.info(`[seed] Admin user ${adminEmail} already exists.`)
  }

  // 7. Starting 5 Products + INR Prices + Stock + Gift Card Eligibility
  const { data: existingProducts } = await query.graph({
    entity: "product",
    fields: ["id", "handle", "title", "variants.id", "variants.sku"],
  })
  const bySku = new Map<string, any>()
  for (const prod of existingProducts ?? []) {
    const sku = prod.variants?.[0]?.sku
    if (sku) bySku.set(sku, prod)
  }

  const productsToCreate = STARTING_INVENTORY.filter(
    (item) => !bySku.has(item.sku)
  )

  if (productsToCreate.length > 0) {
    const { result: created } = await createProductsWorkflow(container).run({
      input: {
        products: productsToCreate.map((item) => ({
          title: item.title,
          handle: item.handle,
          description: item.description,
          status: ProductStatus.PUBLISHED,
          sales_channels: [{ id: salesChannel.id }],
          options: [{ title: "Size", values: ["Regular"] }],
          variants: [
            {
              title: "Regular",
              sku: item.sku,
              manage_inventory: true,
              allow_backorder: false,
              options: { Size: "Regular" },
              prices: [
                {
                  currency_code: "inr",
                  amount: item.unitPrice,
                },
              ],
            },
          ],
        })),
      },
    })

    for (const prod of created) {
      const sku = prod.variants?.[0]?.sku
      if (sku) bySku.set(sku, prod)
    }
    logger.info(`[seed] Created ${created.length} starting product(s).`)
  }

  // Ensure exact starting stock levels & eligibility settings
  const inventoryItemsToLevel: Array<{
    inventory_item_id: string
    location_id: string
    stocked_quantity: number
  }> = []

  const inventoryService = container.resolve(Modules.INVENTORY)

  for (const item of STARTING_INVENTORY) {
    const prod = bySku.get(item.sku)
    if (!prod) continue

    // Save linked ProductGiftCardSetting explicitly (PRM = false, others = true)
    await setProductAcceptsGiftCards(container, prod.id, item.acceptsGiftCards)

    // Ensure inventory level exists at stockLocation
    const variantId = prod.variants?.[0]?.id
    if (!variantId) continue

    const { data: variantLinks } = await query.graph({
      entity: "product_variant",
      fields: ["id", "inventory_items.inventory_item_id"],
      filters: { id: variantId },
    })

    const inventoryItemId =
      variantLinks?.[0]?.inventory_items?.[0]?.inventory_item_id

    if (inventoryItemId) {
      const existingLevels = await inventoryService.listInventoryLevels({
        inventory_item_id: inventoryItemId,
        location_id: stockLocation.id,
      })

      if (existingLevels.length === 0) {
        inventoryItemsToLevel.push({
          inventory_item_id: inventoryItemId,
          location_id: stockLocation.id,
          stocked_quantity: item.stock,
        })
      }
    }
  }

  if (inventoryItemsToLevel.length > 0) {
    await createInventoryLevelsWorkflow(container).run({
      input: {
        inventory_levels: inventoryItemsToLevel,
      },
    })
    logger.info(
      `[seed] Initialized ${inventoryItemsToLevel.length} inventory level(s).`
    )
  }

  // Suppress unused import warning for `link` if future links added
  void link

  logger.info("--------------------------------------------------------")
  logger.info("[seed] BrewPoints seed complete!")
  logger.info(`[seed] Admin URL:        http://localhost:9000/app`)
  logger.info(`[seed] Admin Email:      ${adminEmail}`)
  logger.info(`[seed] Admin Password:   ${adminPassword}`)
  logger.info(`[seed] Publishable Key:  ${publishableKey.token}`)
  logger.info("--------------------------------------------------------")
}
