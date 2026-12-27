/**
 * Mask a gift card code so the full code is NEVER exposed on a receipt
 * or public confirmation screen.
 *
 * Example:
 *   "GC-ABCD-1234-WXYZ" -> "****-****-****-WXYZ"
 *   "ABCD1234"          -> "****1234"
 *   "AB"                -> "****"
 */
export function maskGiftCardCode(code: string): string {
  const normalized = code.trim()
  if (normalized.length <= 4) {
    return "****"
  }

  if (normalized.includes("-")) {
    const parts = normalized.split("-")
    const last = parts[parts.length - 1]
    const maskedParts = parts.slice(0, -1).map((p) => "*".repeat(Math.max(p.length, 4)))
    if (last.length > 4) {
      return [...maskedParts, `${"*".repeat(last.length - 4)}${last.slice(-4)}`].join("-")
    }
    return [...maskedParts, last].join("-")
  }

  return `****${normalized.slice(-4)}`
}
