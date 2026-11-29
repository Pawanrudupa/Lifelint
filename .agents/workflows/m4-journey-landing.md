---
description: M4. Landing scroll journey, design system components, thread canvas
---
# M4: landing journey
Read docs/04 fully and the frontend rule. Plan first; include a short design plan and confirm it avoids the defaults listed in the doc's "Review against defaults".
1. Scaffold `apps/web` (Next.js App Router, TypeScript strict, Tailwind, gsap, lenis, zustand, clsx). Load fonts with next/font: Young Serif, Schibsted Grotesk, Spline Sans Mono. Set light-only color scheme. Mirror tokens from the doc.
2. Build primitives: CareLabel, Patch, Hangtag, SnagPin, SpoolMeter, Marquee, and the inline SVG illustrations (needle, spool, lint roller, seam ripper, thimble) in the riso style.
3. Build ThreadCanvas to the spec (verlet, pointer repel, two red snags, pause off-screen, reduced-motion static frame).
4. Build the journey at `/`: hero plus chapters 1-7 with the exact copy in the doc. Pinned horizontal track for chapters 2-5 on desktop; vertical stack on mobile. Left-edge spool progress. Lenis + ScrollTrigger.
5. Chapter 6 reads `/api/evals/latest` (fallback to fixture with a clear "sample data" label if the API is down; never present fixture numbers as real results).
Verify: open the browser, scroll the full page, screenshot at 1440/1024/390, compare to the doc, fix drift; check keyboard focus and reduced motion. Commit `feat(m4): landing journey`.
