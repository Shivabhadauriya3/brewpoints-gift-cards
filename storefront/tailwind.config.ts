import type { Config } from "tailwindcss"

const config: Config = {
  content: ["./src/**/*.{js,ts,jsx,tsx,mdx}"],
  theme: {
    extend: {
      colors: {
        espresso: {
          50: "#faf6f2",
          100: "#f3ebe2",
          200: "#e6d5c3",
          300: "#d4b799",
          400: "#be926a",
          500: "#a8744b",
          600: "#8f5c3a",
          700: "#73472e",
          800: "#5d3a27",
          900: "#3e261a",
          950: "#24150e",
        },
        crema: {
          400: "#d9a05b",
          500: "#c8863c",
        },
      },
      fontFamily: {
        sans: ["var(--font-inter)", "system-ui", "sans-serif"],
        serif: ["var(--font-playfair)", "Georgia", "serif"],
      },
    },
  },
  plugins: [],
}

export default config
