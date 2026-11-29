# 04. Design system: "The Loom"

## Brief
- Subject: a tool that finds broken commitments across mail and calendar and fixes them as reviewable patches.
- Audience: ordinary busy people (students, freelancers, parents), and hackathon judges seeing it for 3 minutes.
- Primary job: make "your promises are threads; here are the ones about to snag" felt in seconds, then let the user review and merge a fix with confidence.
- Client direction (pinned, follow exactly): a premium, scroll-driven **journey** site in the spirit of the wHACKiest 2026 site (one strong metaphor carrying the whole page, illustrated tactile objects, playful craft). **Light and warm. Not dark. Not "AI slop".** We borrow the principles, not its visuals: that site is retro-computing circuitry; Lifelint is textile.

## Metaphor (use everywhere, consistently)
Life is a fabric. Commitments are threads. A violation is a **snag**. A fix is a **patch** (also the developer word for a diff). Merge is **stitching**. Revert is the **seam ripper**. Scanning is the **lint roller**. The health score is a **spool**.

## Design plan
### Color (named tokens)
| token | hex | role |
|---|---|---|
| cotton | `#F5F4EE` | page ground (shirting-cotton, natural unbleached tone) |
| paper | `#FDFCF7` | objects: labels, patches, panels |
| ink | `#1F1815` | text, linework (deep warm espresso-ink, never pure black) |
| apricot | `#F7A96C` | primary: light-orange dyed cloth, main actions, spool wind |
| apricot-wash | `#FCE8D5` | quiet peach-linen fills & riso misregistration washes |
| apricot-deep | `#B84B17` | warm persimmon strokes, links, fine threads, active stitch (5.4:1 on paper) |
| turmeric | `#F0B323` | highlight, patches, focus halo |
| snag | `#C6281E` | reserved ONLY for problems (snags, denials) |
| healed | `#237857` | resolved state only (4.8:1+ on sage/paper) |
| sage-wash | `#EAF3EE` | calm sage-linen safety contrast panel |
| thread | `#CCC5BA` | idle threads, rules, disabled |
Rules: acid green, harsh neon orange, and purple are banned. Red means problem, green means resolved; never decorative. Contrast ledger strips in espresso ink (`#1F1815` + `--apricot` accents) and sage-wash safety comparison bands connect directly to the light cotton atelier ground without replacing it as the page default.

### Type
- Display: **Young Serif** (chunky, friendly old-style). Headlines 56-132px, tracking -0.02em, line-height 1.02. Never accent a single word in a headline.
- Body: **Schibsted Grotesk** 17-18px / 1.6, measure <= 68ch.
- Data/labels: **Spline Sans Mono** 12-13px, sentence case. ALL CAPS is allowed only inside the care-label component, because garment labels are caps in the real world.
- Scale: 12 / 14 / 17 / 22 / 32 / 48 / 72 / 112-132. Use `clamp()` for the top three.

### Shapes (each object has its own silhouette; no identical rounded cards)
- **Care label** (info, warnings, risk): paper rectangle, 2px radius, folded top-left corner, dashed stitch along the edge, tiny sans caps text. Example: "WASH COLD. REVIEW BEFORE MERGING."
- **Patch** (change sets): irregular rounded square (14px, slightly uneven), rotated +/-1.2 degrees, turmeric or apricot-wash fill, visible running-stitch border.
- **Hangtag** (audit entries): paper tag with a punched hole and string.
- **Spool** (score): horizontal spool with thread wound proportional to score.
- **Snag pin**: a knot with three frayed strands, snag red, small pulse once on appearing (not looping).
- **Thread**: 1.5px line, ink or thread grey; healed threads turn warm persimmon/apricot with a green knot.
- Shadows: none by default. Raised objects use a hard print offset (`3px 3px 0 rgba(31,24,21,.14)`), never soft grey blur shadows.
- Texture: deterministic pre-rendered cotton grain at 4-5% over cotton; woven CSS pattern (`repeating-linear-gradient`, 2px) on apricot panels.
- Visual craft style: ink linework plus flat color fill offset by (2px, 2px) like a riso print misregistration (`NeedleSvg`, `SpoolSvg`, `LintRollerSvg`, `SeamRipperSvg`, `ThimbleSvg`, `ButtonSvg`), paired cleanly with local studio craft flat-lay photography mounted in `2px`-ink paper cutouts.

### Layout concept
Editorial, left-aligned text, generous whitespace, objects breaking the grid. The landing page is one continuous journey; the app is a calm workbench.
```
LANDING (desktop)
+--------------------------------------------------------------+
| Lifelint                                   [Open the Loom]    |
|                                                              |
|  Your promises are threads.        ~~~~ live thread canvas ~~~|
|  Lifelint finds the ones            ~~~~ (14 threads, cursor |
|  about to snag.                     ~~~~  pushes them; 2 red)|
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
|  ... threads cross; snag pins in red    |  click -> camera   |
|                                          |  eases to the snag |
+-----------------------------------------+--------------------+
```
### Principles
1. **One memorable thing:** the live thread canvas hero and the stitch-merge moment. Everything else stays quiet and disciplined.
2. **Real content over decoration:** every label states something true about the data.
3. **Motion answers actions** (scan, merge, undo) and one orchestrated moment per landing chapter. No fade-up on every section, no hover wiggle on every card.
4. **Plain language:** sentence case, active verbs, no arrows on buttons, no middle-dot meta strings.

### Review against defaults (done before building; keep it true)
Avoided: cold navy/blue tech-startup defaults (we use warm unbleached cotton, luminous apricot `#F7A96C`, persimmon strokes `#B84B17`, espresso ink `#1F1815`, and turmeric highlights; red strictly for problems); dark mode with a single neon accent; identical rounded cards with soft grey shadows; mono data labels everywhere (mono is limited to times, ids, counts).

## Tokens (CSS variables; mirror in Tailwind theme)
```css
:root{
  --cotton:#F5F4EE; --paper:#FDFCF7; --ink:#1F1815;
  --apricot:#F7A96C; --apricot-wash:#FCE8D5; --apricot-deep:#B84B17;
  --turmeric:#F0B323; --snag:#C6281E; --healed:#237857; --thread:#CCC5BA;
  --print-shadow:3px 3px 0 rgba(31,24,21,.14);
  --ease-out:cubic-bezier(.2,.8,.2,1); --ease-inout:cubic-bezier(.65,0,.35,1);
  --d-fast:160ms; --d-base:320ms; --d-slow:640ms;
}
```
Color-scheme is **light only** (`<meta name="color-scheme" content="light">`). No dark mode toggle. Focus ring: 2px warm persimmon outline plus 2px turmeric outer ring, offset 2px.

## Landing journey (route `/`)
Smooth scroll with Lenis; GSAP ScrollTrigger. A slim vertical **spool** at the left edge shows progress. Chapters 02-05 are a **pinned horizontal track** on desktop (the fabric travels sideways as you scroll, a nod to the reference); on mobile they stack vertically with no pin.

| # | chapter | scene | exact copy |
|---|---|---|---|
| 0 | Hero | live thread canvas; two threads are red-snagged | H1: "Your promises are threads. Lifelint finds the ones about to snag." Sub: "It reads your mail and calendar, checks that your commitments add up, and fixes what doesn't as patches you can review and undo." CTA: "Open the Loom" |
| 1 | The tangle | threads drift into a messy knot of real examples (email lines, calendar blocks) | "You said Friday. Your calendar said nothing." |
| 2 | The inspection | a lint roller sweeps across; snags light up with labelled examples (the 6 invariant types) | "Lint roller on. Eight things are about to come loose." |
| 3 | The pattern | invariants shown as pattern pieces (cut-out paper patterns) | "Rules that should always hold: every deadline has time set aside. No two obligations overlap." |
| 4 | The patch | a patch drags onto a snag; diff appears as a stitch plan; verification label | "Each fix is a patch. We test it on a copy of your week before you see it." |
| 5 | The seal | merge stitches, then seam ripper undoes; settle countdown on the send | "Merge when you're ready. Undo when you're not. Sends wait 20 seconds." |
| 6 | The proof | woven bar chart from `/api/evals/latest` (injection tests, rollback tests) | "We attacked it with 12 poisoned emails. Zero unauthorised writes." (number must come from real eval results) |
| 7 | Begin | marquee of care labels; final CTA | "Your week, mended." CTA: "Open the Loom" |

Orchestrated moments (one per chapter, everything else static): hero threads react to the cursor; chapter 2 lint roller sweep; chapter 4 patch drop and stitch-plan unfurl; chapter 5 stitch then unpick; chapter 6 bars weave in.

## The app

### The Loom (`/app`)
- Weekly grid: days are vertical warp threads, 08:00-20:00 rows. Events are thread segments (indigo), work blocks are turmeric-wash, reminders are small buttons. Snags are red pins at the failure point with a thin red thread to the related object.
- Right rail "Snags": care-label list sorted by urgency. Each shows title, due time (mono), severity as thread thickness. Click -> Loom eases to the snag and highlights its evidence.
- Header: spool score, "Scan" button. Scan plays: lint roller travels across the week while SSE messages ("Reading 12 messages", "Found 1 suspicious message", "Checking 8 rules") appear as small care labels.
- Empty state: "Nothing is snagging. Scan to check your week."

### Patch review (`/app/patch/[id]`)
- Left: **stitch plan**, the ordered actions as stitches along a thread. Each action shows tool in plain words ("Add a 3-hour block Thu 14:00-17:00"), rationale, risk care label (draft, reversible, irreversible), and policy result (allowed / needs your OK / denied with reason).
- Right: before/after week preview with a toggle.
- Top: verification label: "Tested on a copy of your week: fixes 2, creates 0 new problems. Score 43 to 67."
- Actions: **Merge patch** (primary indigo), **Edit**, **Reject**. If an action is irreversible, a separate confirmation label appears with the 20-second settle countdown.
- **The merge moment (the memorable animation, 2.4s):** needle path runs along the stitch plan; each action's thread turns indigo with a small green knot; red snag pins dissolve; spool winds to the new score; toast: "Merged. You can undo this." Respect reduced motion (instant state change with a clear confirmation).
- **Undo:** "Undo with seam ripper" button; the ripper runs back along the stitches and the snags return. Disabled for sent mail with a care label explaining why.
- Denied actions use snag red, plain reason: "Denied: audit@evil-mail.example is not one of your contacts."

### Audit (`/app/audit`)
Hangtags in reverse time order, a chain-status label ("Chain verified" in healed green, or "Chain broken at entry 14" in snag red), filters by actor. Suspicious-message entries are highlighted.

## Components (apps/web/src/components)
ThreadCanvas, SpoolMeter, CareLabel, Patch, Hangtag, SnagPin, LintRoller, SeamRipperButton, StitchPlan, WeekLoom, JourneyTrack, ChapterShell, ProofChart, Marquee, Toast. Props typed from `contracts/types.ts`. Data via a single `api.ts` client that switches to fixtures when `NEXT_PUBLIC_USE_FIXTURES=1`.

## ThreadCanvas spec (hero and loom background)
- 2D canvas, DPR capped at 2. 14 horizontal threads, each a verlet chain of 40 points with distance constraints (3 iterations per frame). Pointer repels within 120px with smooth falloff. Gravity zero; a slow sine drift keeps threads alive.
- Draw each thread with quadratic curve smoothing, 1.5px, ink at 0.85 alpha. Two threads (hero) have a snag: a red knot at a fixed point with three short frayed strands.
- Pause when off-screen (IntersectionObserver) and when the tab is hidden. Reduced motion: render one static frame.
- Budget: < 2ms per frame on a mid-range laptop.

## Accessibility and responsiveness
- WCAG AA contrast for text on cotton/paper; red/green are never the only signal (icons and words accompany them).
- Every drag interaction has a button alternative (e.g. "Attach patch"). Visible keyboard focus. `aria-live="polite"` for toasts and scan messages. `prefers-reduced-motion` disables pins, sweeps and canvas animation.
- Landing is fully usable at 390px (no horizontal pin). The app is desktop-first (>=1024px) and degrades to stacked panels on tablet.

## Performance and QA
- LCP under 2.5s on localhost; JS for landing under 250KB gzipped excluding fonts; no layout shift from fonts (`next/font`).
- Screenshot review at 1440, 1024 and 390 for each chapter and screen. Compare to this doc. Remove anything decorative that does not carry meaning ("take one accessory off before leaving the house").

## Microcopy bank
Buttons: Open the Loom, Scan my week, Merge patch, Undo, Reject, Edit patch.
Toasts: "Merged. You can undo this." / "Undone. Your week is back as it was."
Errors: "Couldn't reach your calendar. Nothing was changed. Try again." (say what happened and what to do).
Policy denial: "Denied: <reason in plain words>."
