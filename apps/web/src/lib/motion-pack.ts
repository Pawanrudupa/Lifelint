export interface MarqueeSpeedOptions {
  paused: boolean;
  reducedMotion: boolean;
}

/** Maps vertical scroll velocity (px/s) into a bounded CSS marquee playbackRate [1, 2.5]. */
export function computeMarqueePlaybackRate(
  velocityPxPerSec: number,
  opts: MarqueeSpeedOptions
): number {
  if (opts.paused || opts.reducedMotion) {
    return 0;
  }
  if (!Number.isFinite(velocityPxPerSec)) {
    return 1;
  }
  const boost = Math.min(Math.abs(velocityPxPerSec), 1800) / 1200;
  return Math.max(1, Math.min(2.5, Number((1 + boost).toFixed(3))));
}

export interface StatDisplaySpec {
  raw: string;
  animatable: boolean;
  start: number;
  target: number;
  prefix: string;
  suffix: string;
  reservedCh: number;
}

/** Rejects unmeasured/planned labels so only genuine labelled sample numbers count up. */
export function isCountUpEligible(displayValue: string): boolean {
  return parseStatDisplay(displayValue).animatable;
}

export function parseStatDisplay(displayValue: string): StatDisplaySpec {
  const trimmed = displayValue.trim();
  const base: StatDisplaySpec = {
    raw: displayValue,
    animatable: false,
    start: 0,
    target: 0,
    prefix: "",
    suffix: "",
    reservedCh: trimmed.length,
  };

  if (/not measured|planned|pending/i.test(trimmed)) {
    return base;
  }

  // Range transition: "43 → 100"
  const arrowMatch = /^(\d+)\s*→\s*(\d+)$/.exec(trimmed);
  if (arrowMatch) {
    const fromVal = Number.parseInt(arrowMatch[1], 10);
    const toVal = Number.parseInt(arrowMatch[2], 10);
    if (toVal > fromVal) {
      return {
        raw: displayValue,
        animatable: true,
        start: fromVal,
        target: toVal,
        prefix: `${fromVal} → `,
        suffix: "",
        reservedCh: trimmed.length,
      };
    }
    return base;
  }

  // Fraction: "8 / 8"
  const fractionMatch = /^(\d+)(\s*\/\s*\d+)$/.exec(trimmed);
  if (fractionMatch) {
    const target = Number.parseInt(fractionMatch[1], 10);
    if (target > 0) {
      return {
        raw: displayValue,
        animatable: true,
        start: 0,
        target,
        prefix: "",
        suffix: fractionMatch[2],
        reservedCh: trimmed.length,
      };
    }
    return base;
  }

  // Integer with optional unit: "20 sec", "43", "10"
  const numMatch = /^(\d+)(\s*[a-zA-Z]+)?$/.exec(trimmed);
  if (numMatch) {
    const target = Number.parseInt(numMatch[1], 10);
    if (target > 0) {
      return {
        raw: displayValue,
        animatable: true,
        start: 0,
        target,
        prefix: "",
        suffix: numMatch[2] ?? "",
        reservedCh: trimmed.length,
      };
    }
  }

  return base;
}

export function interpolateStatDisplay(spec: StatDisplaySpec, progress: number): string {
  if (!spec.animatable) {
    return spec.raw;
  }
  const p = Number.isFinite(progress) ? Math.max(0, Math.min(1, progress)) : 1;
  const current = Math.round(spec.start + (spec.target - spec.start) * p);
  return `${spec.prefix}${current}${spec.suffix}`;
}

export interface RectBounds {
  left: number;
  top: number;
  width: number;
  height: number;
}

export function computeMagneticOffset(
  pointerX: number,
  pointerY: number,
  rect: RectBounds,
  opts: { maxPx: number; enabled: boolean }
): { x: number; y: number } {
  if (!opts.enabled || opts.maxPx <= 0 || rect.width <= 0 || rect.height <= 0) {
    return { x: 0, y: 0 };
  }
  const cx = rect.left + rect.width / 2;
  const cy = rect.top + rect.height / 2;
  const nx = Math.max(-1, Math.min(1, (pointerX - cx) / (rect.width / 2)));
  const ny = Math.max(-1, Math.min(1, (pointerY - cy) / (rect.height / 2)));
  let x = nx * opts.maxPx;
  let y = ny * opts.maxPx;
  const dist = Math.hypot(x, y);
  if (dist > opts.maxPx && dist > 0) {
    const scale = opts.maxPx / dist;
    x *= scale;
    y *= scale;
  }
  return {
    x: Math.abs(x) < 0.01 ? 0 : Number(x.toFixed(2)),
    y: Math.abs(y) < 0.01 ? 0 : Number(y.toFixed(2)),
  };
}

export function computeScrollWashOpacity(scrollRatio: number, reducedMotion: boolean): number {
  if (reducedMotion || !Number.isFinite(scrollRatio)) {
    return 0;
  }
  return Math.max(0, Math.min(1, Number(scrollRatio.toFixed(3))));
}

export const FOCUS_APP_HEADING_KEY = "lifelint:focus-app-heading";

export function markFocusAppHeadingOnNavigate(): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.setItem(FOCUS_APP_HEADING_KEY, "1");
  } catch {
    // Ignore storage restriction errors
  }
}

export function consumeFocusAppHeadingFlag(): boolean {
  if (typeof window === "undefined") return false;
  try {
    const flag = window.sessionStorage.getItem(FOCUS_APP_HEADING_KEY) === "1";
    if (flag) {
      window.sessionStorage.removeItem(FOCUS_APP_HEADING_KEY);
    }
    return flag;
  } catch {
    return false;
  }
}

/** Progressive enhancement using View Transitions API for / -> /app links without ever blocking navigation. */
export function navigateWithViewTransition(
  router: { push: (href: string) => void },
  href: string
): boolean {
  if (href.startsWith("/app")) {
    markFocusAppHeadingOnNavigate();
  }
  if (typeof document === "undefined" || typeof window === "undefined") {
    return false;
  }
  const reducedMotion =
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const docWithVt = document as Document & {
    startViewTransition?: (cb: () => void) => unknown;
  };
  if (reducedMotion || typeof docWithVt.startViewTransition !== "function") {
    return false;
  }
  try {
    docWithVt.startViewTransition(() => {
      router.push(href);
    });
    return true;
  } catch {
    return false;
  }
}
