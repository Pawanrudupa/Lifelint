# 04a. Design update: apricot palette v2, photography, new landing sections, motion

Task A1 merges this into `04_DESIGN_SYSTEM.md` (replace the colour, imagery and landing sections; keep the metaphor, shapes and accessibility rules).

## Decisions
1. Blue and indigo are removed everywhere. **Orange (apricot) is the brand colour.**
2. Real photographs are now allowed, from a curated set with credits. (The earlier "illustration only" rule is replaced.)
3. The landing page gets more components and motion, within the performance and honesty rules below.

## Tokens v2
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
}
```
Removed: `--indigo`, `--indigo-wash`, `--turmeric`.

## Contrast audit (measured against cotton #F5F4EE and paper #FDFCF7; re-run if either changes)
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
| crimson #B3123F on cotton / wash | 6.2 / 5.7 | problems |
| healed on cotton | 4.9 | resolved |
**Colour collision found:** the earlier snag red `#C6281E` was only about 19 units (CIE76) from apricot-deep, so problems read as the brand colour. Crimson `#B3123F` is about 37 units away. Also always pair problems with the knot shape and a text label.

## Usage rules
- Primary button: apricot fill, ink text, 2px ink border, hard print shadow that collapses on press.
- Links: apricot-deep text with a stitched underline.
- Focus ring: 2px ink plus 2px apricot-deep, offset 2px.
- Loom: events are paper with an ink outline; work blocks are apricot-wash with a dashed apricot-deep border; reminders are button markers; healed threads are ink with a healed knot.
- Journey thread: apricot-deep, needle in ink.
- Dyed-cloth panel (proof chapter): apricot-deep ground with weave pattern and paper text. Never place crimson problems on it.
- No pure black, no pure white, no gradients except the scroll-linked wash between cotton and apricot-wash.

## Photography
**Allowed:** real photographs of textiles, thread, sewing tools and hands at work (no faces), warm daylight, macro detail.
**Not allowed:** faces, brand logos, screens showing other products, anything that implies customers, testimonials or user counts.
**Sources:** your own phone photos are best (natural light on a wooden table or cotton). Free libraries (Unsplash, Pexels, Pixabay) are fine; read each photo's licence page and record photographer and URL in `CREDITS.md`.
**Shot list (10):** 1 linen weave macro; 2 spools of thread on a wooden table; 3 needle being threaded (hands only); 4 seam ripper and scissors on a cutting mat; 5 buttons in a tin; 6 tangled thread knot macro; 7 a sewn patch on denim; 8 tailor's chalk and ruler; 9 pinking-shear zigzag edge; 10 folded stack of cotton fabric.
**Search keywords:** "linen texture macro", "thread spools wooden table", "threading needle hands", "seam ripper", "vintage buttons tin", "tangled thread", "denim patch stitching", "tailor chalk ruler", "pinking shears", "folded fabric stack".
**Treatment:** one consistent warm grade (slight warmth, lowered saturation, multiply an apricot-wash overlay at about 10 percent); crops 4:5, 1:1 or 16:9 only; stitched or deckled mask; captions as care labels. Never full-bleed behind text; text sits on paper labels.
**Technical:** `next/image`; AVIF and WebP; widths at most 1600 (desktop) and 800 (mobile); each file at most 120 KB after optimisation; blur placeholders; only the hero image has `priority`; meaningful alt text or empty alt for decoration; total images above the fold at most 600 KB, whole page at most 2 MB.

## Landing page: final section order
Header, hero (collage), see a snag, chapter 1 tangle, chapter 2 roller, chapter 3 pattern (rules gallery), chapter 4 patch (with compare slider), chapter 5 seal, safety, privacy, product preview (real screenshots, after the Loom exists), chapter 6 proof, comparison and status, FAQ, chapter 7 begin and footer.

## New sections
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

## Motion pack
Line-by-line headline reveal; parallax on photos (about 12 px, never on text); scroll-velocity marquee; count-up stats (from fixtures, labelled sample); magnetic primary button; scroll-linked wash from cotton to apricot-wash across chapters; thread-pull hover on links; view transition from `/` to `/app`; the existing continuous thread and needle.
Guardrails: animate only `transform` and `opacity`; at most two heavy animations on screen at once; every animation has a reduced-motion alternative (static or instant); first-load JavaScript at most 220 KB (currently 170 KB); LCP under 2.5 s; CLS under 0.05; test at 4x CPU throttle.

## Fixes to apply regardless
1. Raise the clearance above the sewing-button navigation from 14 px to at least 24 px at 1024 x 768.
2. Re-run the keyboard order test after every layout change.
3. Test reduced motion, CPU throttle and touch with Playwright (`emulateMedia`, CDP throttling, `hasTouch`); the agent's browser tool cannot do them.
4. Check every chapter at 390 px, not only the header and chapter 4.
5. Remove the word "demo" from every user-facing string.
6. All-caps text only inside care-label components.
7. Sample figures always carry a visible "sample" label.
