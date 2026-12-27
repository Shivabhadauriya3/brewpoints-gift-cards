/**
 * Display formatting utility for INR amounts.
 * NOTE: This file contains NO balance/discount arithmetic — all pricing,
 * eligibility, and gift card coverage calculations happen strictly on
 * the MedusaJS v2 backend.
 */
const inrFormatter = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  maximumFractionDigits: 0,
})

export function formatINR(amount: number): string {
  return inrFormatter.format(amount)
}

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return "No expiry"
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return "Unknown"
  return date.toLocaleString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  })
}
