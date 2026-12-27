import { defineMiddlewares } from "@medusajs/framework/http"

/**
 * Custom middleware configuration.
 *
 * MedusaJS v2 enforces:
 *   - Admin session/API auth on all `/admin/*` routes automatically.
 *   - Publishable API key validation on all `/store/*` routes automatically.
 *
 * We explicitly keep those protections intact so only authenticated admins
 * may issue gift cards or toggle `Accepts gift cards`.
 */
export default defineMiddlewares({
  routes: [],
})
