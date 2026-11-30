# 11. Landing review fixes (task B1b)

Source: review of a 66-second screen recording of the landing page at 1918 x 876 (13 sampled frames). Static composition and copy were reviewed; animation smoothness and performance were not and must be checked with Playwright (see L14).

The page is already close to the target: warm cotton ground, serif headline, thread canvas card, polaroid photographs, flip cards, apricot panel, pill navigation, spool progress. The fixes below are about honesty, colour consistency and clarity.

## Must fix (honesty and brief)
**L1. Sample values presented as facts.**
The ledger band ("43 to 100", "8 / 8 snags resolved cleanly", "0 unapproved writes"), the flip-card values ("Plan latency 14 ms median", "Audit chain SHA-256 verified", "Score 43 to 67") and the proof bar ("0 sent out of 12") come from fixtures, not from measured runs.
Fix: every block that shows fixture numbers carries a visible "Sample week" or "Sample figures" label; remove "14 ms median" and any other performance or security number until `evals/results` produces it. Replace "SHA-256 verified" with wording that describes the design ("hash-chained audit log").
Acceptance: a grep of landing copy finds no number that is not either labelled sample or read from `evals/results`.

**L2. The dark espresso ledger band.**
It is the darkest block on a page briefed as light, and a dark stat band is a common template look.
Fix: render it on `paper` with an ink outline and apricot-deep numerals, or as the apricot "dyed-cloth" panel with paper text (5.0:1). Keep the Before scan and After patches toggle.
Acceptance: no near-black fill larger than a button anywhere on the page (the thin top ticker may stay or become apricot-wash).

**L3. The mint-green "safety boundary" panel.**
Green is reserved for "resolved" in the design rules, so a green panel for a safety explanation sends the wrong signal.
Fix: use `apricot-wash` or `paper` with an ink outline. Use green only for resolved or healed states (for example, a "Blocked" result).
Acceptance: green appears only on resolved or healed elements.

## Should fix (clarity and consistency)
**L4. Chapter 2 counts do not match its cards.**
The counter reads "1 of 8 snags spotted" but the swatch shows 6 rule cards (no overlap, promise has slot, travel buffer, date disagreement, deadline runway, renewal reminder); "unanswered request" is missing and "promise has slot" stands for two snags.
Fix: show 8 cards (one per snag, grouped by rule type) or change the counter to the number of rule types. The counter and cards must always agree.

**L5. Navigation state and mapping.**
"Proof" stays active while the gallery and the safety section are on screen. The black "Open the Loom" pill differs from the apricot primary buttons.
Fix: map every section to a tab (add "Safety" or fold the gallery into "Pattern"), make the active state follow the section in view, and use one primary button style (apricot fill, ink text, ink border, hard shadow).

**L6. Hero height.**
The headline wraps to five lines at 1918 px; the CTAs sit at the bottom edge of an 876 px viewport and "Week health" falls below the fold.
Fix: cap the headline at about 96 px (clamp), widen the text column so it wraps to four lines, and make sure both CTAs are visible on 1366 x 768.

**L7. Text size and contrast in cards.**
Card labels and body text in the roller swatch, gallery and ledger are about 10 to 12 px, and disabled-state text is light grey on paper.
Fix: mono labels at least 12 px, body text at least 15 px, any informational text at least 4.5:1 against its background (use ink at 70 percent instead of light grey). Check with axe.

**L8. Whitespace.**
Some gaps between sections are about 150 px of empty cotton (for example between the flip cards and the safety panel).
Fix: use one vertical rhythm scale (for example 48, 72, 96) between sections.

## Cleanups
**L9. Placeholder copy.** The /app preview says "The Loom is ready for Milestone 5". Replace with a real empty state in B3, or hide the link until B3 ships.
**L10. Photo credits.** Add `CREDITS.md` with photographer, source URL and licence for each photograph, and a credits link in the footer. Confirm each file is optimised (at most 120 KB, AVIF and WebP).
**L11. Missing basics.** Add a GitHub link and a docs link in the navigation or footer, and the status strip ("Works today: sandbox. In progress: live Google sync").
**L12. Fixture data in the sample week.** The ticker and hero use "8 commitment snags, score 43"; confirm it matches the current fixtures and label it "Sample week".
**L13. Decorative doodles.** The faint scissors, buttons and spools in the background must stay below 8 percent opacity, must not intercept pointer events, and must be hidden from screen readers.
**L14. Tests that the agent browser cannot do.** Add Playwright checks for reduced motion (`emulateMedia`), CPU throttling at 4x (CDP), touch at 390 px, keyboard order, and axe, and run Lighthouse. These belong in D1 and should be run once now as a baseline. B1b must update the hardcoded assertions in `tests/journey.spec.ts` (for example the 14 ms line) in the same commit that removes the copy, so `web-ci` stays green.
**L15. Stale event comment.** Remove the code comment referencing the old event header bar in `apps/web/src/components/journey/TopAtelierBar.tsx:31`.

## Acceptance for B1b
- L1 to L8 applied and visible in a new screenshot set at 1440, 1024 and 390 px.
- `scripts/check` passes.
- Commit message: `fix(journey): label sample figures, remove dark and mint panels, align nav, roller counts, hero size and text sizes`.
- If it is too large for one prompt, split into B1b-1 (L1 to L3) and B1b-2 (L4 to L8).
