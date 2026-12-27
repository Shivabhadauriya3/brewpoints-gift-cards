import { EventEmitter } from "node:events"

export type StorefrontEventType =
  | "eligibility.updated"
  | "product.updated"
  | "inventory.updated"
  | "connected"

export interface StorefrontEventPayload {
  type: StorefrontEventType
  productId?: string
  acceptsGiftCards?: boolean
  timestamp: string
}

/**
 * In-process broadcast hub for Server-Sent Events (SSE).
 *
 * When a shop owner toggles "Accepts gift cards", creates/edits a product,
 * or completes an order that updates stock, we immediately broadcast an event
 * so all open storefronts and carts refresh within ~100-300ms (well under
 * the 2-second SLA) without manual refreshes or aggressive polling.
 *
 * In multi-instance production deployments, replace this EventEmitter with
 * a Redis pub/sub adapter behind the same `emit` / `subscribe` interface.
 */
class StorefrontEventBus {
  private readonly emitter = new EventEmitter()

  constructor() {
    this.emitter.setMaxListeners(100)
  }

  emit(event: Omit<StorefrontEventPayload, "timestamp">): void {
    const payload: StorefrontEventPayload = {
      ...event,
      timestamp: new Date().toISOString(),
    }
    this.emitter.emit("storefront_event", payload)
  }

  subscribe(listener: (event: StorefrontEventPayload) => void): () => void {
    this.emitter.on("storefront_event", listener)
    return () => {
      this.emitter.off("storefront_event", listener)
    }
  }
}

const globalKey = "__brewpoints_event_bus__"
const globalObj = globalThis as typeof globalThis & {
  [globalKey]?: StorefrontEventBus
}

export const storefrontEventBus: StorefrontEventBus =
  globalObj[globalKey] ?? (globalObj[globalKey] = new StorefrontEventBus())
