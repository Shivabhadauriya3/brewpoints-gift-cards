"use client"

import { CheckCircle2, Gift, Receipt, X } from "lucide-react"
import type { CheckoutReceipt } from "@/lib/types"
import { formatDateTime, formatINR } from "@/lib/format"

interface OrderReceiptModalProps {
  receipt: CheckoutReceipt
  onClose: () => void
}

export default function OrderReceiptModal({
  receipt,
  onClose,
}: OrderReceiptModalProps) {
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-espresso-950/60 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="receipt-title"
    >
      <div className="relative w-full max-w-md overflow-hidden rounded-3xl border border-espresso-200 bg-white shadow-2xl">
        {/* Top banner */}
        <div className="bg-gradient-to-br from-emerald-700 to-emerald-800 px-6 py-6 text-white">
          <button
            type="button"
            onClick={onClose}
            aria-label="Close receipt"
            className="absolute right-4 top-4 rounded-full bg-white/15 p-1.5 text-white transition hover:bg-white/25"
          >
            <X className="h-4 w-4" />
          </button>

          <div className="flex items-center gap-3">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-white/20">
              <CheckCircle2 className="h-7 w-7 text-white" />
            </div>
            <div>
              <h2 id="receipt-title" className="font-serif text-xl font-bold">
                Order Confirmed
              </h2>
              <p className="text-xs text-emerald-100">
                Reference #{receipt.displayId} • {formatDateTime(receipt.createdAt)}
              </p>
            </div>
          </div>
        </div>

        {/* Receipt body */}
        <div className="max-h-[70vh] overflow-y-auto px-6 py-5 space-y-5">
          {/* Items */}
          <div>
            <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-espresso-500">
              <Receipt className="h-3.5 w-3.5" />
              Items Purchased
            </div>
            <ul className="divide-y divide-espresso-100 rounded-xl border border-espresso-100 bg-espresso-50/50">
              {receipt.items.map((item) => (
                <li
                  key={`${item.sku}-${item.title}`}
                  className="flex items-center justify-between px-3.5 py-2.5 text-sm"
                >
                  <div>
                    <span className="font-medium text-espresso-950">
                      {item.quantity} × {item.title}
                    </span>
                    <span className="ml-2 text-xs text-espresso-500">
                      {item.sku}
                    </span>
                  </div>
                  <span className="font-semibold text-espresso-900">
                    {formatINR(item.lineTotal)}
                  </span>
                </li>
              ))}
            </ul>
          </div>

          {/* Payment summary */}
          <div className="space-y-2 rounded-xl border border-espresso-200 bg-white p-4 text-sm">
            <div className="flex justify-between text-espresso-600">
              <span>Order subtotal</span>
              <span className="font-medium text-espresso-950">
                {formatINR(receipt.subtotal)}
              </span>
            </div>

            <div className="flex justify-between text-emerald-700">
              <span className="inline-flex items-center gap-1">
                <Gift className="h-3.5 w-3.5" />
                Paid by gift card
              </span>
              <span className="font-semibold">
                {receipt.paidByGiftCard > 0
                  ? `−${formatINR(receipt.paidByGiftCard)}`
                  : formatINR(0)}
              </span>
            </div>

            <div className="flex justify-between border-t border-espresso-100 pt-2 text-base font-bold text-espresso-950">
              <span>Paid separately</span>
              <span>{formatINR(receipt.paidSeparately)}</span>
            </div>
          </div>

          {/* Gift card details (strictly masked code!) */}
          {receipt.maskedGiftCardCode && (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50/80 p-3.5 text-xs text-emerald-900">
              <div className="flex items-center justify-between">
                <span className="font-semibold">Gift card used (masked)</span>
                <code className="rounded bg-white px-2 py-0.5 font-mono text-[11px] font-semibold text-emerald-800 ring-1 ring-emerald-200">
                  {receipt.maskedGiftCardCode}
                </code>
              </div>
              {receipt.updatedCardBalance !== null && (
                <div className="mt-2 flex items-center justify-between border-t border-emerald-200/70 pt-2 text-sm">
                  <span>Updated card balance</span>
                  <span className="font-bold text-emerald-900">
                    {formatINR(receipt.updatedCardBalance)}
                  </span>
                </div>
              )}
              <p className="mt-1.5 text-[11px] text-emerald-700">
                For security, the full gift card code is never displayed on receipts.
              </p>
            </div>
          )}

          <button
            type="button"
            onClick={onClose}
            className="w-full rounded-xl bg-espresso-900 py-3 text-sm font-semibold text-white transition hover:bg-espresso-800"
          >
            Start a Fresh Cart
          </button>
        </div>
      </div>
    </div>
  )
}
