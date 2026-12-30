import type {
  MedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http"
import {
  storefrontEventBus,
  type StorefrontEventPayload,
} from "../../../lib/events"

/**
 * GET /brewpoints/events
 * Lightweight Server-Sent Events (SSE) stream for live Admin → Storefront sync.
 *
 * Emits ONLY non-sensitive invalidation signals (`type`, `productId`,
 * `acceptsGiftCards`, `timestamp`) — never prices, internal notes, or gift card
 * codes. Keeping it outside `/store/*` lets standard browser `EventSource`
 * connect natively without custom headers or polyfills.
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const origin = req.headers.origin
  if (origin) {
    res.setHeader("Access-Control-Allow-Origin", origin)
    res.setHeader("Vary", "Origin")
  }

  res.setHeader("Content-Type", "text/event-stream")
  res.setHeader("Cache-Control", "no-cache, no-transform")
  res.setHeader("Connection", "keep-alive")
  res.setHeader("X-Accel-Buffering", "no")
  res.flushHeaders?.()

  const send = (payload: StorefrontEventPayload) => {
    res.write(`data: ${JSON.stringify(payload)}\n\n`)
  }

  send({
    type: "connected",
    timestamp: new Date().toISOString(),
  })

  const unsubscribe = storefrontEventBus.subscribe((event) => {
    send(event)
  })

  // Keep connection alive across proxies
  const heartbeat = setInterval(() => {
    res.write(": heartbeat\n\n")
  }, 15000)

  // Use `res.on("close")` (not `req.on("close")`): in Node 18/22+, `req` emits
  // "close" immediately after the GET headers are consumed, which would end
  // the SSE stream right away and force the storefront into polling fallback.
  res.on("close", () => {
    clearInterval(heartbeat)
    unsubscribe()
    if (!res.writableEnded) {
      res.end()
    }
  })
}
