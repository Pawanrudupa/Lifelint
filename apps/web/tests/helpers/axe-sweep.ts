import path from "node:path";
import { expect, type Page } from "@playwright/test";

const axeScriptPath = path.join(__dirname, "..", "..", "node_modules", "axe-core", "axe.min.js");

export interface AxeViolationNodeSummary {
  html: string;
  target: string[];
}

export interface AxeViolationSummary {
  label: string;
  id: string;
  impact: string;
  description: string;
  nodes: AxeViolationNodeSummary[];
}

export interface AxeSweepOptions {
  /**
   * When a selector is genuinely an offscreen scroll-reveal animation (`opacity: 0.08`
   * until scrolled into view), list `{ selector, reason }` here. Other WCAG rules still
   * run on the selector via a non-contrast pass, and only `color-contrast` ignores it
   * while offscreen. Never disable rules globally.
   */
  excludeContrastSelectors?: Array<{ selector: string; reason: string }>;
}

interface RawAxeViolation {
  id: string;
  impact?: string;
  description: string;
  nodes: Array<{ html: string; target?: string[] }>;
}

const AXE_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "best-practice"];

export async function runRawAxeAudit(
  page: Page,
  excludeSelectors: string[] = [],
  includeSelector?: string
): Promise<RawAxeViolation[]> {
  await page.addScriptTag({ path: axeScriptPath });
  return page.evaluate(
    async ({ selectors, include, tags }) => {
      const win = window as unknown as {
        axe: {
          run: (
            context: unknown,
            opts: { runOnly: { type: string; values: string[] } }
          ) => Promise<{ violations: RawAxeViolation[] }>;
        };
      };
      const context: { include: string[][]; exclude?: string[][] } = {
        include: include ? [[include]] : [["html"]],
      };
      if (selectors.length > 0) {
        context.exclude = selectors.map((s) => [s]);
      }
      const res = await win.axe.run(context, {
        runOnly: { type: "tag", values: tags },
      });
      return res.violations;
    },
    { selectors: excludeSelectors, include: includeSelector, tags: AXE_TAGS }
  );
}

/**
 * Runs an axe-core WCAG 2.0/2.1 A+AA sweep on the current document. Fails on any
 * serious or critical violation (reporting both `label` and failing rule IDs),
 * and optionally appends minor/moderate findings to `nonBlockingRecorder`.
 */
export async function expectNoSeriousAxeViolations(
  page: Page,
  label: string,
  nonBlockingRecorder?: AxeViolationSummary[],
  options: AxeSweepOptions = {}
): Promise<AxeViolationSummary[]> {
  const excludedSelectors = (options.excludeContrastSelectors ?? []).map((item) => item.selector);
  const violations = await runRawAxeAudit(page, excludedSelectors);

  // When selectors are excluded from full-page offscreen contrast, still audit every
  // non-contrast rule across those elements directly so structural WCAG checks run on them.
  if (excludedSelectors.length > 0) {
    for (const entry of options.excludeContrastSelectors ?? []) {
      const scopedViolations = await runRawAxeAudit(page, [], entry.selector);
      for (const v of scopedViolations) {
        if (v.id === "color-contrast") continue;
        violations.push(v);
      }
    }
  }

  const nonBlocking: AxeViolationSummary[] = violations
    .filter((v) => v.impact === "minor" || v.impact === "moderate")
    .map((v) => ({
      label,
      id: v.id,
      impact: v.impact ?? "unknown",
      description: v.description,
      nodes: v.nodes.map((n) => ({
        html: n.html,
        target: Array.isArray(n.target) ? n.target.map(String) : [],
      })),
    }));

  if (nonBlockingRecorder && nonBlocking.length > 0) {
    nonBlockingRecorder.push(...nonBlocking);
  }

  const serious = violations.filter((v) => v.impact === "serious" || v.impact === "critical");
  const ruleIds = serious.map((v) => v.id);

  expect(
    serious,
    `Axe violation(s) at "${label}" [${ruleIds.join(", ")}]:\n${JSON.stringify(
      serious.map((v) => ({
        id: v.id,
        impact: v.impact,
        description: v.description,
        targets: v.nodes.map((n) => n.target ?? n.html),
      })),
      null,
      2
    )}`
  ).toEqual([]);

  return nonBlocking;
}
