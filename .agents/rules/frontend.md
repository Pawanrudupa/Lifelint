---
trigger: glob
globs: apps/web/**
description: Frontend rules for Lifelint (design, motion, accessibility)
---
- Follow @docs/04_DESIGN_SYSTEM.md exactly (palette v2). Light only: orange (apricot) brand fills, crimson problems paired with the knot shape and a text label (never colour alone), green only for resolved states. No blue or indigo anywhere, no dark mode, neon, purple gradients, glassmorphism, chat bubbles, emoji, or "demo" copy in UI.
- Tokens come from CSS variables / Tailwind theme mirroring the design doc. Never hard-code hex values in components.
- TypeScript strict. Types come from `contracts/types.ts` (import via path alias, do not duplicate).
- All data goes through `src/lib/api.ts`; it must honour `NEXT_PUBLIC_USE_FIXTURES=1` using `contracts/fixtures`.
- Motion: GSAP + ScrollTrigger + Lenis. One orchestrated moment per landing chapter. Everything respects `prefers-reduced-motion`.
- Every drag interaction has a button alternative. Visible focus. Semantic HTML first.
- Curated photographs of textiles, thread, sewing tools and hands at work (no faces) are allowed alongside hand-authored riso inline SVG (ink linework + offset flat fill), warm-graded to the palette and credited in `CREDITS.md` per @docs/04_DESIGN_SYSTEM.md.
- After UI changes: run the app, screenshot at 1440 / 1024 / 390, verify reduced motion and keyboard order, compare to @docs/04_DESIGN_SYSTEM.md, and fix drift.
