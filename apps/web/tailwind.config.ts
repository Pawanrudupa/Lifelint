import type { Config } from "tailwindcss";

const config: Config = {
  content: ["./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        cotton: "rgb(var(--cotton-rgb) / <alpha-value>)",
        paper: "rgb(var(--paper-rgb) / <alpha-value>)",
        ink: "rgb(var(--ink-rgb) / <alpha-value>)",
        apricot: "rgb(var(--apricot-rgb) / <alpha-value>)",
        "apricot-wash": "rgb(var(--apricot-wash-rgb) / <alpha-value>)",
        "apricot-deep": "rgb(var(--apricot-deep-rgb) / <alpha-value>)",
        snag: "rgb(var(--snag-rgb) / <alpha-value>)",
        healed: "rgb(var(--healed-rgb) / <alpha-value>)",
        /* Temporary until B1b (L3) removes .sage-linen from SafetyBoundarySection */
        "sage-wash": "rgb(var(--sage-wash-rgb) / <alpha-value>)",
        thread: "rgb(var(--thread-rgb) / <alpha-value>)",
      },
      fontFamily: {
        serif: ["var(--font-serif)", "Georgia", "serif"],
        sans: ["var(--font-sans)", "system-ui", "sans-serif"],
        mono: ["var(--font-mono)", "monospace"],
      },
      boxShadow: {
        print: "var(--print-shadow)",
      },
    },
  },
  plugins: [],
};

export default config;
