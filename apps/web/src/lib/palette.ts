/**
 * Palette v2 mirrors of `:root` tokens in `src/app/globals.css`.
 * Use ONLY in Next.js entrypoints where CSS variables are unavailable
 * (RootLayout viewport themeColor, OpenGraph ImageResponse, GlobalError fallback, Canvas fallbacks).
 * UI components must use CSS variables (`var(--*)`) or Tailwind theme classes instead.
 */
export const PALETTE = {
  cotton: "#F5F4EE",
  paper: "#FDFCF7",
  ink: "#1F1815",
  apricot: "#F7A96C",
  apricotWash: "#FCE8D5",
  apricotDeep: "#B84B17",
  snag: "#B3123F",
  healed: "#237857",
  thread: "#C9C6BB",
  printShadow: "3px 3px 0 rgba(31, 24, 21, 0.14)",
} as const;
