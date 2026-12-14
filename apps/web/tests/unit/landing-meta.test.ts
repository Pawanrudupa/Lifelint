import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { LandingFooter } from "@/components/journey/LandingFooter";
import { LANDING_RESOURCE_LINKS, LANDING_STATUS_STRIP } from "@/lib/landing-meta";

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
    expect(html).not.toMatch(/\b(demo|patch|patches|SagaExecutor|MCP|extractor|HTTP_)\b/i);
  });
});
