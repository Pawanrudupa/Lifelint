# 04. Design system: "The Loom"

## Brief
- Subject: a tool that finds broken commitments across mail and calendar and fixes them as reviewable patches.
- Audience: ordinary busy people (students, freelancers, parents), and hackathon judges seeing it for 3 minutes.
- Primary job: make "your promises are threads; here are the ones about to snag" felt in seconds, then let the user review and merge a fix with confidence.
- Client direction (pinned, follow exactly): a premium, scroll-driven **journey** site in the spirit of the wHACKiest 2026 site (one strong metaphor carrying the whole page, illustrated tactile objects, playful craft). **Light and warm. Not dark. Not "AI slop".** We borrow the principles, not its visuals: that site is retro-computing circuitry; Lifelint is textile.

## Metaphor (use everywhere, consistently)
Life is a fabric. Commitments are threads. A violation is a **snag**. A fix is a **patch** (also the developer word for a diff). Merge is **stitching**. Revert is the **seam ripper**. Scanning is the **lint roller**. The health score is a **spool**.

## Decisions (palette v2)
1. Blue and indigo are removed everywhere. **Orange (apricot) is the brand colour.**
2. Real photographs are allowed, from a curated set with credits. (The earlier "illustration only" rule is replaced.)
3. The landing page gets richer interactive sections and motion, within the performance and honesty rules below.

## Design plan
### Color (named tokens v2)
| token | hex | role |
|---|---|---|
| cotton | `#F5F4EE` | page ground (shirting-cotton, natural unbleached tone) |
| paper | `#FDFCF7` | objects: labels, patches, panels |
| ink | `#1F1815` | warm near-black: text and linework (never pure black) |
| apricot | `#F7A96C` | brand fill (never text, never thin lines; always add an ink outline on cotton) |
| apricot-wash | `#FCE8D5` | quiet fills |
| apricot-deep | `#B84B17` | brand text, links, threads, dyed-cloth panel |
| snag | `#B3123F` | problems only (crimson, changed from `#C6281E`; snags, denials) |
| healed | `#237857` | resolved state only |
| thread | `#C9C6BB` | idle threads, rules, disabled |

Removed tokens: `--indigo`, `--indigo-wash`, `--turmeric`, `--sage-wash`.

Rules: acid green, harsh neon orange, blue, indigo, and purple are banned. Crimson (`#B3123F`) means problem and is always paired with the knot shape and a text label; green (`#237857`) means resolved or healed only, never decorative.

### Contrast audit (measured against cotton `#F5F4EE` and paper `#FDFCF7`; re-run if either changes)
| pair | ratio | verdict |
|---|---|---|
| ink on cotton | 15.9 | use freely |
| ink on apricot | 9.0 | primary button text |
| ink on apricot-wash | 14.7 | use freely |
| apricot-deep on cotton / paper | 4.7 / 5.0 | text and links (AA) |
| apricot-deep on apricot-wash | 4.35 | **fails for small text: use ink on wash** |
| paper on apricot-deep | 5.0 | dyed-cloth panel text |
| paper on apricot | 1.9 | **never** |
| apricot on cotton | 1.8 | **fill only; always add an ink outline** |
| crimson `#B3123F` on cotton / wash | 6.2 / 5.7 | problems |
| healed on cotton | 4.9 | resolved |

**Colour collision found:** the earlier snag red `#C6281E` was only about 19 units (CIE76) from `apricot-deep`, so problems read as the brand colour. Crimson `#B3123F` is about 37 units away. Also always pair problems with the knot shape and a text label.

### Usage rules
- Primary button: `apricot` fill, `ink` text, `2px` `ink` border, hard print shadow that collapses on press.
- Links: `apricot-deep` text with a stitched underline.
- Focus ring: `2px` `ink` plus `2px` `apricot-deep`, offset `2px`.
- Loom: events are `paper` with an `ink` outline; work blocks are `apricot-wash` with a dashed `apricot-deep` border; reminders are button markers; healed threads are `ink` with a healed knot.
- Journey thread: `apricot-deep`, needle in `ink`.
- Dyed-cloth panel (proof chapter): `apricot-deep` ground with weave pattern and `paper` text. Never place crimson problems on it.
- No pure black, no pure white, no near-black fills larger than a button, and no gradients except the scroll-linked wash between `cotton` and `apricot-wash`.

### Type
- Display: **Young Serif** (chunky, friendly old-style). Headlines 56-132px, tracking -0.02em, line-height 1.02. Never accent a single word in a headline.
- Body: **Schibsted Grotesk** 17-18px / 1.6, measure <= 68ch.
- Data/labels: **Spline Sans Mono** 12-13px, sentence case. ALL CAPS is allowed only inside the care-label component, because garment labels are caps in the real world.
- Scale: 12 / 14 / 17 / 22 / 32 / 48 / 72 / 112-132. Use `clamp()` for the top three.

### Shapes (each object has its own silhouette; no identical rounded cards)
- **Care label** (info, warnings, risk): paper rectangle, 2px radius, folded top-left corner, dashed stitch along the edge, tiny sans caps text. Example: "WASH COLD. REVIEW BEFORE MERGING."
- **Patch** (change sets): irregular rounded square (14px, slightly uneven), rotated +/-1.2 degrees, `apricot-wash` or `paper` fill, visible running-stitch border.
- **Hangtag** (audit entries): paper tag with a punched hole and string.
- **Spool** (score): horizontal spool with thread wound proportional to score.
- **Snag pin**: a knot with three frayed strands, snag crimson (`#B3123F`), always paired with a text label, small pulse once on appearing (not looping).
- **Thread**: 1.5px line, `ink` or `thread` (`#C9C6BB`); active/journey threads use `apricot-deep`; healed threads are `ink` with a healed green (`#237857`) knot.
- Shadows: none by default. Raised objects use a hard print offset (`3px 3px 0 rgba(31,24,21,.14)`), never soft grey blur shadows.
- Texture: deterministic pre-rendered cotton grain at 4-5% over `cotton`; woven CSS pattern (`repeating-linear-gradient`, 2px) on dyed-cloth (`apricot-deep` / `apricot`) panels.
- Visual craft style: ink linework plus flat color fill offset by (2px, 2px) like a riso print misregistration (`NeedleSvg`, `SpoolSvg`, `LintRollerSvg`, `SeamRipperSvg`, `ThimbleSvg`, `ButtonSvg`), paired cleanly with curated warm-graded photography in stitched or deckled cutouts.

### Photography
- **Allowed:** real photographs of textiles, thread, sewing tools and hands at work (no faces), warm daylight, macro detail.
- **Not allowed:** faces, brand logos, screens showing other products, anything that implies customers, testimonials or user counts.
- **Sources:** your own phone photos are best (natural light on a wooden table or cotton). Free libraries (Unsplash, Pexels, Pixabay) are fine; read each photo's licence page and record photographer and URL in `CREDITS.md`.
- **Shot list (10):** 1 linen weave macro; 2 spools of thread on a wooden table; 3 needle being threaded (hands only); 4 seam ripper and scissors on a cutting mat; 5 buttons in a tin; 6 tangled thread knot macro; 7 a sewn patch on denim; 8 tailor's chalk and ruler; 9 pinking-shear zigzag edge; 10 folded stack of cotton fabric.
- **Search keywords:** "linen texture macro", "thread spools wooden table", "threading needle hands", "seam ripper", "vintage buttons tin", "tangled thread", "denim patch stitching", "tailor chalk ruler", "pinking shears", "folded fabric stack".
- **Treatment:** one consistent warm grade (slight warmth, lowered saturation, multiply an `apricot-wash` overlay at about 10 percent); crops 4:5, 1:1 or 16:9 only; stitched or deckled mask; captions as care labels. Never full-bleed behind text; text sits on `paper` labels.
- **Technical:** `next/image`; AVIF and WebP; widths at most 1600 (desktop) and 800 (mobile); each file at most 120 KB after optimisation; blur placeholders; only the hero image has `priority`; meaningful alt text or empty alt for decoration; total images above the fold at most 600 KB, whole page at most 2 MB.

### Layout concept
Editorial, left-aligned text, generous whitespace, objects breaking the grid. The landing page is one continuous journey; the app is a calm workbench.
```
LANDING (desktop)
+--------------------------------------------------------------+
| Lifelint                                   [Open the Loom]    |
|                                                              |
|  Your promises are threads.        ~~~~ live thread canvas ~~~|
|  Lifelint finds the ones            ~~~~ (14 threads, cursor |
|  about to snag.                     ~~~~  pushes them; 2 snags|
|                                                              |
|  [ Open the Loom ]   (scroll to follow the thread)           |
+--------------------------------------------------------------+
| thin spool progress on the left edge advances with scroll    |

APP: THE LOOM (>=1024px)
+--------------------------------------------------------------+
| Lifelint   Tue 1 Dec        spool [=====----] 43   [Scan]    |
+-----------------------------------------+--------------------+
|  Mon Tue Wed Thu Fri Sat Sun   (warp)   |  Snags (8)         |
|  8  |   |   |   |   |                   |  care-label list,  |
|  9  |   |   X   |   |   weft = events   |  sorted by urgency |
|  ... threads cross; crimson snag pins   |  click -> camera   |
|                                          |  eases to the snag |
+-----------------------------------------+--------------------+
```

### Principles
1. **One memorable thing:** the live thread canvas hero and the stitch-merge moment. Everything else stays quiet and disciplined.
2. **Real content over decoration:** every label states something true about the data.
3. **Motion answers actions** (scan, merge, undo) and one orchestrated moment per landing chapter. No fade-up on every section, no hover wiggle on every card.
4. **Plain language:** sentence case, active verbs, no arrows on buttons, no middle-dot meta strings.

### Review against defaults (done before building; keep it true)
Avoided: cold navy/blue tech-startup defaults and indigo leftovers (we use warm unbleached cotton `#F5F4EE`, apricot `#F7A96C` fills, `apricot-deep` `#B84B17` strokes/links, espresso ink `#1F1815`, and crimson `#B3123F` strictly for problems paired with the knot shape and a text label); dark mode with a single neon accent; identical rounded cards with soft grey shadows; mono data labels everywhere (mono is limited to times, ids, counts).

## Tokens (CSS variables; mirror in Tailwind theme)
```css
:root{
  --cotton:#F5F4EE;        /* page ground */
  --paper:#FDFCF7;         /* objects: labels, patches, panels */
  --ink:#1F1815;           /* warm near-black: text and linework */
  --apricot:#F7A96C;       /* brand fill (never text, never thin lines) */
  --apricot-wash:#FCE8D5;  /* quiet fills */
  --apricot-deep:#B84B17;  /* brand text, links, threads, dyed-cloth panel */
  --snag:#B3123F;          /* problems only (crimson, changed from #C6281E) */
  --healed:#237857;        /* resolved only */
  --thread:#C9C6BB;        /* idle threads, rules, disabled */
  --print-shadow:3px 3px 0 rgba(31,24,21,.14);
  --ease-out:cubic-bezier(.2,.8,.2,1); --ease-inout:cubic-bezier(.65,0,.35,1);
  --d-fast:160ms; --d-base:320ms; --d-slow:640ms;
}
```
Removed: `--indigo`, `--indigo-wash`, `--turmeric`, `--sage-wash`.

Color-scheme is **light only** (`<meta name="color-scheme" content="light">`). No dark mode toggle. Focus ring: `2px` `ink` plus `2px` `apricot-deep`, offset `2px`.

## Landing journey (route `/`)
Smooth scroll with Lenis; GSAP ScrollTrigger. A slim vertical **spool** at the left edge shows progress. Chapters 02-05 use a **pinned horizontal track** on desktop (the fabric travels sideways as you scroll); on mobile they stack vertically with no pin.

### Final section order
Header, hero (collage), see a snag, chapter 1 tangle, chapter 2 roller, chapter 3 pattern (rules gallery), chapter 4 patch (with compare slider), chapter 5 seal, safety, privacy, product preview (real screenshots, after the Loom exists), chapter 6 proof, comparison and status, FAQ, chapter 7 begin and footer.

### Core chapters (0-7)
| # | chapter | scene | exact copy |
|---|---|---|---|
| 0 | Hero | live thread canvas behind photo collage; two threads are crimson-snagged | H1: "Your promises are threads. Lifelint finds the ones about to snag." Sub: "It reads your mail and calendar, checks that your commitments add up, and fixes what doesn't as patches you can review and undo." CTA: "Open the Loom" (sample week counts labelled as sample) |
| 1 | The tangle | threads drift into a messy knot of real examples (email lines, calendar blocks) | "You said Friday. Your calendar said nothing." |
| 2 | The inspection | a lint roller sweeps across; snags light up with labelled examples (matching the invariant card count) | "Lint roller on. Eight things are about to come loose." |
| 3 | The pattern | invariants shown as pattern pieces (cut-out paper patterns) and rules gallery | "Rules that should always hold: every deadline has time set aside. No two obligations overlap." |
| 4 | The patch | a patch drags onto a snag; diff appears as a stitch plan; verification label; compare slider | "Each fix is a patch. We test it on a copy of your week before you see it." |
| 5 | The seal | merge stitches, then seam ripper undoes; settle countdown on the send | "Merge when you're ready. Undo when you're not. Sends wait 20 seconds." |
| 6 | The proof | dyed-cloth `apricot-deep` panel with woven bar chart from `/api/evals/latest` (injection tests, rollback tests) | "We attacked it with 12 poisoned emails. Zero unauthorised writes." (number must come from real eval results) |
| 7 | Begin | marquee of care labels; final CTA | "Your week, mended." CTA: "Open the Loom" |

Orchestrated moments (one per chapter, everything else static): hero threads react to the cursor; chapter 2 lint roller sweep; chapter 4 patch drop and stitch-plan unfurl; chapter 5 stitch then unpick; chapter 6 bars weave in.

### New sections
| section | purpose | interaction | honesty rule |
|---|---|---|---|
| Hero collage | premium first impression | three photos with slight parallax over the thread canvas; headline reveals line by line | the 8 snags and score 43 are labelled as a sample week |
| See a snag | show the idea in 10 seconds | type "I'll send the deck by Friday" and a thread, due date and missing slot appear | labelled "illustration, not your data"; runs client-side with fixed rules |
| Compare slider | show the result | drag a handle between a messy week and a mended week; keyboard arrows work | sample week |
| Rules gallery | list what is checked | 8 care-label cards that flip to an example and a fix | only rules that exist |
| Safety | the differentiator | open a suspicious email, press "read it safely", see the extractor output (no facts) and the denied action | describe the design, make no "unhackable" claim |
| Privacy | trust | diagram of what leaves your computer in each mode (hosted model, local model, heuristics only) | must match the real behaviour in `09_REAL_INTEGRATIONS.md` |
| Comparison | positioning | table: reminders vs assistants vs Lifelint | factual, no named competitors |
| Status strip | honesty | "Works today: sandbox. In progress: live Google sync" with checkmarks | update with every release |
| Product preview | proof | real Loom screenshots in a browser frame, scroll-linked zoom | screenshots only from the real app |
| FAQ and footer | completeness | accessible accordion; GitHub, docs, licence, photo credits | no placeholder links |

### Motion pack and guardrails
- Motion pack: line-by-line headline reveal; parallax on photos (about 12 px, never on text); scroll-velocity marquee; count-up stats (from fixtures, labelled sample); magnetic primary button; scroll-linked wash from `cotton` to `apricot-wash` across chapters; thread-pull hover on links; view transition from `/` to `/app`; the existing continuous thread and needle.
- Guardrails: animate only `transform` and `opacity`; at most two heavy animations on screen at once; every animation has a reduced-motion alternative (static or instant); first-load JavaScript at most 220 KB; LCP under 2.5 s; CLS under 0.05; test at 4x CPU throttle.

## The app

### The Loom (`/app`)
- Weekly grid: days are vertical warp threads, 08:00-20:00 rows. Events are `paper` segments with an `ink` outline, work blocks are `apricot-wash` with a dashed `apricot-deep` border, reminders are small button markers. Snags are crimson pins (`#B3123F`, knot shape plus text label) at the failure point with a thin crimson thread to the related object.
- Right rail "Snags": care-label list sorted by urgency. Each shows title, due time (mono), severity as thread thickness. Click -> Loom eases to the snag and highlights its evidence.
- Header: spool score, "Scan" button (and a visible "Sandbox" label when running in sandbox mode). Scan plays: lint roller travels across the week while SSE messages ("Reading 12 messages", "Found 1 suspicious message", "Checking 8 rules") appear as small care labels.
- Empty state: "Nothing is snagging. Scan to check your week."

### Patch review (`/app/patch/[id]`)
- Left: **stitch plan**, the ordered actions as stitches along a thread. Each action shows tool in plain words ("Add a 3-hour block Thu 14:00-17:00"), rationale, risk care label (draft, reversible, irreversible), and policy result (allowed / needs your OK / denied with reason).
- Right: before/after week preview with a toggle.
- Top: verification label: "Tested on a copy of your week: fixes 2, creates 0 new problems. Score 43 to 67."
- Actions: **Merge patch** (primary `apricot` button with `ink` text and `2px` `ink` border), **Edit**, **Reject**. If an action is irreversible, a separate confirmation label appears with the 20-second settle countdown.
- **The merge moment (the memorable animation, 2.4s):** needle path runs along the stitch plan; each action's thread turns `ink` with a small healed green (`#237857`) knot; crimson snag pins dissolve; spool winds to the new score; toast: "Merged. You can undo this." Respect reduced motion (instant state change with a clear confirmation).
- **Undo:** "Undo with seam ripper" button; the ripper runs back along the stitches and the snags return. Disabled for sent mail with a care label explaining why.
- Denied actions use snag crimson (`#B3123F`) with a knot icon and plain reason: "Denied: audit@evil-mail.example is not one of your contacts."

### Audit (`/app/audit`)
Hangtags in reverse time order, a chain-status label ("Chain verified" in healed green, or "Chain broken at entry 14" in snag crimson), filters by actor. Suspicious-message entries are highlighted.

## Components (apps/web/src/components)
ThreadCanvas, SpoolMeter, CareLabel, Patch, Hangtag, SnagPin, LintRoller, SeamRipperButton, StitchPlan, WeekLoom, JourneyTrack, ChapterShell, ProofChart, Marquee, Toast, Photo. Props typed from `contracts/types.ts`. Data via a single `api.ts` client that switches to fixtures when `NEXT_PUBLIC_USE_FIXTURES=1`.

## ThreadCanvas spec (hero and loom background)
- 2D canvas, DPR capped at 2. 14 horizontal threads, each a verlet chain of 40 points with distance constraints (3 iterations per frame). Pointer repels within 120px with smooth falloff. Gravity zero; a slow sine drift keeps threads alive.
- Draw each thread with quadratic curve smoothing, 1.5px, ink at 0.85 alpha. Two threads (hero) have a snag: a crimson knot (`#B3123F`) at a fixed point with three short frayed strands.
- Pause when off-screen (IntersectionObserver) and when the tab is hidden. Reduced motion: render one static frame.
- Budget: < 2ms per frame on a mid-range laptop.

## Accessibility, responsiveness, and fixes to apply regardless
- WCAG AA contrast for text on `cotton`/`paper` and `paper` on `apricot-deep`; never place `apricot-deep` small text on `apricot-wash` (use `ink`) or `paper` on `apricot`; crimson/green are never the only signal (knot shape and text labels accompany them).
- Every drag interaction has a button alternative (e.g. "Attach patch"). Visible focus (`2px` `ink` + `2px` `apricot-deep`, offset `2px`). `aria-live="polite"` for toasts and scan messages. `prefers-reduced-motion` disables pins, sweeps and canvas animation.
- Landing is fully usable at 390px (no horizontal pin). The app is desktop-first (>=1024px) and degrades to stacked panels on tablet.
- Fixes to apply regardless:
  1. Raise the clearance above the sewing-button navigation from 14 px to at least 24 px at 1024 x 768.
  2. Re-run the keyboard order test after every layout change.
  3. Test reduced motion, CPU throttle and touch with Playwright (`emulateMedia`, CDP throttling, `hasTouch`); the agent's browser tool cannot do them.
  4. Check every chapter at 390 px, not only the header and chapter 4.
  5. Remove the word "demo" from every user-facing string.
  6. All-caps text only inside care-label components.
  7. Sample figures always carry a visible "sample" label.

## Performance and QA
- LCP under 2.5 s on localhost; CLS under 0.05; first-load JavaScript at most 220 KB (test at 4x CPU throttle); no layout shift from fonts (`next/font`).
- Image budget: AVIF and WebP, widths <= 1600 (desktop) and <= 800 (mobile), <= 120 KB per file, <= 600 KB above the fold, <= 2 MB whole page.
- Screenshot review at 1440, 1024 and 390 for each chapter and screen. Compare to this doc. Remove anything decorative that does not carry meaning ("take one accessory off before leaving the house").

## Microcopy bank
Buttons: Open the Loom, Scan my week, Merge patch, Undo, Reject, Edit patch.
Toasts: "Merged. You can undo this." / "Undone. Your week is back as it was."
Errors: "Couldn't reach your calendar. Nothing was changed. Try again." (say what happened and what to do).
Policy denial: "Denied: <reason in plain words>."
