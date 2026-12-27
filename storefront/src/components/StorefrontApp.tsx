"use client"

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from "react"
import {
  AlertTriangle,
  CheckCircle2,
  Coffee,
  CreditCard,
  Gift,
  Loader2,
  Radio,
  RefreshCw,
  ShoppingBag,
  Trash2,
  X,
} from "lucide-react"
import {
  ApiError,
  fetchProducts,
  getEventsStreamUrl,
  previewGiftCard,
  submitCheckout,
} from "@/lib/api"
import type {
  CartItem,
  CheckoutReceipt,
  PreviewResponse,
  StoreProduct,
} from "@/lib/types"
import { formatDateTime, formatINR } from "@/lib/format"
import ProductCard from "./ProductCard"
import OrderReceiptModal from "./OrderReceiptModal"

type SyncStatus = "connecting" | "live" | "polling"

function generateIdempotencyKey(): string {
  if (typeof crypto !== "undefined" && crypto.randomUUID) {
    return crypto.randomUUID()
  }
  return `bp-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
}

export default function StorefrontApp() {
  const [products, setProducts] = useState<StoreProduct[]>([])
  const [loadingProducts, setLoadingProducts] = useState<boolean>(true)
  const [productsError, setProductsError] = useState<string | null>(null)

  const [cart, setCart] = useState<CartItem[]>([])
  const [mobileCartOpen, setMobileCartOpen] = useState<boolean>(false)

  // Gift card state — preview values are ALWAYS returned from backend
  const [codeInput, setCodeInput] = useState<string>("")
  const [appliedCode, setAppliedCode] = useState<string | null>(null)
  const [preview, setPreview] = useState<PreviewResponse | null>(null)
  const [previewLoading, setPreviewLoading] = useState<boolean>(false)
  const [cardMessage, setCardMessage] = useState<{
    type: "error" | "warning" | "info" | "success"
    text: string
  } | null>(null)

  // Checkout state
  const [checkingOut, setCheckingOut] = useState<boolean>(false)
  const [checkoutError, setCheckoutError] = useState<string | null>(null)
  const [receipt, setReceipt] = useState<CheckoutReceipt | null>(null)
  const idempotencyKeyRef = useRef<string>(generateIdempotencyKey())

  // Live sync status
  const [syncStatus, setSyncStatus] = useState<SyncStatus>("connecting")
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null)

  // Keep latest refs so SSE handler never has stale closures
  const cartRef = useRef<CartItem[]>(cart)
  const appliedCodeRef = useRef<string | null>(appliedCode)
  useEffect(() => {
    cartRef.current = cart
  }, [cart])
  useEffect(() => {
    appliedCodeRef.current = appliedCode
  }, [appliedCode])

  const loadProducts = useCallback(async (silent = false) => {
    if (!silent) setLoadingProducts(true)
    try {
      const list = await fetchProducts()
      setProducts(list)
      setProductsError(null)
      setLastSyncedAt(new Date().toISOString())
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : "Unable to connect to the BrewPoints backend."
      setProductsError(msg)
    } finally {
      if (!silent) setLoadingProducts(false)
    }
  }, [])

  /**
   * Re-evaluate cart totals and any applied gift card strictly on the backend.
   * When `autoRemoveOnFailure` is true (e.g. triggered by live SSE update after
   * an admin flips "Accepts gift cards" to Off), the card is removed from preview
   * and the user is shown a clear explanation.
   */
  const syncPreview = useCallback(
    async (
      targetCart: CartItem[],
      targetCode: string | null,
      options?: { autoRemoveOnFailure?: boolean; explicitApply?: boolean }
    ) => {
      if (targetCart.length === 0) {
        setPreview(null)
        if (options?.explicitApply) {
          setCardMessage({
            type: "error",
            text: "Your cart is empty. Add items before applying a gift card.",
          })
        }
        return
      }

      setPreviewLoading(true)
      try {
        const result = await previewGiftCard(
          targetCart,
          targetCode ?? undefined
        )
        setPreview(result)

        if (targetCode) {
          if (result.valid && result.hasGiftCard) {
            if (options?.explicitApply) {
              setAppliedCode(targetCode)
              setCodeInput("")
              setCardMessage({
                type: "success",
                text: `Gift card ${result.maskedCode || ""} applied to preview. No balance is deducted until you confirm the order.`,
              })
            }
          } else {
            // Gift card rejected by backend (ineligible item, expired, zero balance, invalid)
            if (options?.autoRemoveOnFailure) {
              setAppliedCode(null)
              setCardMessage({
                type: "warning",
                text:
                  result.code === "INELIGIBLE_ITEMS"
                    ? `Gift card removed from preview because eligibility changed in Admin. ${result.message}`
                    : `Gift card removed from preview: ${result.message}`,
              })
            } else {
              // Explicit apply failed
              setAppliedCode(null)
              setCardMessage({
                type: "error",
                text: result.message || "Gift card could not be applied.",
              })
            }
          }
        } else if (options?.explicitApply) {
          setCardMessage({
            type: "error",
            text: "Please enter a gift card code.",
          })
        }
      } catch (err) {
        const msg =
          err instanceof Error
            ? err.message
            : "Could not refresh cart totals from backend."
        setCardMessage({ type: "error", text: msg })
      } finally {
        setPreviewLoading(false)
      }
    },
    []
  )

  // Initial load
  useEffect(() => {
    loadProducts()
  }, [loadProducts])

  // Real-time SSE connection (< 2s SLA) with lightweight polling fallback
  useEffect(() => {
    let eventSource: EventSource | null = null
    let fallbackTimer: ReturnType<typeof setInterval> | null = null
    let disposed = false

    const refreshFromServer = () => {
      if (disposed) return
      loadProducts(true)
      const currentCart = cartRef.current
      if (currentCart.length > 0) {
        syncPreview(currentCart, appliedCodeRef.current, {
          autoRemoveOnFailure: Boolean(appliedCodeRef.current),
        })
      }
    }

    const startPolling = () => {
      if (fallbackTimer || disposed) return
      setSyncStatus("polling")
      fallbackTimer = setInterval(refreshFromServer, 1500)
    }

    const stopPolling = () => {
      if (fallbackTimer) {
        clearInterval(fallbackTimer)
        fallbackTimer = null
      }
    }

    try {
      eventSource = new EventSource(getEventsStreamUrl())

      eventSource.onopen = () => {
        if (disposed) return
        stopPolling()
        setSyncStatus("live")
      }

      eventSource.onmessage = (evt) => {
        if (disposed) return
        try {
          const payload = JSON.parse(evt.data)
          if (
            payload.type === "eligibility.updated" ||
            payload.type === "product.updated" ||
            payload.type === "inventory.updated"
          ) {
            refreshFromServer()
          }
        } catch {
          // Ignore heartbeat / malformed frames
        }
      }

      eventSource.onerror = () => {
        if (disposed) return
        startPolling()
      }
    } catch {
      startPolling()
    }

    return () => {
      disposed = true
      eventSource?.close()
      stopPolling()
    }
  }, [loadProducts, syncPreview])

  // Re-sync preview whenever cart items or appliedCode changes
  useEffect(() => {
    setCheckoutError(null)
    if (cart.length === 0) {
      setPreview(null)
      return
    }
    syncPreview(cart, appliedCode, {
      autoRemoveOnFailure: Boolean(appliedCode),
    })
  }, [cart, appliedCode, syncPreview])

  const productMap = useMemo(() => {
    const map = new Map<string, StoreProduct>()
    for (const p of products) {
      map.set(p.variantId, p)
    }
    return map
  }, [products])

  const cartItemCount = useMemo(
    () => cart.reduce((sum, i) => sum + i.quantity, 0),
    [cart]
  )

  const detailedCartItems = useMemo(
    () =>
      cart
        .map((item) => {
          const product = productMap.get(item.variantId)
          return product ? { ...item, product } : null
        })
        .filter(
          (x): x is CartItem & { product: StoreProduct } => x !== null
        ),
    [cart, productMap]
  )

  const handleAddToCart = (product: StoreProduct) => {
    setCardMessage(null)
    setCheckoutError(null)
    idempotencyKeyRef.current = generateIdempotencyKey()
    setCart((prev) => {
      const existing = prev.find((i) => i.variantId === product.variantId)
      if (existing) {
        if (existing.quantity >= product.stock) return prev
        return prev.map((i) =>
          i.variantId === product.variantId
            ? { ...i, quantity: i.quantity + 1 }
            : i
        )
      }
      return [
        ...prev,
        {
          productId: product.id,
          variantId: product.variantId,
          quantity: 1,
        },
      ]
    })
  }

  const handleUpdateQuantity = (variantId: string, nextQty: number) => {
    setCheckoutError(null)
    idempotencyKeyRef.current = generateIdempotencyKey()
    if (nextQty <= 0) {
      setCart((prev) => prev.filter((i) => i.variantId !== variantId))
      return
    }
    const product = productMap.get(variantId)
    const capped = product ? Math.min(nextQty, product.stock) : nextQty
    setCart((prev) =>
      prev.map((i) =>
        i.variantId === variantId ? { ...i, quantity: capped } : i
      )
    )
  }

  const handleRemoveItem = (variantId: string) => {
    setCheckoutError(null)
    idempotencyKeyRef.current = generateIdempotencyKey()
    setCart((prev) => prev.filter((i) => i.variantId !== variantId))
  }

  const handleClearCart = () => {
    setCart([])
    setAppliedCode(null)
    setCodeInput("")
    setPreview(null)
    setCardMessage(null)
    setCheckoutError(null)
    idempotencyKeyRef.current = generateIdempotencyKey()
  }

  const handleApplyGiftCard = async (e: FormEvent) => {
    e.preventDefault()
    setCheckoutError(null)
    const trimmed = codeInput.trim()
    if (!trimmed) {
      setCardMessage({
        type: "error",
        text: "Please enter a gift card code before clicking Apply.",
      })
      return
    }
    if (cart.length === 0) {
      setCardMessage({
        type: "error",
        text: "Your cart is empty. Add items before applying a gift card.",
      })
      return
    }
    await syncPreview(cart, trimmed, {
      explicitApply: true,
      autoRemoveOnFailure: false,
    })
  }

  const handleRemoveGiftCard = () => {
    setAppliedCode(null)
    setCodeInput("")
    setCheckoutError(null)
    setCardMessage({
      type: "info",
      text: "Gift card removed from preview. No balance was deducted.",
    })
  }

  const handleCheckout = async () => {
    if (cart.length === 0) {
      setCheckoutError("Your cart is empty. Add at least one item to checkout.")
      return
    }

    setCheckingOut(true)
    setCheckoutError(null)

    try {
      const orderReceipt = await submitCheckout({
        items: cart,
        giftCardCode: appliedCode ?? undefined,
        idempotencyKey: idempotencyKeyRef.current,
      })

      setReceipt(orderReceipt)
      setCart([])
      setAppliedCode(null)
      setCodeInput("")
      setPreview(null)
      setCardMessage(null)
      setMobileCartOpen(false)
      idempotencyKeyRef.current = generateIdempotencyKey()

      // Refresh catalogue immediately so updated stock counts appear
      await loadProducts(true)
    } catch (err) {
      if (err instanceof ApiError) {
        setCheckoutError(err.message)
        if (
          err.code === "EXPIRED_CARD" ||
          err.code === "ZERO_BALANCE" ||
          err.code === "INVALID_CODE" ||
          err.code === "DISABLED_CARD" ||
          err.code === "INELIGIBLE_ITEMS"
        ) {
          // Refresh preview and catalogue so UI reflects authoritative state
          await loadProducts(true)
          await syncPreview(cart, appliedCode, { autoRemoveOnFailure: false })
        }
      } else {
        setCheckoutError(
          "Checkout failed due to a network error. No stock or gift card balance was deducted."
        )
      }
    } finally {
      setCheckingOut(false)
    }
  }

  const renderCartPanel = () => (
    <div className="flex h-full flex-col">
      {/* Header */}
      <div className="flex items-center justify-between border-b border-espresso-200 px-5 py-4">
        <div className="flex items-center gap-2">
          <ShoppingBag className="h-5 w-5 text-espresso-800" />
          <h2 className="font-serif text-lg font-bold text-espresso-950">
            Your Cart
          </h2>
          {cartItemCount > 0 && (
            <span className="rounded-full bg-espresso-900 px-2 py-0.5 text-xs font-semibold text-white">
              {cartItemCount}
            </span>
          )}
        </div>
        <div className="flex items-center gap-2">
          {cart.length > 0 && (
            <button
              type="button"
              onClick={handleClearCart}
              className="text-xs font-medium text-espresso-500 transition hover:text-rose-600"
            >
              Clear
            </button>
          )}
          <button
            type="button"
            aria-label="Close cart"
            onClick={() => setMobileCartOpen(false)}
            className="rounded-lg p-1 text-espresso-600 hover:bg-espresso-100 lg:hidden"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
      </div>

      {/* Scrollable body */}
      <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
        {detailedCartItems.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-espresso-200 bg-espresso-50/60 py-12 text-center">
            <Coffee className="h-10 w-10 text-espresso-300" />
            <p className="mt-3 text-sm font-semibold text-espresso-800">
              Your cart is empty
            </p>
            <p className="mt-1 max-w-[220px] text-xs text-espresso-500">
              Add drinks or cookies from the menu to preview gift card coverage.
            </p>
          </div>
        ) : (
          <>
            {/* Line items */}
            <ul className="space-y-2.5">
              {detailedCartItems.map(({ product, quantity, variantId }) => (
                <li
                  key={variantId}
                  className={`rounded-xl border p-3 transition ${
                    product.acceptsGiftCards
                      ? "border-espresso-200 bg-white"
                      : "border-rose-200 bg-rose-50/60"
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold text-espresso-950">
                        {product.title}
                      </p>
                      <p className="text-xs text-espresso-500">
                        {formatINR(product.unitPrice)} each • {product.sku}
                      </p>
                      {!product.acceptsGiftCards && (
                        <span className="mt-1 inline-flex items-center gap-1 rounded-full bg-rose-100 px-2 py-0.5 text-[11px] font-semibold text-rose-800">
                          <AlertTriangle className="h-3 w-3" />
                          Does not accept gift cards
                        </span>
                      )}
                    </div>
                    <button
                      type="button"
                      aria-label={`Remove ${product.title}`}
                      onClick={() => handleRemoveItem(variantId)}
                      className="rounded-lg p-1 text-espresso-400 transition hover:bg-rose-100 hover:text-rose-700"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>

                  <div className="mt-2.5 flex items-center justify-between">
                    <div className="inline-flex items-center rounded-lg border border-espresso-200 bg-espresso-50">
                      <button
                        type="button"
                        onClick={() =>
                          handleUpdateQuantity(variantId, quantity - 1)
                        }
                        className="px-2.5 py-0.5 text-sm font-bold text-espresso-800 hover:bg-espresso-100 rounded-l-lg"
                      >
                        −
                      </button>
                      <span className="min-w-[1.75rem] text-center text-xs font-semibold text-espresso-950">
                        {quantity}
                      </span>
                      <button
                        type="button"
                        disabled={quantity >= product.stock}
                        onClick={() =>
                          handleUpdateQuantity(variantId, quantity + 1)
                        }
                        className="px-2.5 py-0.5 text-sm font-bold text-espresso-800 hover:bg-espresso-100 rounded-r-lg disabled:opacity-40"
                      >
                        +
                      </button>
                    </div>
                    <span className="text-xs font-medium text-espresso-500">
                      {product.stock} in stock
                    </span>
                  </div>
                </li>
              ))}
            </ul>

            {/* Ineligible cart callout with 1-click remove */}
            {preview?.ineligibleItems && preview.ineligibleItems.length > 0 && (
              <div className="rounded-xl border border-amber-300 bg-amber-50 p-3.5 text-xs text-amber-950">
                <div className="flex items-start gap-2">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
                  <div className="flex-1">
                    <p className="font-semibold">
                      Cart is ineligible for gift cards
                    </p>
                    <p className="mt-1 leading-relaxed text-amber-900">
                      Remove{" "}
                      <strong>
                        {preview.ineligibleItems.map((i) => i.title).join(", ")}
                      </strong>{" "}
                      to use a gift card, or complete checkout normally without one.
                    </p>
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {preview.ineligibleItems.map((item) => (
                        <button
                          key={item.variantId}
                          type="button"
                          onClick={() => handleRemoveItem(item.variantId)}
                          className="rounded-lg bg-amber-200/80 px-2.5 py-1 text-[11px] font-semibold text-amber-950 transition hover:bg-amber-300"
                        >
                          Remove {item.title}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* Gift card input */}
            <div className="rounded-2xl border border-espresso-200 bg-espresso-50/70 p-3.5">
              <div className="mb-2 flex items-center justify-between">
                <label
                  htmlFor="gift-card-code"
                  className="flex items-center gap-1.5 text-xs font-semibold text-espresso-900"
                >
                  <Gift className="h-3.5 w-3.5 text-crema-500" />
                  Gift Card Code (one per order)
                </label>
                {previewLoading && (
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-espresso-500" />
                )}
              </div>

              {!appliedCode ? (
                <form onSubmit={handleApplyGiftCard} className="flex gap-2">
                  <input
                    id="gift-card-code"
                    type="text"
                    value={codeInput}
                    onChange={(e) => setCodeInput(e.target.value)}
                    placeholder="Paste issued code..."
                    autoComplete="off"
                    className="min-w-0 flex-1 rounded-xl border border-espresso-300 bg-white px-3 py-2 text-sm text-espresso-950 placeholder:text-espresso-400 focus:border-espresso-600 focus:outline-none focus:ring-2 focus:ring-espresso-200"
                  />
                  <button
                    type="submit"
                    disabled={previewLoading}
                    className="shrink-0 rounded-xl bg-crema-500 px-3.5 py-2 text-sm font-semibold text-white transition hover:bg-amber-700 disabled:opacity-60"
                  >
                    Apply
                  </button>
                </form>
              ) : (
                <div className="flex items-center justify-between rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-emerald-900">
                      <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-700" />
                      <span>Applied to preview</span>
                    </div>
                    <div className="mt-0.5 text-[11px] text-emerald-800">
                      <code className="font-mono font-semibold">
                        {preview?.maskedCode || "****"}
                      </code>
                      {preview?.expiresAt && (
                        <span className="ml-2">
                          • Expires {formatDateTime(preview.expiresAt)}
                        </span>
                      )}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={handleRemoveGiftCard}
                    className="shrink-0 rounded-lg border border-emerald-300 bg-white px-2.5 py-1 text-xs font-semibold text-emerald-900 transition hover:bg-emerald-100"
                  >
                    Remove
                  </button>
                </div>
              )}

              {/* Preview / live-sync message banner */}
              {cardMessage && (
                <div
                  role="status"
                  className={`mt-2.5 rounded-xl px-3 py-2 text-xs leading-relaxed ${
                    cardMessage.type === "error"
                      ? "bg-rose-50 text-rose-800 ring-1 ring-rose-200"
                      : cardMessage.type === "warning"
                        ? "bg-amber-100 text-amber-950 ring-1 ring-amber-300"
                        : cardMessage.type === "success"
                          ? "bg-emerald-50 text-emerald-800 ring-1 ring-emerald-200"
                          : "bg-espresso-100 text-espresso-800"
                  }`}
                >
                  {cardMessage.text}
                </div>
              )}
            </div>
          </>
        )}
      </div>

      {/* Footer totals & checkout */}
      {detailedCartItems.length > 0 && (
        <div className="border-t border-espresso-200 bg-white px-5 py-4 space-y-3">
          <div className="space-y-1.5 text-sm">
            <div className="flex justify-between text-espresso-600">
              <span>Subtotal</span>
              <span className="font-semibold text-espresso-950">
                {preview ? formatINR(preview.subtotal) : "—"}
              </span>
            </div>

            <div className="flex justify-between text-emerald-700">
              <span>Covered by gift card</span>
              <span className="font-semibold">
                {preview && preview.amountCovered > 0
                  ? `−${formatINR(preview.amountCovered)}`
                  : formatINR(0)}
              </span>
            </div>

            <div className="flex justify-between border-t border-espresso-100 pt-2 text-base font-bold text-espresso-950">
              <span>Amount still due</span>
              <span>{preview ? formatINR(preview.amountDue) : "—"}</span>
            </div>

            {preview?.hasGiftCard && preview.valid && (
              <div className="mt-2 rounded-xl bg-emerald-50 px-3 py-2 text-xs text-emerald-900 ring-1 ring-emerald-200">
                <div className="flex justify-between">
                  <span>Current card balance</span>
                  <span className="font-medium">
                    {formatINR(preview.currentBalance)}
                  </span>
                </div>
                <div className="mt-0.5 flex justify-between font-bold">
                  <span>Projected card balance</span>
                  <span>{formatINR(preview.projectedBalance)}</span>
                </div>
              </div>
            )}
          </div>

          {checkoutError && (
            <div
              role="alert"
              className="rounded-xl border border-rose-300 bg-rose-50 px-3 py-2.5 text-xs leading-relaxed text-rose-900"
            >
              <strong className="block font-semibold">Checkout blocked</strong>
              {checkoutError}
              {appliedCode && (
                <button
                  type="button"
                  onClick={handleRemoveGiftCard}
                  className="mt-2 block rounded-lg bg-rose-200 px-2.5 py-1 text-[11px] font-semibold text-rose-950 hover:bg-rose-300"
                >
                  Remove gift card and try again
                </button>
              )}
            </div>
          )}

          <button
            type="button"
            disabled={checkingOut || previewLoading || !preview}
            onClick={handleCheckout}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-espresso-900 py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-espresso-800 active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-60"
          >
            {checkingOut ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                Verifying & Confirming...
              </>
            ) : preview && preview.amountDue === 0 ? (
              <>
                <CheckCircle2 className="h-4 w-4" />
                Confirm Order (Paid by Gift Card)
              </>
            ) : (
              <>
                <CreditCard className="h-4 w-4" />
                {preview
                  ? `Pay ${formatINR(preview.amountDue)} & Confirm Order`
                  : "Confirm Order"}
              </>
            )}
          </button>
          <p className="text-center text-[11px] text-espresso-500">
            Simulated payment for demo • Backend re-verifies eligibility, stock &amp; expiry on submit
          </p>
        </div>
      )}
    </div>
  )

  return (
    <div className="min-h-screen bg-espresso-50">
      {/* Top Navbar */}
      <header className="sticky top-0 z-30 border-b border-espresso-200/80 bg-white/90 backdrop-blur-md">
        <div className="mx-auto flex max-w-7xl items-center justify-between px-4 py-3.5 sm:px-6">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-espresso-900 text-crema-400 shadow-sm">
              <Coffee className="h-5 w-5" />
            </div>
            <div>
              <h1 className="font-serif text-xl font-bold leading-none text-espresso-950">
                BrewPoints
              </h1>
              <p className="mt-0.5 text-xs text-espresso-500">
                Coffee Shop &amp; Digital Gift Cards
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            {/* Live Sync Indicator */}
            <div
              title={
                lastSyncedAt
                  ? `Last synced: ${formatDateTime(lastSyncedAt)}`
                  : "Connecting to Medusa Admin..."
              }
              className={`hidden items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium sm:inline-flex ${
                syncStatus === "live"
                  ? "bg-emerald-50 text-emerald-800 ring-1 ring-emerald-200"
                  : syncStatus === "polling"
                    ? "bg-amber-50 text-amber-800 ring-1 ring-amber-200"
                    : "bg-espresso-100 text-espresso-600"
              }`}
            >
              <Radio
                className={`h-3 w-3 ${
                  syncStatus === "live" ? "animate-pulse" : ""
                }`}
              />
              {syncStatus === "live"
                ? "Live sync"
                : syncStatus === "polling"
                  ? "Auto-sync"
                  : "Connecting..."}
            </div>

            <button
              type="button"
              onClick={() => loadProducts(false)}
              title="Refresh menu"
              className="rounded-xl border border-espresso-200 bg-white p-2 text-espresso-700 transition hover:bg-espresso-100"
            >
              <RefreshCw
                className={`h-4 w-4 ${loadingProducts ? "animate-spin" : ""}`}
              />
            </button>

            <button
              type="button"
              onClick={() => setMobileCartOpen(true)}
              className="inline-flex items-center gap-2 rounded-xl bg-espresso-900 px-3.5 py-2 text-sm font-semibold text-white lg:hidden"
            >
              <ShoppingBag className="h-4 w-4" />
              <span>{cartItemCount}</span>
            </button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="mx-auto grid max-w-7xl grid-cols-1 gap-6 px-4 py-6 sm:px-6 lg:grid-cols-12 lg:py-8">
        {/* Left: Product Catalogue */}
        <section className="lg:col-span-8 space-y-5">
          {/* Hero Banner */}
          <div className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-espresso-900 via-espresso-800 to-espresso-950 p-6 text-white shadow-lg sm:p-8">
            <div className="relative z-10 max-w-xl">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1 text-xs font-medium text-crema-400 backdrop-blur-sm">
                <Gift className="h-3.5 w-3.5" />
                Powered by MedusaJS v2 Loyalty Module
              </span>
              <h2 className="mt-3 font-serif text-2xl font-bold leading-tight sm:text-3xl">
                Handcrafted brews, spendable with digital gift cards.
              </h2>
              <p className="mt-2 text-sm text-espresso-200">
                Eligibility updates saved in Medusa Admin reflect here instantly.
                Applying a code previews your savings without deducting balance
                until order confirmation.
              </p>
            </div>
            <div className="pointer-events-none absolute -right-10 -top-10 h-48 w-48 rounded-full bg-crema-500/20 blur-2xl" />
            <div className="pointer-events-none absolute -bottom-12 right-12 h-40 w-40 rounded-full bg-amber-300/10 blur-2xl" />
          </div>

          <div className="flex items-center justify-between">
            <h3 className="font-serif text-xl font-bold text-espresso-950">
              Menu
              {products.length > 0 && (
                <span className="ml-2 font-sans text-sm font-normal text-espresso-500">
                  ({products.length} items)
                </span>
              )}
            </h3>
          </div>

          {productsError && (
            <div className="rounded-2xl border border-rose-200 bg-rose-50 p-5 text-sm text-rose-900">
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-rose-600" />
                <div>
                  <p className="font-semibold">Unable to load menu</p>
                  <p className="mt-1 text-xs text-rose-800">{productsError}</p>
                  <p className="mt-1 text-xs text-rose-700">
                    Make sure the MedusaJS v2 backend is running on{" "}
                    <code className="rounded bg-white px-1.5 py-0.5 font-mono">
                      http://localhost:9000
                    </code>{" "}
                    and seeded.
                  </p>
                </div>
              </div>
            </div>
          )}

          {loadingProducts && products.length === 0 ? (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              {[1, 2, 3, 4].map((n) => (
                <div
                  key={n}
                  className="h-64 animate-pulse rounded-2xl border border-espresso-200 bg-white"
                />
              ))}
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              {products.map((product) => {
                const existing = cart.find(
                  (i) => i.variantId === product.variantId
                )
                return (
                  <ProductCard
                    key={product.id}
                    product={product}
                    quantityInCart={existing?.quantity ?? 0}
                    onAdd={handleAddToCart}
                    onUpdateQuantity={handleUpdateQuantity}
                  />
                )
              })}
            </div>
          )}
        </section>

        {/* Right: Desktop Sticky Cart Sidebar */}
        <aside className="hidden lg:col-span-4 lg:block">
          <div className="sticky top-20 h-[calc(100vh-6.5rem)] overflow-hidden rounded-3xl border border-espresso-200 bg-white shadow-sm">
            {renderCartPanel()}
          </div>
        </aside>
      </main>

      {/* Mobile Cart Drawer */}
      {mobileCartOpen && (
        <div className="fixed inset-0 z-40 flex justify-end bg-espresso-950/50 backdrop-blur-sm lg:hidden">
          <div className="h-full w-full max-w-sm bg-white shadow-2xl">
            {renderCartPanel()}
          </div>
        </div>
      )}

      {/* Mobile Floating Cart Bar */}
      {cartItemCount > 0 && !mobileCartOpen && (
        <div className="fixed inset-x-4 bottom-4 z-20 lg:hidden">
          <button
            type="button"
            onClick={() => setMobileCartOpen(true)}
            className="flex w-full items-center justify-between rounded-2xl bg-espresso-900 px-4 py-3.5 text-sm font-semibold text-white shadow-xl"
          >
            <span className="flex items-center gap-2">
              <ShoppingBag className="h-4 w-4 text-crema-400" />
              {cartItemCount} item{cartItemCount === 1 ? "" : "s"} in cart
            </span>
            <span>{preview ? formatINR(preview.amountDue) : "View cart"}</span>
          </button>
        </div>
      )}

      {/* Receipt Modal */}
      {receipt && (
        <OrderReceiptModal
          receipt={receipt}
          onClose={() => setReceipt(null)}
        />
      )}
    </div>
  )
}
