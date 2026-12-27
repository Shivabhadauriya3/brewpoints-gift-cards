import {
  evaluateGiftCardApplication,
  validateStock,
  type CartEligibilityItem,
  type GiftCardSnapshot,
} from "../lib/eligibility-rules"
import { maskGiftCardCode } from "../lib/masking"

const makeItem = (
  overrides: Partial<CartEligibilityItem> = {}
): CartEligibilityItem => ({
  productId: "prod_1",
  variantId: "var_1",
  title: "Cappuccino",
  sku: "CAP",
  unitPrice: 180,
  quantity: 1,
  stock: 8,
  acceptsGiftCards: true,
  ...overrides,
})

const makeCard = (
  overrides: Partial<GiftCardSnapshot> = {}
): GiftCardSnapshot => ({
  id: "gc_1",
  code: "GIFT-ABCD-1234-WXYZ",
  currencyCode: "inr",
  value: 500,
  status: "redeemed",
  expiresAt: null,
  ...overrides,
})

describe("evaluateGiftCardApplication", () => {
  test("Step 1: fully covers 2x CAP + 1x CKE (₹440) with Card A (₹500), leaving ₹60 projected", () => {
    const items = [
      makeItem({ title: "Cappuccino", sku: "CAP", unitPrice: 180, quantity: 2 }),
      makeItem({
        productId: "prod_2",
        variantId: "var_2",
        title: "Chocolate Cookie",
        sku: "CKE",
        unitPrice: 80,
        quantity: 1,
        stock: 12,
      }),
    ]
    const result = evaluateGiftCardApplication(items, makeCard({ value: 500 }))

    expect(result.valid).toBe(true)
    expect(result.subtotal).toBe(440)
    expect(result.amountCovered).toBe(440)
    expect(result.amountDue).toBe(0)
    expect(result.currentBalance).toBe(500)
    expect(result.projectedBalance).toBe(60)
  })

  test("Step 2: partial payment on 1x ESP (₹100) with Card A (₹60 remaining) leaves ₹40 due", () => {
    const items = [
      makeItem({ title: "Espresso", sku: "ESP", unitPrice: 100, quantity: 1 }),
    ]
    const result = evaluateGiftCardApplication(items, makeCard({ value: 60 }))

    expect(result.valid).toBe(true)
    expect(result.subtotal).toBe(100)
    expect(result.amountCovered).toBe(60)
    expect(result.amountDue).toBe(40)
    expect(result.projectedBalance).toBe(0)
  })

  test("Step 3: rejects exhausted card (₹0 balance)", () => {
    const items = [
      makeItem({ title: "Espresso", sku: "ESP", unitPrice: 100, quantity: 1 }),
    ]
    const result = evaluateGiftCardApplication(items, makeCard({ value: 0 }))

    expect(result.valid).toBe(false)
    expect(result.code).toBe("ZERO_BALANCE")
    expect(result.amountCovered).toBe(0)
    expect(result.amountDue).toBe(100)
  })

  test("Step 4: rejects entire cart if ANY item does not accept gift cards and names it", () => {
    const items = [
      makeItem({
        productId: "prod_prm",
        variantId: "var_prm",
        title: "Premium Coffee",
        sku: "PRM",
        unitPrice: 350,
        quantity: 1,
        acceptsGiftCards: false,
      }),
      makeItem({
        productId: "prod_cke",
        variantId: "var_cke",
        title: "Chocolate Cookie",
        sku: "CKE",
        unitPrice: 80,
        quantity: 1,
        acceptsGiftCards: true,
      }),
    ]
    const result = evaluateGiftCardApplication(items, makeCard({ value: 250 }))

    expect(result.valid).toBe(false)
    expect(result.code).toBe("INELIGIBLE_ITEMS")
    expect(result.subtotal).toBe(430)
    expect(result.amountCovered).toBe(0)
    expect(result.amountDue).toBe(430)
    expect(result.ineligibleItems).toHaveLength(1)
    expect(result.ineligibleItems?.[0].sku).toBe("PRM")
    expect(result.message).toContain("Premium Coffee")
  })

  test("rejects card that expires between preview and checkout", () => {
    const items = [
      makeItem({ title: "Espresso", sku: "ESP", unitPrice: 100, quantity: 1 }),
    ]
    const previewTime = new Date("2026-12-26T10:00:00.000Z")
    const expiryTime = new Date("2026-12-26T10:02:00.000Z")
    const checkoutTime = new Date("2026-12-26T10:02:01.000Z")

    const card = makeCard({ value: 750, expiresAt: expiryTime })

    const preview = evaluateGiftCardApplication(items, card, "inr", previewTime)
    expect(preview.valid).toBe(true)
    expect(preview.amountCovered).toBe(100)
    expect(preview.projectedBalance).toBe(650)

    const checkout = evaluateGiftCardApplication(
      items,
      card,
      "inr",
      checkoutTime
    )
    expect(checkout.valid).toBe(false)
    expect(checkout.code).toBe("EXPIRED_CARD")
    expect(checkout.amountCovered).toBe(0)
    expect(checkout.amountDue).toBe(100)
    expect(checkout.currentBalance).toBe(750)
  })

  test("rejects invalid/missing card, disabled card, currency mismatch, and empty cart", () => {
    const items = [makeItem()]

    expect(evaluateGiftCardApplication([], makeCard()).code).toBe("EMPTY_CART")
    expect(evaluateGiftCardApplication(items, null).code).toBe("INVALID_CODE")
    expect(
      evaluateGiftCardApplication(items, makeCard({ status: "disabled" })).code
    ).toBe("DISABLED_CARD")
    expect(
      evaluateGiftCardApplication(items, makeCard({ currencyCode: "usd" })).code
    ).toBe("CURRENCY_MISMATCH")
  })
})

describe("validateStock", () => {
  test("passes when stock is sufficient and fails when stock is exceeded", () => {
    expect(validateStock([makeItem({ quantity: 2, stock: 5 })]).ok).toBe(true)
    const fail = validateStock([makeItem({ quantity: 5, stock: 4, sku: "PRM" })])
    expect(fail.ok).toBe(false)
    if (!fail.ok) {
      expect(fail.sku).toBe("PRM")
    }
  })
})

describe("maskGiftCardCode", () => {
  test("never exposes the full gift card code", () => {
    expect(maskGiftCardCode("GIFT-ABCD-1234-WXYZ")).toBe("****-****-****-WXYZ")
    expect(maskGiftCardCode("ABCD1234")).toBe("****1234")
    expect(maskGiftCardCode("AB")).toBe("****")
  })
})
