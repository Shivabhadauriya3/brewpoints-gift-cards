# BrewPoints — Coffee Shop Gift Cards (MedusaJS v2)

A full-stack **digital gift card system** for a coffee shop, built on **MedusaJS v2**, **`@medusajs/loyalty-plugin`**, **PostgreSQL** (portable `embedded-postgres` zero-Docker setup included!), and a responsive **Next.js (App Router + TypeScript + Tailwind CSS)** storefront.

> Built for the **BrewPoints – Coffee Shop Gift Cards** Technical Assignment.  
> **Zero core modifications** · **No custom balance ledger** · **No points system or separate wallet** · **No hardcoded products or client-side balance math**.

---

## ✨ Highlights

- **Proper MedusaJS v2 Product Module Extension**
  - Custom isolated module [`giftCardEligibility`](backend/src/modules/gift-card-eligibility/) with its own database migration and [`defineLink`](backend/src/links/product-gift-card-setting.ts) linking each Medusa `Product` to `ProductGiftCardSetting.accepts_gift_cards` (`boolean`, defaults to `Yes` for new products via subscriber).
  - Native **Medusa Admin Product Editor widget** ([`product-gift-card-widget.tsx`](backend/src/admin/widgets/product-gift-card-widget.tsx)) injected into `product.details.side.before`.
- **Official `@medusajs/loyalty-plugin` Gift Cards & Store Credit**
  - Uses standard Medusa Admin **Gift Cards** screens for issuing **Standard** (no expiry) and **Promotional** (expiring) INR codes of any positive whole-rupee value, viewing linked orders and transaction history, filtering by issue date, editing expiration dates, and updating internal notes.
  - Checkout reuses **`addGiftCardToCartWorkflow`** and **`completeCartWorkflow`**, so `@medusajs/loyalty-plugin`'s built-in hooks atomically lock & debit the backing `store_credit_account` (`SELECT ... FOR UPDATE`) and link each completed order to the gift card.
- **Real-Time Admin → Storefront Sync (< 2 seconds)**
  - Admin eligibility toggles immediately push over **Server-Sent Events** (`GET /brewpoints/events`, verified at **116ms** end-to-end in integration tests) with an automatic 1.5s polling fallback if disconnected.
  - If an admin turns off **Accepts gift cards** while a gift card is already applied to a cart, the storefront automatically removes the card from preview, restores the full amount due, and explains why — without touching the actual card balance.
- **Strict Backend Verification & Security**
  - Applying or removing a code is strictly a **read-only server-side preview** (`POST /store/brewpoints/gift-cards/preview`).
  - Order confirmation (`POST /store/brewpoints/checkout`) **re-verifies** eligibility, live stock, card currency, expiry, and balance from PostgreSQL, enforces **idempotency** (`idempotency_key`) to block duplicate checkouts/race conditions, keeps **internal notes private**, **never exposes full gift card codes on receipts** (masked e.g. `****-****-****-WXYZ`), and keeps `/admin/*` endpoints auth-protected.
- **Zero-Docker Portable PostgreSQL**
  - Uses `embedded-postgres` so reviewers can run the entire real PostgreSQL stack with `npm run db:start` — no local PostgreSQL or Docker required.
  - Also includes [`docker-compose.yml`](docker-compose.yml) if you prefer Docker, and respects any standard `DATABASE_URL`.

---

## 📁 Project Structure

```text
Caffino/
├── docker-compose.yml              # Optional PostgreSQL 16 service
├── package.json                    # Root convenience scripts
├── ARCHITECTURE.md                 # Checkout trace, custom vs built-in table, category extensibility design
├── README.md
├── backend/                        # MedusaJS v2.18.0 + @medusajs/loyalty-plugin
│   ├── medusa-config.ts            # Registers loyalty-plugin & giftCardEligibility module
│   ├── scripts/
│   │   ├── start-db.mjs            # Portable embedded PostgreSQL launcher (UTF-8)
│   │   ├── with-db.mjs             # Runs any command with managed embedded Postgres
│   │   ├── verify-e2e.mjs          # Boots Medusa, resets inventory, runs integration tests
│   │   └── run-integration-tests.mjs # End-to-end tests covering every PDF scenario
│   └── src/
│       ├── modules/gift-card-eligibility/  # Custom model, service & generated migration
│       ├── links/product-gift-card-setting.ts
│       ├── lib/
│       │   ├── eligibility-rules.ts  # Pure backend validation & coverage rules
│       │   ├── eligibility.ts        # Product, Inventory, Loyalty & Store Credit queries
│       │   ├── events.ts             # SSE broadcast hub
│       │   └── masking.ts            # Gift card code masking
│       ├── subscribers/product-events.ts
│       ├── admin/widgets/product-gift-card-widget.tsx
│       ├── api/
│       │   ├── admin/products/[id]/gift-card-setting/route.ts
│       │   ├── brewpoints/events/route.ts
│       │   └── store/brewpoints/
│       │       ├── products/route.ts
│       │       ├── gift-cards/preview/route.ts
│       │       └── checkout/route.ts
│       ├── scripts/
│       │   ├── seed.ts             # Seeds INR region, admin user, publishable key & 5 products
│       │   └── reset.ts            # Resets stock & eligibility to initial assignment state
│       └── __tests__/eligibility-rules.spec.ts
└── storefront/                     # Next.js 15 App Router + TypeScript + Tailwind CSS
    └── src/
        ├── app/                    # Layout, global theme & entry page
        ├── components/
        │   ├── StorefrontApp.tsx   # Live menu, cart, preview, checkout & SSE sync
        │   ├── ProductCard.tsx     # Price, stock & gift card eligibility badges
        │   └── OrderReceiptModal.tsx # Receipt with masked code & updated balance
        └── lib/                    # API client, types & INR display formatter
```

---

## 🛠️ Prerequisites

- **Node.js** `>= 20` (tested on Node `22.10.0`)
- **npm** `>= 10`
- **No Docker or system PostgreSQL needed** (portable `embedded-postgres` is bundled in `backend/devDependencies`).

---

## 🚀 Quick Start (Local Setup)

### 1. Install Dependencies

```bash
npm --prefix backend install --legacy-peer-deps
npm --prefix storefront install
```

### 2. Copy Environment Files

```bash
cp backend/.env.example backend/.env
cp storefront/.env.example storefront/.env.local
```

*(On Windows PowerShell use `Copy-Item` instead of `cp`.)*

### 3. Start Portable PostgreSQL (Terminal 1)

```bash
npm run db:start
```

Keep this terminal open while working. It initializes a UTF-8 local cluster in `.brewpoints-pgdata` (kept outside `backend/` so Medusa's file watcher never restarts on WAL writes), starts PostgreSQL on `localhost:5432`, and creates the `brewpoints` database automatically.

*(Alternatively, run `docker compose up -d` if you prefer Docker PostgreSQL.)*

### 4. Run Database Migrations & Seed Starting Inventory (Terminal 2)

```bash
npm run db:migrate
npm run seed
```

`npm run seed` is idempotent and automatically:
- Creates the **India (`INR`)** region with the built-in manual/system payment provider (`pp_system_default`).
- Creates the **BrewPoints Storefront** sales channel, **BrewPoints Cafe** stock location, and **Publishable API Key**.
- Writes the generated Publishable API Key straight into `storefront/.env.local`.
- Creates the local demo admin account.
- Seeds the exact **5 starting products** from the specification:

| SKU | Product | Unit Price | Stock | Accepts Gift Cards |
| --- | --- | ---: | ---: | --- |
| `ESP` | Espresso | ₹100 | 10 | Yes |
| `CAP` | Cappuccino | ₹180 | 8 | Yes |
| `CLD` | Cold Coffee | ₹250 | 6 | Yes |
| `PRM` | Premium Coffee | ₹350 | 4 | **No** |
| `CKE` | Chocolate Cookie | ₹80 | 12 | Yes |

### 5. Start Backend & Storefront

**Terminal 2 — MedusaJS v2 Backend & Admin:**
```bash
npm run dev:backend
```

**Terminal 3 — Next.js Storefront:**
```bash
npm run dev:storefront
```

---

## 🔐 Local Access URLs & Demo Admin Credentials

| Service | URL |
| --- | --- |
| **Customer Storefront** | http://localhost:3000 |
| **Medusa Admin Dashboard** | http://localhost:9000/app |
| **Medusa Backend API** | http://localhost:9000 |

**Local Demo Admin Credentials** *(seeded via `backend/.env`)*:
- **Email:** `admin@brewpoints.local`
- **Password:** `supersecret`

> ⚠️ Demo-only local credentials. Always change `ADMIN_PASSWORD`, `JWT_SECRET`, and `COOKIE_SECRET` before any non-local deployment.

---

## 🧪 Automated Tests

### Unit Tests (Pure Rules, Expiry, Ineligible Carts, Masking)

```bash
npm test
```

Covers:
- Full gift card coverage (`2 × CAP + 1 × CKE` = ₹440 with ₹500 card → ₹60 left)
- Partial payment (`1 × ESP` = ₹100 with ₹60 card → ₹40 due)
- Exhausted (`₹0`) card rejection
- Ineligible cart rejection identifying offending item (`PRM + CKE`)
- Expiry between preview and checkout (simulated clock advance)
- Invalid/missing card, disabled card, currency mismatch, and empty cart
- Stock availability validation
- Gift card code masking (`GIFT-ABCD-1234-WXYZ` → `****-****-****-WXYZ`)

### One-Command Full E2E Test (Zero Manual Servers!)

Starts embedded PostgreSQL, boots MedusaJS v2, resets inventory, runs every integration test scenario, and cleanly tears everything down:

```bash
npm run test:e2e
```

### End-to-End Integration Tests (Against an Already-Running Backend)

If PostgreSQL (`npm run db:start`) and the backend (`npm run dev:backend`) are already running on a clean seeded/reset inventory:

```bash
npm run reset
npm run test:integration
```

Automatically tests **every specification scenario** end to end:
1. Unauthenticated `POST /admin/products/:id/gift-card-setting` blocked (`401`)
2. Internal notes never leaked on `/store/brewpoints/gift-cards/preview`
3. Concurrent duplicate checkout with the same `idempotency_key` creates **exactly 1 order** and deducts once
4. Sequential **5-step Demo Execution Scenario** (exact totals ₹790, ₹750 via gift cards, ₹40 separately, and final stock `ESP:9, CAP:6, CLD:5, PRM:4, CKE:11`)
5. Masked code verification on receipts
6. Live SSE eligibility toggle update verified within **< 2000ms** (measured **116ms**)
7. **Live Gift Card Management Check** (Card D expires between preview & checkout → rejected with zero mutation → expiry removed & note updated → redeemed cleanly)

---

## 🎬 Manual Demo Walkthroughs

### Resetting Inventory Between Demo Runs

```bash
# Restore starting counts (ESP:10, CAP:8, CLD:6, PRM:4, CKE:12) and eligibility
npm run reset

# Also remove extra demo products (e.g. Mocha)
# PowerShell: $env:RESET_EXTRA_PRODUCTS="true"; npm run reset
# Bash:       RESET_EXTRA_PRODUCTS=true npm run reset
```

### 1. Issuing Gift Cards in Medusa Admin
1. Open **http://localhost:9000/app** and sign in.
2. Go to **Gift Cards → Create**.
3. Select **INR**, enter initial value (any positive whole-rupee value), optionally set an expiration date/time, and enter an internal note:
   - **Card A (Standard):** `₹500`, no expiry, note `Standard — customer gift`
   - **Card B (Promotional):** `₹250`, expiry 30 days from today, note `Promotional — welcome offer`
4. Copy the generated codes from each card's details page.

### 2. Core 5-Step Demo Scenario (Storefront)
Run sequentially with a fresh cart each time:
1. `2 × CAP + 1 × CKE` (₹440) with Card A → Paid by card **₹440**, Due **₹0**, Card A balance **₹60**
2. `1 × ESP` (₹100) with Card A → Paid by card **₹60**, Due **₹40**, Card A balance **₹0**
3. Try Card A on `1 × ESP` → Rejected (₹0 balance), no order/deduction
4. Try Card B on `1 × PRM + 1 × CKE` (₹430) → Rejected (names **Premium Coffee**), Card B still **₹250**
5. `1 × CLD` (₹250) with Card B → Paid by card **₹250**, Due **₹0**, Card B balance **₹0**

Check Medusa Admin → **Gift Cards**: Card A shows 2 deductions; Card B shows 1 deduction; final stock is `ESP: 9, CAP: 6, CLD: 5, PRM: 4, CKE: 11`.

### 3. Live Customization Check (Admin + Storefront Side by Side)
1. In Admin, create & publish **Mocha** (`SKU: MOC`, `₹220`, stock `5`). It defaults to **Accepts gift cards: Yes** and appears immediately in the storefront.
2. Issue **Card C** (`₹300`, no expiry).
3. Add 1 × Mocha to the cart and apply Card C → preview shows `₹220 covered`, `₹0 due`, `₹80 projected balance`.
4. In Admin, open Mocha and toggle **Accepts gift cards** to **Off**. Within **< 2 seconds** (no refresh), the storefront removes Card C, shows `₹220 due`, and explains why. Card C remains `₹300`.
5. Toggle **Accepts gift cards** back **On**, reapply Card C, and complete checkout → Card C is `₹80`, Mocha stock is `4`.

### 4. Live Gift Card Management Check
1. Issue **Card D** (`₹750`, expiry 7 days from now, campaign note).
2. Apply Card D to `1 × ESP` → preview shows `₹100 covered`, `₹650 projected`. Do **not** checkout yet.
3. On Card D's details page in Admin, use **Edit expiration date** to set expiry a minute ahead and wait until it passes.
4. Click checkout on the storefront → rejected (`EXPIRED_CARD`), Card D remains `₹750`, Espresso remains `9`.
5. Remove Card D's expiry, use **Edit note** to record the reason, reapply the same code, and complete checkout → Card D is `₹650` (1 linked order, ₹100 deduction), Espresso is `8`, Card C is still `₹80`.

---

## 🏗️ Architecture & Extensibility

See **[ARCHITECTURE.md](ARCHITECTURE.md)** for:
- Complete system diagram (Admin Widget → Custom Module Link → Loyalty/Store Credit Modules → SSE → Storefront)
- Custom code vs. built-in Medusa functionality matrix
- Step-by-step checkout request trace
- Architectural design for extending eligibility rules to **entire product categories** without modifying Medusa or plugin core packages.

---

## 🚫 Out of Scope (per Specification)

- Selling gift cards as purchasable storefront products
- Email notifications or delivery
- Customer registration and user accounts
- Applying multiple gift cards to a single order
- Real payment gateway integrations, returns/refunds, or production cloud deployment
