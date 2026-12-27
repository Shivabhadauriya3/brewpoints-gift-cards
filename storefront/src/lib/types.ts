export interface StoreProduct {
  id: string
  variantId: string
  title: string
  description: string | null
  sku: string
  unitPrice: number
  currencyCode: string
  stock: number
  acceptsGiftCards: boolean
  updatedAt: string | null
}

export interface CartItem {
  productId: string
  variantId: string
  quantity: number
}

export interface IneligibleItem {
  productId: string
  variantId: string
  title: string
  sku: string
}

export interface PreviewResponse {
  valid: boolean
  hasGiftCard: boolean
  code?:
    | "EMPTY_CART"
    | "INELIGIBLE_ITEMS"
    | "INVALID_CODE"
    | "DISABLED_CARD"
    | "CURRENCY_MISMATCH"
    | "EXPIRED_CARD"
    | "ZERO_BALANCE"
  message?: string
  ineligibleItems?: IneligibleItem[]
  maskedCode?: string
  expiresAt?: string | null
  subtotal: number
  amountCovered: number
  amountDue: number
  currentBalance: number
  projectedBalance: number
  currencyCode: string
}

export interface CheckoutReceipt {
  orderId: string
  displayId: number | string
  currencyCode: string
  subtotal: number
  paidByGiftCard: number
  paidSeparately: number
  updatedCardBalance: number | null
  maskedGiftCardCode: string | null
  items: Array<{
    title: string
    sku: string
    quantity: number
    unitPrice: number
    lineTotal: number
  }>
  createdAt: string
}

export interface StorefrontEvent {
  type: "connected" | "eligibility.updated" | "product.updated" | "inventory.updated"
  productId?: string
  acceptsGiftCards?: boolean
  timestamp: string
}
