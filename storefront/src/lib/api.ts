import type {
  CartItem,
  CheckoutReceipt,
  PreviewResponse,
  StoreProduct,
} from "./types"

const BACKEND_URL =
  process.env.NEXT_PUBLIC_MEDUSA_BACKEND_URL || "http://localhost:9000"
const PUBLISHABLE_KEY =
  process.env.NEXT_PUBLIC_MEDUSA_PUBLISHABLE_KEY || ""

function buildHeaders(): HeadersInit {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  }
  if (PUBLISHABLE_KEY) {
    headers["x-publishable-api-key"] = PUBLISHABLE_KEY
  }
  return headers
}

export class ApiError extends Error {
  status: number
  code?: string
  ineligibleItems?: Array<{
    productId: string
    variantId: string
    title: string
    sku: string
  }>

  constructor(
    message: string,
    status: number,
    code?: string,
    ineligibleItems?: Array<{
      productId: string
      variantId: string
      title: string
      sku: string
    }>
  ) {
    super(message)
    this.name = "ApiError"
    this.status = status
    this.code = code
    this.ineligibleItems = ineligibleItems
  }
}

export async function fetchProducts(): Promise<StoreProduct[]> {
  const res = await fetch(`${BACKEND_URL}/store/brewpoints/products`, {
    method: "GET",
    headers: buildHeaders(),
    cache: "no-store",
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) {
    throw new ApiError(
      data?.message || "Failed to load menu products from backend.",
      res.status
    )
  }
  return data.products ?? []
}

export async function previewGiftCard(
  items: CartItem[],
  giftCardCode?: string
): Promise<PreviewResponse> {
  const res = await fetch(`${BACKEND_URL}/store/brewpoints/gift-cards/preview`, {
    method: "POST",
    headers: buildHeaders(),
    body: JSON.stringify({
      items: items.map((i) => ({
        variant_id: i.variantId,
        quantity: i.quantity,
      })),
      gift_card_code: giftCardCode?.trim() || undefined,
    }),
    cache: "no-store",
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) {
    throw new ApiError(
      data?.message || "Could not validate gift card preview.",
      res.status,
      data?.code,
      data?.ineligibleItems
    )
  }
  return data as PreviewResponse
}

export async function submitCheckout(params: {
  items: CartItem[]
  giftCardCode?: string
  idempotencyKey: string
  customerEmail?: string
}): Promise<CheckoutReceipt> {
  const res = await fetch(`${BACKEND_URL}/store/brewpoints/checkout`, {
    method: "POST",
    headers: buildHeaders(),
    body: JSON.stringify({
      items: params.items.map((i) => ({
        variant_id: i.variantId,
        quantity: i.quantity,
      })),
      gift_card_code: params.giftCardCode?.trim() || undefined,
      idempotency_key: params.idempotencyKey,
      customer_email: params.customerEmail?.trim() || undefined,
    }),
    cache: "no-store",
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) {
    throw new ApiError(
      data?.message || "Checkout could not be completed. Please try again.",
      res.status,
      data?.code,
      data?.ineligibleItems
    )
  }
  return data.receipt as CheckoutReceipt
}

export function getEventsStreamUrl(): string {
  return `${BACKEND_URL}/brewpoints/events`
}
