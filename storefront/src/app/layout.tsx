import type { Metadata } from "next"
import "./globals.css"

export const metadata: Metadata = {
  title: "BrewPoints — Coffee Shop & Gift Card Storefront",
  description:
    "Browse handcrafted coffees and treats, check live gift card eligibility, and redeem BrewPoints digital gift cards seamlessly.",
}

export default function RootLayout({
  children,
}: {
  children: React.ReactNode
}) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body className="min-h-screen antialiased" suppressHydrationWarning>
        {children}
      </body>
    </html>
  )
}
