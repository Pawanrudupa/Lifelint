---
trigger: glob
globs: apps/web/**
description: Frontend rules for Lifelint (design, motion, accessibility)
---
- Follow @docs/04_DESIGN_SYSTEM.md exactly. Light only. No dark mode, neon, purple gradients, glassmorphism, chat bubbles or emoji in UI.
- Tokens come from CSS variables / Tailwind theme mirroring the design doc. Never hard-code hex values in components.
- TypeScript strict. Types come from `contracts/types.ts` (import via path alias, do not duplicate).
- All data goes through `src/lib/api.ts`; it must honour `NEXT_PUBLIC_USE_FIXTURES=1` using `contracts/fixtures`.
- Motion: GSAP + ScrollTrigger + Lenis. One orchestrated moment per landing chapter. Everything respects `prefers-reduced-motion`.
- Every drag interaction has a button alternative. Visible focus. Semantic HTML first.
- Illustrations are hand-authored inline SVG in the riso style (ink linework + offset flat fill). No stock or generated bitmaps.
- After UI changes: run the app, screenshot at 1440 / 1024 / 390, compare to the doc, fix drift.
