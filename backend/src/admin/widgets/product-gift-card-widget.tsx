import { defineWidgetConfig } from "@medusajs/admin-sdk"
import type { DetailWidgetProps, AdminProduct } from "@medusajs/framework/types"
import { Container, Heading, Switch, Text, Badge, toast } from "@medusajs/ui"
import { useCallback, useEffect, useState } from "react"
import { sdk } from "../lib/sdk"

interface SettingResponse {
  product_id: string
  accepts_gift_cards: boolean
  updated_at?: string | null
}

/**
 * Medusa Admin Product Editor Widget
 *
 * Injected into `product.details.side.before` so shop owners can toggle
 * "Accepts gift cards" directly from any product page. Saving updates the
 * custom `giftCardEligibility` module record linked to the Product Module
 * and immediately broadcasts an SSE event to open storefronts (< 2s SLA).
 */
const ProductGiftCardWidget = ({
  data: product,
}: DetailWidgetProps<AdminProduct>) => {
  const [acceptsGiftCards, setAcceptsGiftCards] = useState<boolean>(true)
  const [loading, setLoading] = useState<boolean>(true)
  const [saving, setSaving] = useState<boolean>(false)

  const fetchSetting = useCallback(async () => {
    setLoading(true)
    try {
      const res = await sdk.client.fetch<SettingResponse>(
        `/admin/products/${product.id}/gift-card-setting`,
        { method: "GET" }
      )
      setAcceptsGiftCards(res.accepts_gift_cards)
    } catch (error) {
      console.error("Failed to load gift card eligibility setting:", error)
      toast.error("Could not load gift card eligibility setting")
    } finally {
      setLoading(false)
    }
  }, [product.id])

  useEffect(() => {
    fetchSetting()
  }, [fetchSetting])

  const handleToggle = async (nextValue: boolean) => {
    const previous = acceptsGiftCards
    setAcceptsGiftCards(nextValue)
    setSaving(true)

    try {
      const res = await sdk.client.fetch<SettingResponse>(
        `/admin/products/${product.id}/gift-card-setting`,
        {
          method: "POST",
          body: { accepts_gift_cards: nextValue },
        }
      )
      setAcceptsGiftCards(res.accepts_gift_cards)
      toast.success(
        res.accepts_gift_cards
          ? `${product.title} now accepts gift cards`
          : `${product.title} no longer accepts gift cards`
      )
    } catch (error) {
      setAcceptsGiftCards(previous)
      console.error("Failed to update gift card eligibility:", error)
      toast.error("Failed to save Accepts gift cards setting")
    } finally {
      setSaving(false)
    }
  }

  return (
    <Container className="divide-y p-0">
      <div className="flex items-center justify-between px-6 py-4">
        <Heading level="h2">Gift Card Eligibility</Heading>
        <Badge color={acceptsGiftCards ? "green" : "grey"} size="2xsmall">
          {loading ? "Loading..." : acceptsGiftCards ? "Yes" : "No"}
        </Badge>
      </div>
      <div className="px-6 py-4 flex items-center justify-between gap-4">
        <div className="flex flex-col gap-1">
          <Text size="small" weight="plus">
            Accepts gift cards
          </Text>
          <Text size="xsmall" className="text-ui-fg-subtle">
            Applies immediately to every issued gift card and open storefront cart.
          </Text>
        </div>
        <Switch
          id={`accepts-gift-cards-${product.id}`}
          checked={acceptsGiftCards}
          disabled={loading || saving}
          onCheckedChange={handleToggle}
          aria-label="Accepts gift cards"
        />
      </div>
    </Container>
  )
}

export const config = defineWidgetConfig({
  zone: "product.details.side.before",
})

export default ProductGiftCardWidget
