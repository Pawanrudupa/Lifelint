import { describe, expect, it } from "vitest";
import loomFixture from "@contracts/fixtures/loom.json";
import scanFixture from "@contracts/fixtures/scan.json";
import violationsFixture from "@contracts/fixtures/violations.json";
import type { CalEvent, LoomResponse, Violation } from "@contracts/types";
import { buildWeekLayout } from "@/lib/loom-layout";
import {
  EVIDENCE_QUOTE_MAX_LENGTH,
  PIN_PROXIMITY_MINUTES,
  anchorSnag,
  formatSnagEvidence,
  formatSnagLabels,
  layoutSnags,
  orderSnags,
} from "@/lib/snags";

const fixtureLoom = loomFixture as LoomResponse;
const fixtureViolations = violationsFixture as Violation[];
const scanViolations = (scanFixture as { violations: Violation[] }).violations;

function makeViolation(overrides: Partial<Violation>): Violation {
  return {
    id: "v_test",
    invariant: "PROMISE_HAS_SLOT",
    severity: "medium",
    title: "Test violation",
    explanation: "Test explanation",
    evidence: [],
    entityIds: [],
    dueAt: "2026-12-02T12:00:00+05:30",
    status: "open",
    ...overrides,
  };
}

describe("snags pure ordering and anchoring", () => {
  it("orders fixture violations by severity, dueAt ascending (null last), then id and numbers 1..8 consistently", () => {
    expect(scanViolations).toHaveLength(8);
    expect(fixtureViolations).toHaveLength(8);

    const shuffled = [
      fixtureViolations[7]!,
      fixtureViolations[3]!,
      fixtureViolations[0]!,
      fixtureViolations[5]!,
      fixtureViolations[2]!,
      fixtureViolations[6]!,
      fixtureViolations[1]!,
      fixtureViolations[4]!,
    ];

    const ordered = orderSnags(shuffled);
    expect(
      ordered.map((s) => ({ number: s.number, id: s.violation.id, active: s.isActive }))
    ).toEqual([
      { number: 1, id: "v_001", active: true },
      { number: 2, id: "v_002", active: true },
      { number: 3, id: "v_003", active: true },
      { number: 4, id: "v_004", active: true },
      { number: 5, id: "v_005", active: true },
      { number: 6, id: "v_006", active: true },
      { number: 7, id: "v_007", active: true },
      { number: 8, id: "v_008", active: true },
    ]);

    // Tie-breakers: same severity, valid dueAt before null dueAt, then id lexicographically
    const ties = [
      makeViolation({ id: "v_null", severity: "high", dueAt: null }),
      makeViolation({ id: "v_b", severity: "high", dueAt: "2026-12-02T10:00:00+05:30" }),
      makeViolation({ id: "v_a", severity: "high", dueAt: "2026-12-02T10:00:00+05:30" }),
    ];
    expect(orderSnags(ties).map((s) => ({ n: s.number, id: s.violation.id }))).toEqual([
      { n: 1, id: "v_a" },
      { n: 2, id: "v_b" },
      { n: 3, id: "v_null" },
    ]);
  });

  it("anchors overlap violation v_001 to e04 and e05, travel buffer to e02/e03, date mismatch to e07, and promise snags to dueAt", () => {
    const weekLayout = buildWeekLayout(fixtureLoom);
    const result = layoutSnags(fixtureViolations, weekLayout);

    // v_001 -> Wed 2026-12-02 at 15:00 on outer edge of e04, related events [e04, e05]
    const snag1 = result.snags.find((s) => s.violation.id === "v_001")!;
    expect(snag1.anchor).toMatchObject({
      status: "anchored",
      source: "event",
      dayKey: "2026-12-02",
      dayIndex: 2,
      minutesSinceMidnight: 15 * 60,
      primaryEventId: "e04",
      relatedEventIds: ["e04", "e05"],
    });
    if (snag1.anchor.status !== "anchored") throw new Error("expected anchored snag1");
    expect(snag1.anchor.eventTargets.map((t) => t.eventId)).toEqual(["e04", "e05"]);
    // e04 occupies 0..50%, so its outer edge sits right at 50% between e04 and e05
    expect(snag1.xPct).toBe(50);

    // v_002 -> dueAt Thu 2026-12-03 18:00
    const snag2 = result.snags.find((s) => s.violation.id === "v_002")!;
    expect(snag2.anchor).toMatchObject({
      status: "anchored",
      source: "dueAt",
      dayKey: "2026-12-03",
      dayIndex: 3,
      minutesSinceMidnight: 18 * 60,
      primaryEventId: null,
      relatedEventIds: [],
    });
    expect(snag2.topPct).toBeCloseTo(((18 - 8) / 12) * 100, 6);

    // v_003 -> dueAt Fri 2026-12-04 17:00
    const snag3 = result.snags.find((s) => s.violation.id === "v_003")!;
    expect(snag3.anchor).toMatchObject({
      status: "anchored",
      source: "dueAt",
      dayKey: "2026-12-04",
      dayIndex: 4,
      minutesSinceMidnight: 17 * 60,
    });

    // v_004 -> event e02 & e03 on Wed 10:00
    const snag4 = result.snags.find((s) => s.violation.id === "v_004")!;
    expect(snag4.anchor).toMatchObject({
      status: "anchored",
      source: "event",
      dayKey: "2026-12-02",
      primaryEventId: "e02",
      relatedEventIds: ["e02", "e03"],
    });

    // v_005 -> event e07 (Fri 11:00) takes precedence over dueAt (Thu 11:00)
    const snag5 = result.snags.find((s) => s.violation.id === "v_005")!;
    expect(snag5.anchor).toMatchObject({
      status: "anchored",
      source: "event",
      dayKey: "2026-12-04",
      minutesSinceMidnight: 11 * 60,
      primaryEventId: "e07",
      relatedEventIds: ["e07"],
    });
  });

  it("clamps inside-week out-of-hours snags to top/bottom edges with real times while keeping outside this week and no time unanchored", () => {
    const earlyCalEvent: CalEvent = {
      id: "ev_early",
      title: "Morning flight check-in",
      start: "2026-12-01T06:15:00+05:30",
      end: "2026-12-01T07:00:00+05:30",
      location: "Airport",
      movable: false,
      kind: "personal",
      linkedFactId: null,
    };
    const weekLayout = buildWeekLayout({
      ...fixtureLoom,
      events: [...fixtureLoom.events, earlyCalEvent],
    });

    const result = layoutSnags(fixtureViolations, weekLayout);
    expect(result.activeGridSnags).toHaveLength(5);
    expect(result.unanchoredActiveCount).toBe(3);
    expect(result.unanchoredReasonsCount).toEqual({
      "no time": 1,
      "outside this week": 2,
    });

    // v_006 (2026-12-07 23:59) & v_007 (2026-12-09 09:00) -> outside this week
    expect(result.snags.find((s) => s.violation.id === "v_006")?.anchor).toMatchObject({
      status: "unanchored",
      reason: "outside this week",
    });
    expect(result.snags.find((s) => s.violation.id === "v_007")?.anchor).toMatchObject({
      status: "unanchored",
      reason: "outside this week",
    });
    // v_008 (dueAt: null) -> no time
    expect(result.snags.find((s) => s.violation.id === "v_008")?.anchor).toMatchObject({
      status: "unanchored",
      reason: "no time",
    });

    // dueAt inside visible week after 20:00 (21:00 Asia/Kolkata) -> anchored & clamped to bottom edge (100%)
    const lateDue = makeViolation({
      id: "v_late",
      title: "Send nightly report",
      dueAt: "2026-12-02T15:30:00Z", // 21:00 Asia/Kolkata
      entityIds: ["f_missing"],
    });
    const lateAnchor = anchorSnag(lateDue, weekLayout);
    expect(lateAnchor).toMatchObject({
      status: "anchored",
      source: "dueAt",
      dayKey: "2026-12-02",
      minutesSinceMidnight: 21 * 60,
      topPct: 100,
      clampedEdge: "bottom",
    });

    // Event id in week snapshot wholly before 08:00 -> anchored & clamped to top edge (0%) with real time
    const earlyEventViolation = makeViolation({
      id: "v_early_ev",
      title: "Check-in reminder",
      entityIds: ["ev_early"],
      dueAt: null,
    });
    const earlyPlaced = layoutSnags([earlyEventViolation], weekLayout).snags[0]!;
    expect(earlyPlaced.anchor).toMatchObject({
      status: "anchored",
      source: "event",
      dayKey: "2026-12-01",
      minutesSinceMidnight: 6 * 60 + 15,
      topPct: 0,
      clampedEdge: "top",
      relatedEventIds: ["ev_early"],
    });
    const earlyLabels = formatSnagLabels(earlyPlaced, 1);
    expect(earlyLabels.pinAriaLabel).toContain("due 06:15");
    expect(earlyLabels.pinHoverLabel).toContain("due 06:15");

    // Viewing next week (2026-12-07..2026-12-13): v_006 (23:59) clamps to bottom edge with "due 23:59"
    // and v_007 (09:00) anchors in window on Wednesday; off-week calendar items show outside this week.
    const nextWeekLayout = buildWeekLayout({
      now: fixtureLoom.now,
      days: [
        "2026-12-07",
        "2026-12-08",
        "2026-12-09",
        "2026-12-10",
        "2026-12-11",
        "2026-12-12",
        "2026-12-13",
      ],
      events: [],
    });
    const nextWeekSnags = layoutSnags(fixtureViolations, nextWeekLayout);
    const snag6 = nextWeekSnags.snags.find((s) => s.violation.id === "v_006")!;
    const snag7 = nextWeekSnags.snags.find((s) => s.violation.id === "v_007")!;
    expect(snag6.isOnGrid).toBe(true);
    expect(snag6.anchor).toMatchObject({
      status: "anchored",
      source: "dueAt",
      dayKey: "2026-12-07",
      dayIndex: 0,
      minutesSinceMidnight: 23 * 60 + 59,
      topPct: 100,
      clampedEdge: "bottom",
    });
    const snag6Labels = formatSnagLabels(snag6, nextWeekSnags.snags.length);
    expect(snag6Labels.pinAriaLabel).toContain("due 23:59");
    expect(snag6Labels.pinHoverLabel).toContain("due 23:59");

    expect(snag7.isOnGrid).toBe(true);
    expect(snag7.anchor).toMatchObject({
      status: "anchored",
      source: "dueAt",
      dayKey: "2026-12-09",
      dayIndex: 2,
      minutesSinceMidnight: 9 * 60,
      clampedEdge: null,
    });

    // Two bottom-clamped pins on the same day cluster horizontally instead of overlapping
    const twinClamped = layoutSnags(
      [
        makeViolation({ id: "v_b1", dueAt: "2026-12-08T20:15:00+05:30" }),
        makeViolation({ id: "v_b2", dueAt: "2026-12-08T23:59:00+05:30" }),
      ],
      nextWeekLayout
    );
    expect(twinClamped.snags[0]!.xPct).not.toBeNull();
    expect(twinClamped.snags[1]!.xPct).not.toBeNull();
    expect(
      Math.abs(twinClamped.snags[0]!.xPct! - twinClamped.snags[1]!.xPct!)
    ).toBeGreaterThanOrEqual(20);
  });

  it("offsets close-in-time pins horizontally on the same day while keeping non-open violations inactive", () => {
    const weekLayout = buildWeekLayout(fixtureLoom);
    const sameDaySnags: Violation[] = [
      makeViolation({
        id: "v_c1",
        severity: "high",
        dueAt: "2026-12-03T14:00:00+05:30",
        status: "open",
      }),
      makeViolation({
        id: "v_c2",
        severity: "medium",
        dueAt: "2026-12-03T14:30:00+05:30", // 30m apart <= PIN_PROXIMITY_MINUTES (45)
        status: "open",
      }),
      makeViolation({
        id: "v_c3_patched",
        severity: "high",
        dueAt: "2026-12-03T14:10:00+05:30",
        status: "patched", // not open -> dimmed in rail, not plotted as active grid pin
      }),
    ];

    expect(PIN_PROXIMITY_MINUTES).toBe(45);
    const firstPass = layoutSnags(sameDaySnags, weekLayout);
    const secondPass = layoutSnags([...sameDaySnags].reverse(), weekLayout);

    // Deterministic numbers & coordinates across reversed input order
    expect(firstPass).toEqual(secondPass);
    expect(firstPass.activeGridSnags).toHaveLength(2);
    expect(firstPass.byDay["2026-12-03"]).toHaveLength(2);

    const inactive = firstPass.snags.find((s) => s.violation.id === "v_c3_patched")!;
    expect(inactive.isActive).toBe(false);
    expect(inactive.isOnGrid).toBe(false);
    expect(inactive.xPct).toBeNull();
    expect(inactive.topPct).toBeNull();

    const p1 = firstPass.snags.find((s) => s.violation.id === "v_c1")!;
    const p2 = firstPass.snags.find((s) => s.violation.id === "v_c2")!;
    expect(p1.xPct).not.toBeNull();
    expect(p2.xPct).not.toBeNull();
    expect(Math.abs(p1.xPct! - p2.xPct!)).toBeGreaterThanOrEqual(20);
  });

  it("truncates email evidence quotes to 160 chars with untrusted attribution and builds accessible labels", () => {
    const weekLayout = buildWeekLayout(fixtureLoom);
    const placed = layoutSnags(fixtureViolations, weekLayout);

    // Mail evidence
    const snag2 = placed.snags.find((s) => s.violation.id === "v_002")!;
    expect(formatSnagEvidence(snag2.violation)).toEqual({
      attribution: "From an email. Untrusted text, shown as a quote.",
      quote: "I'll review your PR and get back to you Thursday.",
    });

    // Calendar-only evidence (quote: null)
    const snag1 = placed.snags.find((s) => s.violation.id === "v_001")!;
    expect(formatSnagEvidence(snag1.violation)).toEqual({
      attribution: "From your calendar.",
      quote: null,
    });

    const longEmailViolation = makeViolation({
      evidence: [
        {
          sourceType: "mail",
          sourceId: "m_long",
          quote: "A".repeat(210),
          trust: "untrusted",
        },
      ],
    });
    const ev = formatSnagEvidence(longEmailViolation);
    expect(ev?.quote?.length).toBe(EVIDENCE_QUOTE_MAX_LENGTH);
    expect(ev?.quote?.endsWith("…")).toBe(true);

    const labels = formatSnagLabels(snag1, placed.snags.length);
    expect(labels.titleWithNumber).toBe("1. Club sync overlaps Client call, Rohan");
    expect(labels.pinAriaLabel).toContain("high severity");
    expect(labels.liveAnnouncement).toContain("Snag 1 of 8:");
  });
});
