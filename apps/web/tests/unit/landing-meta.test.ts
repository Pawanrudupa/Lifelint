import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ComparisonTableSection } from "@/components/journey/ComparisonTableSection";
import { FaqAccordionSection } from "@/components/journey/FaqAccordionSection";
import { LandingFooter } from "@/components/journey/LandingFooter";
import { PrivacySection } from "@/components/journey/PrivacySection";
import {
  COMPARISON_ROWS,
  FAQ_ITEMS,
  LANDING_CAPABILITIES,
  LANDING_RESOURCE_LINKS,
  LANDING_STATUS_STRIP,
  PRIVACY_MODES,
  capabilityStatusTag,
  deriveSectionCapabilityStatus,
} from "@/lib/landing-meta";

const BANNED_JARGON = /\b(demo|patch|patches|patched|patching|SagaExecutor|MCP|extractor|HTTP_)\b/i;
const BANNED_ABSOLUTES = /\b(never|always|unhackable|guaranteed)\b|100%|end-to-end\s+encrypted/i;

describe("landing metadata and footer", () => {
  it("exposes the single honest status strip string and required resource links", () => {
    expect(LANDING_STATUS_STRIP).toBe(
      "Works today: sandbox with a sample week. In progress: live Google sync."
    );
    const hrefs = LANDING_RESOURCE_LINKS.map((link) => link.href);
    expect(hrefs).toContain("/app");
    expect(hrefs).toContain("/app/audit");
    expect(hrefs).toContain("https://github.com/Pawanrudupa/Lifelint");
    expect(hrefs).toContain("https://github.com/Pawanrudupa/Lifelint/tree/main/docs");
    expect(hrefs).toContain("https://github.com/Pawanrudupa/Lifelint/blob/main/LICENSE");
    expect(hrefs).toContain("https://github.com/Pawanrudupa/Lifelint/blob/main/CREDITS.md");
  });

  it("renders honest status, accessible footer links, and no banned visible terms", () => {
    const html = renderToStaticMarkup(React.createElement(LandingFooter));
    expect(html).toContain("<footer");
    expect(html).toContain("<nav");
    expect(html).toContain(LANDING_STATUS_STRIP);
    expect(html).not.toMatch(BANNED_JARGON);
    expect(html).not.toMatch(BANNED_ABSOLUTES);
  });

  it("requires every planned capability in registry, comparison table, privacy diagram, and FAQ to carry a visible Planned tag", () => {
    expect(capabilityStatusTag("works")).toBe("Works today");
    expect(capabilityStatusTag("planned")).toBe("Planned");

    // A section whose items are all planned must never derive a "works" section tag
    const allPlannedResult = deriveSectionCapabilityStatus([
      "hosted_model_mode",
      "local_model_mode",
      "heuristics_only_mode",
    ]);
    expect(allPlannedResult.status).toBe("planned");
    expect(allPlannedResult.label).toBe("Planned");

    const mixedResult = deriveSectionCapabilityStatus(["sandbox_sample_week", "live_google_sync"]);
    expect(mixedResult.status).toBe("works");
    expect(mixedResult.label).toBe("Today: sample week");

    for (const cap of Object.values(LANDING_CAPABILITIES)) {
      if (cap.status === "planned") {
        expect(
          cap.summary,
          `Planned capability ${cap.id} must include an explicit "Planned" marker in its summary`
        ).toContain("Planned");
      }
      expect(cap.summary).not.toMatch(BANNED_JARGON);
      expect(cap.summary).not.toMatch(BANNED_ABSOLUTES);
    }

    for (const mode of PRIVACY_MODES) {
      const cap = LANDING_CAPABILITIES[mode.capabilityId];
      if (cap.status === "planned") {
        expect(mode.detail).toContain("Planned");
      }
    }

    for (const row of COMPARISON_ROWS) {
      if (row.capabilityId && LANDING_CAPABILITIES[row.capabilityId].status === "planned") {
        expect(
          row.lifelint,
          `Comparison row ${row.id} backed by planned capability must show Planned`
        ).toContain("Planned");
      }
    }

    for (const item of FAQ_ITEMS) {
      const hasPlanned = item.capabilityIds.some(
        (id) => LANDING_CAPABILITIES[id].status === "planned"
      );
      if (hasPlanned) {
        expect(
          item.answer,
          `FAQ item ${item.id} covering planned capabilities must say Planned in plain text`
        ).toContain("Planned");
      }
    }
  });

  it("renders PrivacySection, ComparisonTableSection, and FaqAccordionSection accurately without banned terms, absolutes, crimson/green colors, or wrong header tags", () => {
    const privacyHtml = renderToStaticMarkup(React.createElement(PrivacySection));
    const tableHtml = renderToStaticMarkup(React.createElement(ComparisonTableSection));
    const faqHtml = renderToStaticMarkup(React.createElement(FaqAccordionSection));

    for (const [label, html] of [
      ["PrivacySection", privacyHtml],
      ["ComparisonTableSection", tableHtml],
      ["FaqAccordionSection", faqHtml],
    ] as const) {
      expect(html, `${label} contains banned jargon`).not.toMatch(BANNED_JARGON);
      expect(html, `${label} contains banned absolute phrasing`).not.toMatch(BANNED_ABSOLUTES);
    }

    // Privacy section header tag reflects Planned (never "Works today"), has no crimson/green, and avoids duplicate stored text
    expect(privacyHtml).toContain("Today Lifelint runs on a sample week.");
    expect(privacyHtml).not.toContain("Works today");
    expect(privacyHtml).not.toMatch(/snag|healed|#b3123f|#237857|#e6f4ee/i);
    expect(privacyHtml).toContain("Today, sample week data lives in your local store");
    expect(privacyHtml.match(/Planned/g)?.length ?? 0).toBeGreaterThanOrEqual(6);

    expect(tableHtml).toContain("20 seconds by default");
    expect(tableHtml).toContain("Not yet (Planned)");

    // FAQ question 1 & 2 rules
    expect(faqHtml).toContain("Is my data safe?");
    expect(faqHtml).not.toContain("Is my data safe today?");
    expect(faqHtml).toContain("simulated in the sandbox and no real message is sent");
    expect(faqHtml).toContain("With live mail (Planned)");
    expect(faqHtml).toContain("20 seconds by default");
    expect(faqHtml.match(/aria-expanded=/g)?.length ?? 0).toBe(8);
  });
});
