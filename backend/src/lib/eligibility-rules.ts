/**
 * Pure domain calculation and validation rules for BrewPoints gift cards.
 *
 * Kept strictly on the backend so the storefront NEVER duplicates balance
 * calculations. All monetary values are in whole INR units matching Medusa's
 * INR currency configuration (zero decimal ambiguity).
 */

export interface CartEligibilityItem {
  productId: string
  variantId: string
  title: string
  sku: string
  unitPrice: number
  quantity: number
  stock: number
  acceptsGiftCards: boolean
}

export interface GiftCardSnapshot {
  id: string
  code: string
  currencyCode: string
  value: number // Remaining balance in INR
  status: string // Loyalty plugin uses "pending" | "redeemed" (active once credited)
  expiresAt: string | Date | null
}

export interface GiftCardEvaluationResult {
  valid: boolean
  code?:
    | "EMPTY_CART"
    | "INELIGIBLE_ITEMS"
    | "INVALID_CODE"
    | "DISABLED_CARD"
    | "CURRENCY_MISMATCH"
    | "EXPIRED_CARD"
    | "ZERO_BALANCE"
  message?: string
  ineligibleItems?: Array<{
    productId: string
    variantId: string
    title: string
    sku: string
  }>
  subtotal: number
  amountCovered: number
  amountDue: number
  currentBalance: number
  projectedBalance: number
}

/**
 * Evaluate gift card eligibility, expiry, balance, and coverage strictly
 * against authoritative backend records.
 */
export function evaluateGiftCardApplication(
  items: CartEligibilityItem[],
  giftCard: GiftCardSnapshot | null,
  expectedCurrency: string = "inr",
  now: Date = new Date()
): GiftCardEvaluationResult {
  const subtotal = items.reduce(
    (sum, item) => sum + item.unitPrice * item.quantity,
    0
  )

  if (items.length === 0 || subtotal <= 0) {
    return {
      valid: false,
      code: "EMPTY_CART",
      message: "Your cart is empty. Add items before applying a gift card.",
      subtotal: 0,
      amountCovered: 0,
      amountDue: 0,
      currentBalance: 0,
      projectedBalance: 0,
    }
  }

  // Rule: If ANY item does not accept gift cards, the ENTIRE cart is ineligible.
  const ineligibleItems = items
    .filter((item) => !item.acceptsGiftCards)
    .map((item) => ({
      productId: item.productId,
      variantId: item.variantId,
      title: item.title,
      sku: item.sku,
    }))

  if (ineligibleItems.length > 0) {
    const names = ineligibleItems.map((i) => i.title).join(", ")
    return {
      valid: false,
      code: "INELIGIBLE_ITEMS",
      message: `Gift cards cannot be used because the following item(s) do not accept gift cards: ${names}. Remove them to apply a gift card, or pay normally.`,
      ineligibleItems,
      subtotal,
      amountCovered: 0,
      amountDue: subtotal,
      currentBalance: 0,
      projectedBalance: 0,
    }
  }

  if (!giftCard) {
    return {
      valid: false,
      code: "INVALID_CODE",
      message: "Gift card code was not found. Please check the code and try again.",
      subtotal,
      amountCovered: 0,
      amountDue: subtotal,
      currentBalance: 0,
      projectedBalance: 0,
    }
  }

  if (giftCard.status && giftCard.status === "disabled") {
    return {
      valid: false,
      code: "DISABLED_CARD",
      message: "This gift card is disabled and cannot be redeemed.",
      subtotal,
      amountCovered: 0,
      amountDue: subtotal,
      currentBalance: Math.max(0, Number(giftCard.value) || 0),
      projectedBalance: Math.max(0, Number(giftCard.value) || 0),
    }
  }

  if (
    giftCard.currencyCode.toLowerCase() !== expectedCurrency.toLowerCase()
  ) {
    return {
      valid: false,
      code: "CURRENCY_MISMATCH",
      message: `This gift card is issued in ${giftCard.currencyCode.toUpperCase()} and cannot be used for ${expectedCurrency.toUpperCase()} orders.`,
      subtotal,
      amountCovered: 0,
      amountDue: subtotal,
      currentBalance: Math.max(0, Number(giftCard.value) || 0),
      projectedBalance: Math.max(0, Number(giftCard.value) || 0),
    }
  }

  const currentBalance = Math.max(0, Number(giftCard.value) || 0)

  if (giftCard.expiresAt) {
    const expiryDate =
      giftCard.expiresAt instanceof Date
        ? giftCard.expiresAt
        : new Date(giftCard.expiresAt)
    if (Number.isNaN(expiryDate.getTime()) || expiryDate.getTime() <= now.getTime()) {
      return {
        valid: false,
        code: "EXPIRED_CARD",
        message:
          "This gift card has expired. Remove it or enter a different gift card code to complete checkout.",
        subtotal,
        amountCovered: 0,
        amountDue: subtotal,
        currentBalance,
        projectedBalance: currentBalance,
      }
    }
  }

  if (currentBalance <= 0) {
    return {
      valid: false,
      code: "ZERO_BALANCE",
      message:
        "This gift card has ₹0 remaining balance. Remove it or enter another gift card code.",
      subtotal,
      amountCovered: 0,
      amountDue: subtotal,
      currentBalance: 0,
      projectedBalance: 0,
    }
  }

  // Rule: Gift card covers up to the lesser of available balance and cart subtotal.
  const amountCovered = Math.min(currentBalance, subtotal)
  const amountDue = subtotal - amountCovered
  const projectedBalance = currentBalance - amountCovered

  return {
    valid: true,
    subtotal,
    amountCovered,
    amountDue,
    currentBalance,
    projectedBalance,
  }
}

/**
 * Validate inventory availability for all requested cart items.
 */
export function validateStock(
  items: CartEligibilityItem[]
): { ok: true } | { ok: false; message: string; sku: string; title: string } {
  for (const item of items) {
    if (item.quantity <= 0 || !Number.isInteger(item.quantity)) {
      return {
        ok: false,
        sku: item.sku,
        title: item.title,
        message: `Invalid quantity requested for ${item.title}.`,
      }
    }
    if (item.stock < item.quantity) {
      return {
        ok: false,
        sku: item.sku,
        title: item.title,
        message:
          item.stock <= 0
            ? `${item.title} (${item.sku}) is currently out of stock.`
            : `Only ${item.stock} unit(s) of ${item.title} (${item.sku}) remain in stock.`,
      }
    }
  }
  return { ok: true }
}
