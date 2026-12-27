# BrewPoints — Architecture & Technical Walkthrough Guide

This document satisfies the **Technical Walkthrough Requirement** and the **Architecture & Extensibility** evaluation criteria from the BrewPoints specification.

---

## 1. High-Level System Architecture

```mermaid
flowchart LR
  subgraph Owner["Shop Owner (Browser)"]
    Admin["Medusa Admin Dashboard<br/>(Products + Gift Cards)"]
    Widget["Custom Widget:<br/>Accepts gift cards toggle"]
  end

  subgraph Customer["Customer (Browser)"]
    SF["Next.js Storefront<br/>(No balance math in client)"]
  end

  subgraph Backend["MedusaJS v2 Backend (:9000)"]
    PM["Product Module<br/>(@medusajs/medusa/product)"]
    GCEM["Custom Module:<br/>giftCardEligibility"]
    Link["Module Link:<br/>product ↔ product_gift_card_setting"]
    LM["Loyalty Module<br/>(@medusajs/loyalty-plugin)"]
    SCM["Store Credit Module<br/>(@medusajs/loyalty-plugin)"]
    SSE["SSE Event Bus<br/>(/store/brewpoints/events)"]
    API["BrewPoints Store & Admin Routes"]
  end

  DB[("PostgreSQL<br/>(Embedded or Docker)")]

  Admin --> PM
  Admin --> LM
  Widget -->|"POST /admin/products/:id/gift-card-setting"| API
  API --> GCEM
  GCEM --- Link --- PM
  API -->|"Broadcast < 200ms"| SSE
  SSE -->|"EventSource push"| SF
  SF -->|"GET /store/brewpoints/products"| API
  SF -->|"POST /store/brewpoints/gift-cards/preview"| API
  SF -->|"POST /store/brewpoints/checkout"| API
  API --> LM
  API --> SCM
  PM --> DB
  GCEM --> DB
  LM --> DB
  SCM --> DB
```

---

## 2. Custom Code vs. Built-In Medusa Functionality

| Concern | Implementation | Type |
| --- | --- | --- |
| Product catalogue, variants, SKUs, INR pricing | `@medusajs/medusa/product` + Pricing Module | **Built-in Medusa** |
| Inventory tracking & stock deduction | `@medusajs/medusa/inventory` + Stock Location Module | **Built-in Medusa** |
| Gift card issuance, unique codes, expiry, internal notes, filtering, transaction history, linked orders | `@medusajs/loyalty-plugin` (Loyalty & Store Credit Modules) | **Built-in Medusa Plugin** |
| Order creation & cart completion | Medusa Core Cart / Order Workflows | **Built-in Medusa** |
| `Accepts gift cards` boolean setting per product | `src/modules/gift-card-eligibility/` + `src/links/product-gift-card-setting.ts` + migration | **Custom Code** |
| Product Editor UI toggle | `src/admin/widgets/product-gift-card-widget.tsx` | **Custom Code (Admin Extension)** |
| Default `accepts_gift_cards = true` on new products | `src/subscribers/product-events.ts` | **Custom Code** |
| Real-time `< 2s` sync to open storefronts | `src/lib/events.ts` + `GET /store/brewpoints/events` (SSE) | **Custom Code** |
| Backend-only preview & eligibility validation | `src/lib/eligibility-rules.ts` + `POST /store/brewpoints/gift-cards/preview` | **Custom Code** |
| Atomic checkout with idempotency, re-verification & code masking | `POST /store/brewpoints/checkout` + `src/lib/masking.ts` | **Custom Code** |
| Customer storefront UI | `storefront/` (Next.js App Router + Tailwind) | **Custom Code** |

> **Zero Core Modifications:** Neither `@medusajs/medusa` nor `@medusajs/loyalty-plugin` source code is modified, patched, or forked. There is **no custom balance ledger**, **no points system**, and **no separate wallet**.

---

## 3. End-to-End Checkout Request Trace

When a customer clicks **Confirm Order** on the storefront:

1. **Client submits minimal intent (`storefront/src/components/StorefrontApp.tsx`)**
   - Sends `POST /store/brewpoints/checkout` with:
     - `items`: `[{ variant_id, quantity }]` (no prices or balances trusted from the client!)
     - `gift_card_code`: optional string
     - `idempotency_key`: UUID generated per cart attempt to guarantee duplicate clicks/retries deduct stock and card value **at most once**.
2. **Idempotency gate (`backend/src/api/store/brewpoints/checkout/route.ts`)**
   - Checks an advisory/serialized lock and persisted idempotency map keyed by `idempotency_key`.
   - If this exact request already completed, immediately returns the cached masked receipt without creating another order or deducting stock/balance again.
3. **Authoritative data loading (Medusa Query)**
   - Reads product title, SKU, unit INR price, linked inventory stock level, and linked `product_gift_card_setting.accepts_gift_cards` directly from PostgreSQL.
   - If `gift_card_code` is present, queries the gift card record directly from the **Loyalty Module** (checking status, currency, `expires_at`, and current balance). Internal `note` is **never** selected for response serialization.
4. **Strict backend re-verification (`backend/src/lib/eligibility-rules.ts`)**
   - Rejects empty carts.
   - Verifies requested quantities against live stock (`validateStock`).
   - Re-evaluates `evaluateGiftCardApplication`:
     - If **any** item has `accepts_gift_cards === false`, rejects with HTTP `400` (`INELIGIBLE_ITEMS`) and lists the offending item(s).
     - If the card is missing, disabled, wrong currency, expired (`expires_at <= now()`), or has `₹0` balance, rejects with HTTP `400` (`INVALID_CODE` / `DISABLED_CARD` / `CURRENCY_MISMATCH` / `EXPIRED_CARD` / `ZERO_BALANCE`).
     - No stock or balance is mutated on any rejection.
5. **Medusa Cart, Gift Card & Order Workflow Execution**
   - Creates a Medusa Cart in the `INR` region with the verified line items.
   - If a gift card is applied, invokes the standard **`addGiftCardToCartWorkflow`** from `@medusajs/loyalty-plugin/workflows` so Medusa natively attaches the credit line and handles redemption semantics.
   - Completes the cart via Medusa's standard checkout/order workflow, which records:
     - The completed **Order** linked to the gift card in Medusa Admin.
     - The exact **gift card deduction / store credit transaction** inside the Loyalty/Store Credit Modules.
     - The exact **inventory reservation/deduction** in the Inventory Module.
6. **Live broadcast & masked receipt**
   - Emits `inventory.updated` on `storefrontEventBus` so open storefronts update stock counts within ~200ms.
   - Masks the gift card code using `maskGiftCardCode()` (e.g., `****-****-****-WXYZ`).
   - Returns `{ orderId, displayId, subtotal, paidByGiftCard, paidSeparately, updatedCardBalance, maskedGiftCardCode, items }` to the storefront.

---

## 4. Real-Time Admin → Storefront Sync (< 2 seconds)

1. Shop owner toggles **Accepts gift cards** inside the Medusa Product Editor widget (`product-gift-card-widget.tsx`).
2. Widget calls authenticated `POST /admin/products/:id/gift-card-setting`.
3. Backend persists `accepts_gift_cards` inside `product_gift_card_setting` and calls `storefrontEventBus.emit({ type: "eligibility.updated", productId, acceptsGiftCards })`.
4. All open storefronts subscribed to `GET /store/brewpoints/events` (SSE) receive the frame in **< 200ms**.
5. Each storefront immediately re-fetches `/store/brewpoints/products` AND re-calls `/store/brewpoints/gift-cards/preview` for its current cart.
6. If the cart now contains an ineligible item while a gift card was applied, the storefront automatically clears the applied card from preview, restores full amount due, and displays a clear explanation banner — while the actual gift card balance in Medusa remains untouched.
7. If an SSE connection drops (e.g., proxy timeout), the storefront automatically falls back to lightweight 1.5s polling until SSE reconnects, still guaranteeing the `< 2s` SLA.

> **Multi-instance production scaling:** Replace the in-process `EventEmitter` inside `src/lib/events.ts` with Redis Pub/Sub (or Postgres `LISTEN/NOTIFY`) behind the exact same `emit` / `subscribe` interface.

---

## 5. Future Extensibility: Category-Level Eligibility Rules (Design Only)

The requirement asks for an architectural explanation (no implementation required) of how to extend `Accepts gift cards` rules from individual products to entire **product categories** without modifying Medusa or plugin core packages.

### Proposed Data Model (inside existing `giftCardEligibility` module)

Add a sibling model alongside `ProductGiftCardSetting`:

```ts
// src/modules/gift-card-eligibility/models/category-gift-card-rule.ts
export const CategoryGiftCardRule = model.define("category_gift_card_rule", {
  id: model.id({ prefix: "cgcr" }).primaryKey(),
  accepts_gift_cards: model.boolean().default(true),
  inherit_to_children: model.boolean().default(true), // optional cascade flag
})
```

And add a new module link:

```ts
// src/links/category-gift-card-rule.ts
export default defineLink(
  ProductModule.linkable.productCategory,
  GiftCardEligibilityModule.linkable.categoryGiftCardRule
)
```

Also make `ProductGiftCardSetting.accepts_gift_cards` **nullable (`boolean | null`)** so each product can represent a 3-state setting:
- `true` → **Explicitly Allow** (overrides any denying category)
- `false` → **Explicitly Deny** (overrides any allowing category)
- `null` → **Inherit from Category** (default when migrating to category rules)

### Deterministic Precedence Resolution

Evaluate eligibility inside a single backend resolver (`resolveProductEligibility(product)`), keeping checkout/preview callers completely unchanged:

```
1. Explicit Product override (true / false)         [Highest priority]
2. Most specific assigned Category rule (deepest child → parent category)
   - If a product belongs to multiple categories with conflicting rules:
     adopt conservative "Deny wins" (if any assigned category denies, deny)
3. Global store default (true)                      [Lowest priority]
```

### Zero-Core-Change Integration Points

- **Admin UI:** Add a second widget in `product_category.details.side.before` (exact same pattern as `product-gift-card-widget.tsx`) + optional display in the product widget showing `"Inherited from: Specialty Coffees (No)"`.
- **Admin API:** Add `GET/POST /admin/product-categories/:id/gift-card-rule`.
- **Real-Time Sync:** When a category rule changes, query affected product IDs in that category and emit `{ type: "eligibility.updated", categoryId }` on `storefrontEventBus`. Open storefronts refresh seamlessly without any protocol changes.
- **Database Migration:** Additive migration only inside `giftCardEligibility` — Medusa's `product` and `product_category` tables remain untouched.
- **Testing:** Because `evaluateGiftCardApplication` already receives a pre-resolved `acceptsGiftCards: boolean` per line item, all existing unit tests remain valid; we only add focused unit tests for `resolveProductEligibility` covering override precedence, nested category inheritance, and multi-category conflicts.
