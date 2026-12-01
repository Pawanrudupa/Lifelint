import { describe, expect, it } from "vitest";
import loomFixture from "@contracts/fixtures/loom.json";
import type { CalEvent, LoomResponse } from "@contracts/types";
import {
  DISPLAY_TZ,
  MIN_VISIBLE_MINUTES,
  VISIBLE_START_MIN,
  assignOverlapLanes,
  buildDayEventSlices,
  buildEventAccessibleName,
  buildHourTicks,
  buildSeamGaugeTicks,
  buildWeekLayout,
  formatEventDetails,
  formatWeekAriaLabel,
  getNowMarker,
  partitionAndLayoutDayEvents,
} from "@/lib/loom-layout";

const fixtureLoom = loomFixture as LoomResponse;

function makeEvent(overrides: Partial<CalEvent>): CalEvent {
  return {
    id: "ev_test",
    title: "Test event",
    start: "2026-12-02T10:00:00+05:30",
    end: "2026-12-02T11:00:00+05:30",
    location: null,
    movable: false,
    kind: "meeting",
    linkedFactId: null,
    ...overrides,
  };
}

describe("loom-layout", () => {
  it("uses DISPLAY_TZ = Asia/Kolkata independent of machine TZ and formats headers + week label", () => {
    expect(DISPLAY_TZ).toBe("Asia/Kolkata");
    const layout = buildWeekLayout(fixtureLoom);

    expect(layout.ariaLabel).toBe("Week of 30 Nov to 6 Dec 2026");
    expect(layout.days).toHaveLength(7);
    expect(layout.days.map((d) => d.dayKey)).toEqual(fixtureLoom.days);
    expect(layout.days[0]).toMatchObject({
      dayKey: "2026-11-30",
      weekdayShort: "Mon",
      dateLabel: "30 Nov",
      isToday: false,
    });
    expect(layout.days[1]).toMatchObject({
      dayKey: "2026-12-01",
      weekdayShort: "Tue",
      dateLabel: "1 Dec",
      isToday: true,
    });
    expect(layout.days[2]).toMatchObject({
      dayKey: "2026-12-02",
      weekdayShort: "Wed",
      dateLabel: "2 Dec",
      isToday: false,
    });

    // Same-month week formatting check
    expect(
      formatWeekAriaLabel([
        "2026-12-01",
        "2026-12-02",
        "2026-12-03",
        "2026-12-04",
        "2026-12-05",
        "2026-12-06",
        "2026-12-07",
      ])
    ).toBe("Week of 1 to 7 Dec 2026");
  });

  it("converts UTC Z timestamps cleanly into DISPLAY_TZ regardless of process TZ", () => {
    const utcMorningEvent = makeEvent({
      id: "e_utc",
      title: "UTC converted",
      // 04:30Z -> 10:00 IST on 2026-12-02
      start: "2026-12-02T04:30:00Z",
      end: "2026-12-02T05:30:00Z",
    });
    const slices = buildDayEventSlices([utcMorningEvent], "2026-12-02");
    expect(slices).toHaveLength(1);
    expect(slices[0]?.sliceStartMin).toBe(10 * 60);
    expect(slices[0]?.sliceEndMin).toBe(11 * 60);
    expect(slices[0]?.timeRangeLabel).toBe("10:00–11:00");
  });

  it("assigns side-by-side lanes for Wednesday overlap (Club sync + Client call, Rohan) and complex clusters", () => {
    const layout = buildWeekLayout(fixtureLoom);
    const wed = layout.days.find((d) => d.dayKey === "2026-12-02");
    expect(wed).toBeDefined();

    const designReview = wed?.gridEvents.find((e) => e.event.id === "e02");
    const coffee = wed?.gridEvents.find((e) => e.event.id === "e03");
    const clubSync = wed?.gridEvents.find((e) => e.event.id === "e04");
    const clientCall = wed?.gridEvents.find((e) => e.event.id === "e05");

    expect(designReview).toMatchObject({ lane: 0, laneCount: 1, leftPct: 0, widthPct: 100 });
    expect(coffee).toMatchObject({ lane: 0, laneCount: 1, leftPct: 0, widthPct: 100 });
    expect(clubSync).toMatchObject({ lane: 0, laneCount: 2, leftPct: 0, widthPct: 50 });
    expect(clientCall).toMatchObject({ lane: 1, laneCount: 2, leftPct: 50, widthPct: 50 });

    // Transitive 3-event cluster: A overlaps B, C starts when A ends so reuses lane 0 -> laneCount 2
    const transitive = assignOverlapLanes([
      ...partitionAndLayoutDayEvents(
        buildDayEventSlices(
          [
            makeEvent({
              id: "a",
              start: "2026-12-03T09:00:00+05:30",
              end: "2026-12-03T11:00:00+05:30",
            }),
            makeEvent({
              id: "b",
              start: "2026-12-03T10:00:00+05:30",
              end: "2026-12-03T12:00:00+05:30",
            }),
            makeEvent({
              id: "c",
              start: "2026-12-03T11:00:00+05:30",
              end: "2026-12-03T13:00:00+05:30",
            }),
          ],
          "2026-12-03"
        )
      ).gridEvents,
    ]);
    expect(
      transitive.map((x) => ({ id: x.event.id, lane: x.lane, laneCount: x.laneCount }))
    ).toEqual([
      { id: "a", lane: 0, laneCount: 2 },
      { id: "b", lane: 1, laneCount: 2 },
      { id: "c", lane: 0, laneCount: 2 },
    ]);
  });

  it("clamps events extending before 08:00 or after 20:00 and preserves minimum visible height", () => {
    const early = makeEvent({
      id: "early",
      title: "Early prep",
      start: "2026-12-02T06:30:00+05:30",
      end: "2026-12-02T09:30:00+05:30",
    });
    const late = makeEvent({
      id: "late",
      title: "Evening workshop",
      start: "2026-12-02T18:30:00+05:30",
      end: "2026-12-02T22:00:00+05:30",
    });
    const tiny = makeEvent({
      id: "tiny",
      title: "Quick ping",
      start: "2026-12-02T12:00:00+05:30",
      end: "2026-12-02T12:05:00+05:30",
    });
    const edgeLateTiny = makeEvent({
      id: "edge_tiny",
      title: "Last minute",
      start: "2026-12-02T19:55:00+05:30",
      end: "2026-12-02T20:00:00+05:30",
    });

    const slices = buildDayEventSlices([early, late, tiny, edgeLateTiny], "2026-12-02");
    const { gridEvents, outsideEvents } = partitionAndLayoutDayEvents(slices);

    expect(outsideEvents).toHaveLength(0);
    const earlyPos = gridEvents.find((e) => e.event.id === "early");
    const latePos = gridEvents.find((e) => e.event.id === "late");
    const tinyPos = gridEvents.find((e) => e.event.id === "tiny");
    const edgePos = gridEvents.find((e) => e.event.id === "edge_tiny");

    expect(earlyPos).toMatchObject({
      clampedStart: true,
      clampedEnd: false,
      clamped: true,
      visibleStartMin: VISIBLE_START_MIN,
      visibleEndMin: 9 * 60 + 30,
      topPct: 0,
    });
    expect(latePos).toMatchObject({
      clampedStart: false,
      clampedEnd: true,
      clamped: true,
      visibleStartMin: 18 * 60 + 30,
      visibleEndMin: 20 * 60,
    });
    if (!tinyPos || !edgePos) throw new Error("expected tiny and edge events");
    expect(tinyPos.layoutEndMin - tinyPos.layoutStartMin).toBe(MIN_VISIBLE_MINUTES);
    expect(edgePos.layoutEndMin).toBe(20 * 60);
    expect(edgePos.topPct + edgePos.heightPct).toBeCloseTo(100, 6);
  });

  it("places events wholly outside 08:00-20:00 into outsideEvents and splits midnight-crossing events per day", () => {
    const breakfast = makeEvent({
      id: "breakfast",
      title: "Early run",
      start: "2026-12-02T06:00:00+05:30",
      end: "2026-12-02T07:15:00+05:30",
    });
    const overnight = makeEvent({
      id: "overnight",
      title: "Release window",
      start: "2026-12-02T22:00:00+05:30",
      end: "2026-12-03T09:30:00+05:30",
    });
    const reminderOutside = makeEvent({
      id: "rem_late",
      title: "Lock doors",
      kind: "reminder",
      start: "2026-12-02T21:00:00+05:30",
      end: "2026-12-02T21:00:00+05:30",
    });

    const layout = buildWeekLayout({
      now: fixtureLoom.now,
      days: fixtureLoom.days,
      events: [breakfast, overnight, reminderOutside],
    });

    const wed = layout.days.find((d) => d.dayKey === "2026-12-02")!;
    const thu = layout.days.find((d) => d.dayKey === "2026-12-03")!;

    expect(wed.gridEvents).toHaveLength(0);
    expect(
      wed.outsideEvents.map((e) => ({ id: e.event.id, pos: e.position, next: e.continuesNextDay }))
    ).toEqual([
      { id: "breakfast", pos: "before", next: false },
      { id: "rem_late", pos: "after", next: false },
      { id: "overnight", pos: "after", next: true },
    ]);

    expect(thu.outsideEvents).toHaveLength(0);
    expect(thu.gridEvents).toHaveLength(1);
    expect(thu.gridEvents[0]).toMatchObject({
      event: overnight,
      continuesFromPreviousDay: true,
      continuesNextDay: false,
      clampedStart: true,
      clampedEnd: false,
      clamped: true,
      visibleStartMin: 8 * 60,
      visibleEndMin: 9 * 60 + 30,
      startTimeLabel: "00:00",
      endTimeLabel: "09:30",
    });
  });

  it("builds descriptive accessible names for fixed, movable, work block, and reminder events", () => {
    const designReview = fixtureLoom.events.find((e) => e.id === "e02")!;
    expect(buildEventAccessibleName(designReview)).toBe(
      "Design review, Wednesday 2 Dec, 10:00 to 11:00, Indiranagar Studio, fixed event"
    );

    const clubSync = fixtureLoom.events.find((e) => e.id === "e04")!;
    expect(buildEventAccessibleName(clubSync)).toBe(
      "Club sync, Wednesday 2 Dec, 15:00 to 16:00, Campus, movable event"
    );

    const workBlock = fixtureLoom.events.find((e) => e.id === "e10")!;
    expect(buildEventAccessibleName(workBlock)).toBe(
      "Focus: portfolio, Tuesday 1 Dec, 14:00 to 16:00, Home, movable work block"
    );

    const reminder = makeEvent({
      id: "rem_1",
      title: "Reminder: Broadband plan renews",
      start: "2026-12-02T09:00:00+05:30",
      end: "2026-12-02T09:00:00+05:30",
      location: null,
      movable: false,
      kind: "reminder",
    });
    expect(buildEventAccessibleName(reminder)).toBe(
      "Reminder: Broadband plan renews, Wednesday 2 Dec, 09:00, reminder"
    );
  });

  it("computes Now marker only when now falls in visible days and generates hour/seam ticks", () => {
    const inside = getNowMarker("2026-12-01T09:00:00+05:30", fixtureLoom.days);
    expect(inside).toMatchObject({
      dayKey: "2026-12-01",
      dayIndex: 1,
      minutesSinceMidnight: 9 * 60,
      timeLabel: "09:00",
      inVisibleWindow: true,
    });
    expect(inside?.topPct).toBeCloseTo((60 / 720) * 100, 6);

    const outsideWeek = getNowMarker("2026-12-10T09:00:00+05:30", fixtureLoom.days);
    expect(outsideWeek).toBeNull();

    const hours = buildHourTicks();
    expect(hours[0]).toEqual({ hour: 8, label: "08:00", topPct: 0 });
    expect(hours[hours.length - 1]).toEqual({ hour: 20, label: "20:00", topPct: 100 });

    const seamTicks = buildSeamGaugeTicks();
    expect(seamTicks).toHaveLength(49); // 12h * 4 + 1 boundary tick
  });

  it("marks past days, counts outside-week events, and formats event detail summaries", () => {
    const extraPast = makeEvent({
      id: "outside_prev",
      title: "Last week catch-up",
      start: "2026-11-29T11:00:00+05:30",
      end: "2026-11-29T12:00:00+05:30",
    });
    const extraNext = makeEvent({
      id: "outside_next",
      title: "Next week prep",
      start: "2026-12-07T09:00:00+05:30",
      end: "2026-12-07T10:00:00+05:30",
    });

    const baseLayout = buildWeekLayout(fixtureLoom);
    expect(baseLayout.outsideWeekCount).toBe(0);
    expect(baseLayout.days[0]).toMatchObject({
      dayKey: "2026-11-30",
      isPast: true,
      isToday: false,
    });
    expect(baseLayout.days[1]).toMatchObject({
      dayKey: "2026-12-01",
      isPast: false,
      isToday: true,
    });
    expect(baseLayout.days[2]).toMatchObject({
      dayKey: "2026-12-02",
      isPast: false,
      isToday: false,
    });

    const withOutside = buildWeekLayout({
      ...fixtureLoom,
      events: [...fixtureLoom.events, extraPast, extraNext],
    });
    expect(withOutside.outsideWeekCount).toBe(2);

    const wedSlice = baseLayout.days[2]!.gridEvents.find((s) => s.event.id === "e02")!;
    expect(formatEventDetails(wedSlice)).toEqual({
      title: "Design review",
      dayLabel: "Wednesday 2 Dec",
      timeLabel: "10:00 to 11:00",
      placeLabel: "Indiranagar Studio",
      typeLabel: "fixed event",
      fullText:
        "Design review · Wednesday 2 Dec · 10:00 to 11:00 · Indiranagar Studio · fixed event",
    });
  });
});
