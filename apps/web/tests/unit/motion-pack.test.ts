import { describe, expect, it } from "vitest";
import {
  computeMagneticOffset,
  computeMarqueePlaybackRate,
  computeScrollWashOpacity,
  interpolateStatDisplay,
  isCountUpEligible,
  parseStatDisplay,
} from "@/lib/motion-pack";

describe("motion pack pure helpers", () => {
  it("maps scroll velocity to bounded marquee playback rate and honors pause/reduced-motion", () => {
    expect(computeMarqueePlaybackRate(0, { paused: false, reducedMotion: false })).toBe(1);
    expect(
      computeMarqueePlaybackRate(600, { paused: false, reducedMotion: false })
    ).toBeGreaterThan(1);
    expect(computeMarqueePlaybackRate(600, { paused: false, reducedMotion: false })).toBeLessThan(
      2.5
    );
    expect(computeMarqueePlaybackRate(900, { paused: false, reducedMotion: false })).toBe(
      computeMarqueePlaybackRate(-900, { paused: false, reducedMotion: false })
    );
    expect(computeMarqueePlaybackRate(99999, { paused: false, reducedMotion: false })).toBe(2.5);
    expect(computeMarqueePlaybackRate(Number.NaN, { paused: false, reducedMotion: false })).toBe(1);

    // Pause and reduced motion always yield 0
    expect(computeMarqueePlaybackRate(1200, { paused: true, reducedMotion: false })).toBe(0);
    expect(computeMarqueePlaybackRate(1200, { paused: false, reducedMotion: true })).toBe(0);
    expect(computeMarqueePlaybackRate(0, { paused: true, reducedMotion: true })).toBe(0);
  });

  it("parses and interpolates labelled sample stats while refusing unmeasured or planned strings", () => {
    expect(isCountUpEligible("43 → 100")).toBe(true);
    expect(isCountUpEligible("8 / 8")).toBe(true);
    expect(isCountUpEligible("20 sec")).toBe(true);
    expect(isCountUpEligible("0")).toBe(false);
    expect(isCountUpEligible("Not measured yet")).toBe(false);
    expect(isCountUpEligible("Planned: local retention")).toBe(false);

    const scoreSpec = parseStatDisplay("43 → 100");
    expect(scoreSpec.animatable).toBe(true);
    expect(interpolateStatDisplay(scoreSpec, 0)).toBe("43 → 43");
    expect(interpolateStatDisplay(scoreSpec, 0.5)).toBe("43 → 72");
    expect(interpolateStatDisplay(scoreSpec, 1)).toBe("43 → 100");
    expect(scoreSpec.reservedCh).toBeGreaterThanOrEqual(8);

    const fractionSpec = parseStatDisplay("8 / 8");
    expect(fractionSpec.animatable).toBe(true);
    expect(interpolateStatDisplay(fractionSpec, 0)).toBe("0 / 8");
    expect(interpolateStatDisplay(fractionSpec, 1)).toBe("8 / 8");

    const unitSpec = parseStatDisplay("20 sec");
    expect(unitSpec.animatable).toBe(true);
    expect(interpolateStatDisplay(unitSpec, 0)).toBe("0 sec");
    expect(interpolateStatDisplay(unitSpec, 1)).toBe("20 sec");

    const unmeasuredSpec = parseStatDisplay("Not measured yet");
    expect(unmeasuredSpec.animatable).toBe(false);
    expect(interpolateStatDisplay(unmeasuredSpec, 0)).toBe("Not measured yet");
  });

  it("clamps magnetic button displacement to <= 6px and disables for non-pointer or reduced motion", () => {
    const rect = { left: 100, top: 200, width: 200, height: 50 };

    // Center stays at (0, 0)
    expect(computeMagneticOffset(200, 225, rect, { maxPx: 6, enabled: true })).toEqual({
      x: 0,
      y: 0,
    });

    // Far edge is clamped within 6px Euclidean radius and 6px per axis
    const edge = computeMagneticOffset(300, 250, rect, { maxPx: 6, enabled: true });
    expect(Math.abs(edge.x)).toBeLessThanOrEqual(6);
    expect(Math.abs(edge.y)).toBeLessThanOrEqual(6);
    expect(Math.hypot(edge.x, edge.y)).toBeLessThanOrEqual(6.01);
    expect(edge.x).toBeGreaterThan(0);
    expect(edge.y).toBeGreaterThan(0);

    // Off for touch / reduced motion
    expect(computeMagneticOffset(300, 250, rect, { maxPx: 6, enabled: false })).toEqual({
      x: 0,
      y: 0,
    });
  });

  it("maps scroll ratio into background wash opacity and keeps reduced motion static", () => {
    expect(computeScrollWashOpacity(0, false)).toBe(0);
    expect(computeScrollWashOpacity(0.5, false)).toBeCloseTo(0.5, 2);
    expect(computeScrollWashOpacity(1, false)).toBe(1);
    expect(computeScrollWashOpacity(-0.3, false)).toBe(0);
    expect(computeScrollWashOpacity(1.5, false)).toBe(1);
    expect(computeScrollWashOpacity(0.75, true)).toBe(0);
  });
});
