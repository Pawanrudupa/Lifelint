import { describe, expect, it } from "vitest";
import {
  addWeeks,
  formatWeekKey,
  getWeekDays,
  parseWeekKey,
  weekContaining,
  weekRange,
  weekStartOf,
} from "@/lib/weeks";

describe("weeks pure utilities (Monday-start in DISPLAY_TZ)", () => {
  it("computes Monday weekStartOf and weekContaining across TZ boundaries without host-local drift", () => {
    expect(weekStartOf("2026-12-01T09:00:00+05:30")).toBe("2026-11-30");
    expect(weekStartOf("2026-11-30")).toBe("2026-11-30");
    expect(weekStartOf("2026-12-06")).toBe("2026-11-30");

    // 2026-12-06T18:29:59Z == 2026-12-06 23:59:59 Asia/Kolkata (Sunday -> 2026-11-30)
    expect(weekContaining("2026-12-06T18:29:59Z")).toBe("2026-11-30");
    // 2026-12-06T18:30:00Z == 2026-12-07 00:00:00 Asia/Kolkata (Monday -> 2026-12-07)
    expect(weekContaining("2026-12-06T18:30:00Z")).toBe("2026-12-07");

    // Off-week fixture due times
    expect(weekContaining("2026-12-07T23:59:00+05:30")).toBe("2026-12-07");
    expect(weekContaining("2026-12-09T09:00:00+05:30")).toBe("2026-12-07");
    expect(weekContaining(null)).toBeNull();
    expect(weekContaining("not-a-timestamp")).toBeNull();
  });

  it("handles month and year boundaries cleanly in addWeeks and weekRange", () => {
    // Month boundary: Nov -> Dec
    expect(addWeeks("2026-11-30", 1)).toBe("2026-12-07");
    expect(addWeeks("2026-12-07", -1)).toBe("2026-11-30");

    // Year boundary: Dec 2026 -> Jan 2027
    expect(weekStartOf("2027-01-01T10:00:00+05:30")).toBe("2026-12-28");
    expect(addWeeks("2026-12-28", 1)).toBe("2027-01-04");
    expect(addWeeks("2027-01-04", -1)).toBe("2026-12-28");

    const yearBoundaryRange = weekRange("2026-12-28");
    expect(yearBoundaryRange.weekKey).toBe("2026-12-28");
    expect(yearBoundaryRange.days).toEqual([
      "2026-12-28",
      "2026-12-29",
      "2026-12-30",
      "2026-12-31",
      "2027-01-01",
      "2027-01-02",
      "2027-01-03",
    ]);
    expect(yearBoundaryRange.from).toBe("2026-12-28T00:00:00+05:30");
    expect(yearBoundaryRange.to).toBe("2027-01-03T23:59:59+05:30");
    expect(yearBoundaryRange.label).toBe("Week of 28 Dec 2026 to 3 Jan 2027");
  });

  it("validates Monday-only week keys in parseWeekKey and formats arbitrary inputs in formatWeekKey", () => {
    expect(parseWeekKey("2026-11-30")).toBe("2026-11-30");
    expect(parseWeekKey("2026-12-07")).toBe("2026-12-07");
    expect(parseWeekKey("2027-01-04")).toBe("2027-01-04");

    // Non-Monday, impossible dates, or malformed inputs must return null
    expect(parseWeekKey("2026-12-01")).toBeNull();
    expect(parseWeekKey("2026-02-29")).toBeNull();
    expect(parseWeekKey("2026-02-30")).toBeNull();
    expect(parseWeekKey("2026-13-01")).toBeNull();
    expect(parseWeekKey("invalid")).toBeNull();
    expect(parseWeekKey("")).toBeNull();
    expect(parseWeekKey(null)).toBeNull();

    expect(formatWeekKey("2026-12-03T18:00:00+05:30")).toBe("2026-11-30");
    expect(getWeekDays("2026-12-07")).toEqual([
      "2026-12-07",
      "2026-12-08",
      "2026-12-09",
      "2026-12-10",
      "2026-12-11",
      "2026-12-12",
      "2026-12-13",
    ]);
  });
});
