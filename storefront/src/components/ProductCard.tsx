"use client"

import { Coffee, Cookie, Gift, Plus, Ban, Sparkles } from "lucide-react"
import type { StoreProduct } from "@/lib/types"
import { formatINR } from "@/lib/format"

interface ProductCardProps {
  product: StoreProduct
  quantityInCart: number
  onAdd: (product: StoreProduct) => void
  onUpdateQuantity: (variantId: string, quantity: number) => void
}

function getCategoryAccent(title: string) {
  const lower = title.toLowerCase()
  if (lower.includes("cookie") || lower.includes("cake") || lower.includes("pastry")) {
    return {
      icon: Cookie,
      bg: "from-amber-100 to-orange-50",
      iconColor: "text-amber-800",
    }
  }
  if (lower.includes("cold") || lower.includes("iced")) {
    return {
      icon: Sparkles,
      bg: "from-sky-100/80 to-espresso-100",
      iconColor: "text-espresso-800",
    }
  }
  return {
    icon: Coffee,
    bg: "from-espresso-100 to-amber-50",
    iconColor: "text-espresso-800",
  }
}

export default function ProductCard({
  product,
  quantityInCart,
  onAdd,
  onUpdateQuantity,
}: ProductCardProps) {
  const outOfStock = product.stock <= 0
  const maxReached = quantityInCart >= product.stock
  const accent = getCategoryAccent(product.title)
  const Icon = accent.icon

  return (
    <article className="group flex flex-col overflow-hidden rounded-2xl border border-espresso-200/80 bg-white shadow-sm transition-all duration-200 hover:-translate-y-0.5 hover:border-espresso-300 hover:shadow-md">
      {/* Visual header */}
      <div
        className={`relative flex h-36 items-center justify-center bg-gradient-to-br ${accent.bg}`}
      >
        <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-white/80 shadow-sm backdrop-blur-sm transition-transform duration-200 group-hover:scale-105">
          <Icon className={`h-8 w-8 ${accent.iconColor}`} strokeWidth={1.75} />
        </div>

        {/* SKU badge */}
        <span className="absolute left-3 top-3 rounded-full bg-white/90 px-2.5 py-0.5 text-[11px] font-semibold tracking-wider text-espresso-700 shadow-sm">
          {product.sku}
        </span>

        {/* Live Gift Card Eligibility badge */}
        <span
          className={`absolute right-3 top-3 inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold shadow-sm ${
            product.acceptsGiftCards
              ? "bg-emerald-50 text-emerald-800 ring-1 ring-emerald-200"
              : "bg-rose-50 text-rose-800 ring-1 ring-rose-200"
          }`}
        >
          {product.acceptsGiftCards ? (
            <>
              <Gift className="h-3 w-3" />
              Accepts gift cards
            </>
          ) : (
            <>
              <Ban className="h-3 w-3" />
              No gift cards
            </>
          )}
        </span>
      </div>

      {/* Content */}
      <div className="flex flex-1 flex-col p-4">
        <div className="flex items-start justify-between gap-2">
          <div>
            <h3 className="font-serif text-lg font-semibold leading-snug text-espresso-950">
              {product.title}
            </h3>
            {product.description && (
              <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-espresso-600">
                {product.description}
              </p>
            )}
          </div>
        </div>

        <div className="mt-auto flex items-end justify-between gap-3 pt-4">
          <div>
            <div className="text-xl font-bold tracking-tight text-espresso-950">
              {formatINR(product.unitPrice)}
            </div>
            <div
              className={`mt-0.5 text-xs font-medium ${
                outOfStock
                  ? "text-rose-600"
                  : product.stock <= 3
                    ? "text-amber-700"
                    : "text-espresso-500"
              }`}
            >
              {outOfStock
                ? "Out of stock"
                : `${product.stock} in stock`}
            </div>
          </div>

          {quantityInCart === 0 ? (
            <button
              type="button"
              disabled={outOfStock}
              onClick={() => onAdd(product)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-espresso-900 px-3.5 py-2 text-sm font-semibold text-white transition hover:bg-espresso-800 active:scale-[0.98] disabled:cursor-not-allowed disabled:bg-espresso-200 disabled:text-espresso-500"
            >
              <Plus className="h-4 w-4" />
              Add
            </button>
          ) : (
            <div className="inline-flex items-center rounded-xl border border-espresso-300 bg-espresso-50">
              <button
                type="button"
                aria-label={`Decrease quantity of ${product.title}`}
                onClick={() =>
                  onUpdateQuantity(product.variantId, quantityInCart - 1)
                }
                className="px-2.5 py-1.5 text-sm font-bold text-espresso-800 transition hover:bg-espresso-100 rounded-l-xl"
              >
                −
              </button>
              <span className="min-w-[2rem] text-center text-sm font-semibold text-espresso-950">
                {quantityInCart}
              </span>
              <button
                type="button"
                aria-label={`Increase quantity of ${product.title}`}
                disabled={maxReached}
                onClick={() =>
                  onUpdateQuantity(product.variantId, quantityInCart + 1)
                }
                className="px-2.5 py-1.5 text-sm font-bold text-espresso-800 transition hover:bg-espresso-100 rounded-r-xl disabled:cursor-not-allowed disabled:opacity-40"
              >
                +
              </button>
            </div>
          )}
        </div>
      </div>
    </article>
  )
}
