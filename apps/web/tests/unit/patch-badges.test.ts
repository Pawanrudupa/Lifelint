import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { PolicyResult, Risk } from "@contracts/types";
import {
  PATCH_ICON_COMPONENTS,
  PatchBadgeIcon,
  PolicyBadge,
  RiskBadge,
  resolvePatchBadgeLabel,
  type PatchIconKey,
} from "@/components/app/PatchBadges";
import { describePolicy, describeRisk } from "@/lib/patch-text";

describe("PatchBadges SVG icon mapping and text fallbacks", () => {
  it("maps every risk icon returned by describeRisk to an existing SVG component and renders non-empty text", () => {
    const risks: readonly Risk[] = ["read", "draft", "reversible", "irreversible"];

    for (const risk of risks) {
      const info = describeRisk(risk);
      expect(PATCH_ICON_COMPONENTS[info.icon]).toBeTypeOf("function");

      const html = renderToStaticMarkup(React.createElement(RiskBadge, { risk }));
      expect(html).toContain("<svg");
      const plainText = html.replace(/<[^>]+>/g, "").trim();
      expect(plainText).toBe(info.label);
      expect(plainText.length).toBeGreaterThan(0);
    }
  });

  it("maps every policy icon returned by describePolicy to an existing SVG component and renders non-empty text", () => {
    const policies: readonly PolicyResult[] = [
      { decision: "allow", reason: "Safe to run." },
      {
        decision: "ask",
        reason: "Needs approval: immovable event.",
      },
      {
        decision: "deny",
        reason: "Blocked: unknown external recipient.",
      },
      { decision: "deny", reason: "   " },
    ];

    for (const policy of policies) {
      const info = describePolicy(policy);
      expect(PATCH_ICON_COMPONENTS[info.icon]).toBeTypeOf("function");

      const html = renderToStaticMarkup(React.createElement(PolicyBadge, { policy }));
      expect(html).toContain("<svg");
      const plainText = html.replace(/<[^>]+>/g, "").trim();
      expect(plainText).toBe(info.label);
      expect(plainText.length).toBeGreaterThan(0);
    }
  });

  it("falls back to non-empty text and a valid SVG icon when inputs or icons are unexpected", () => {
    expect(resolvePatchBadgeLabel("", "Change risk")).toBe("Change risk");
    expect(resolvePatchBadgeLabel("   ", "Policy check")).toBe("Policy check");
    expect(resolvePatchBadgeLabel(null, "Policy check")).toBe("Policy check");
    expect(resolvePatchBadgeLabel(undefined, "Change risk")).toBe("Change risk");

    const fallbackIconHtml = renderToStaticMarkup(
      React.createElement(PatchBadgeIcon, { icon: "missing-icon" as PatchIconKey })
    );
    expect(fallbackIconHtml).toContain("<svg");

    const unknownRiskHtml = renderToStaticMarkup(
      React.createElement(RiskBadge, { risk: "unknown" as Risk })
    );
    expect(unknownRiskHtml).toContain("<svg");
    expect(unknownRiskHtml.replace(/<[^>]+>/g, "").trim().length).toBeGreaterThan(0);

    const unknownPolicyHtml = renderToStaticMarkup(
      React.createElement(PolicyBadge, {
        policy: {
          decision: "unexpected" as PolicyResult["decision"],
          reason: "",
        },
      })
    );
    expect(unknownPolicyHtml).toContain("<svg");
    expect(unknownPolicyHtml.replace(/<[^>]+>/g, "").trim().length).toBeGreaterThan(0);
  });
});
