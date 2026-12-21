import { describe, expect, it } from "vitest";
import { CANCELLED_PREFETCH_WINDOW_MS, isBenignCancelledPrefetch } from "../runtime-guard";

const BASE = {
  errorText: "net::ERR_ABORTED",
  url: "http://127.0.0.1:3000/_next/static/chunks/app/app/audit/page-0de2c0e3f9410631.js",
  resourceType: "script",
  lastNavigationStartedAtMs: 10_000,
  failedAtMs: 10_500,
};

describe("isBenignCancelledPrefetch", () => {
  it("ignores net::ERR_ABORTED on a Next chunk script within 2s of navigation start", () => {
    expect(isBenignCancelledPrefetch(BASE)).toBe(true);
    expect(isBenignCancelledPrefetch({ ...BASE, failedAtMs: 10_000 })).toBe(true);
    expect(
      isBenignCancelledPrefetch({ ...BASE, failedAtMs: 10_000 + CANCELLED_PREFETCH_WINDOW_MS })
    ).toBe(true);
  });

  it("ignores net::ERR_ABORTED on a Next chunk fetch within 2s of navigation start", () => {
    expect(isBenignCancelledPrefetch({ ...BASE, resourceType: "fetch" })).toBe(true);
  });

  it("does not ignore other failure error texts", () => {
    expect(isBenignCancelledPrefetch({ ...BASE, errorText: "net::ERR_FAILED" })).toBe(false);
    expect(isBenignCancelledPrefetch({ ...BASE, errorText: "net::ERR_CONNECTION_REFUSED" })).toBe(
      false
    );
    expect(isBenignCancelledPrefetch({ ...BASE, errorText: "net::ERR_TIMED_OUT" })).toBe(false);
  });

  it("does not ignore non-chunk URLs or query-string spoofing", () => {
    expect(isBenignCancelledPrefetch({ ...BASE, url: "http://127.0.0.1:3000/api/loom" })).toBe(
      false
    );
    expect(
      isBenignCancelledPrefetch({ ...BASE, url: "http://127.0.0.1:3000/cotton-grain.png" })
    ).toBe(false);
    expect(
      isBenignCancelledPrefetch({
        ...BASE,
        url: "http://127.0.0.1:3000/api/loom?next=/_next/static/chunks/fake.js",
      })
    ).toBe(false);
  });

  it("does not ignore non-script, non-fetch resource types", () => {
    expect(isBenignCancelledPrefetch({ ...BASE, resourceType: "image" })).toBe(false);
    expect(isBenignCancelledPrefetch({ ...BASE, resourceType: "stylesheet" })).toBe(false);
    expect(isBenignCancelledPrefetch({ ...BASE, resourceType: "document" })).toBe(false);
    expect(isBenignCancelledPrefetch({ ...BASE, resourceType: "xhr" })).toBe(false);
  });

  it("does not ignore aborts without a recent main-frame navigation", () => {
    expect(isBenignCancelledPrefetch({ ...BASE, lastNavigationStartedAtMs: null })).toBe(false);
    expect(
      isBenignCancelledPrefetch({
        ...BASE,
        failedAtMs: 10_000 + CANCELLED_PREFETCH_WINDOW_MS + 1,
      })
    ).toBe(false);
    expect(isBenignCancelledPrefetch({ ...BASE, failedAtMs: 9_999 })).toBe(false);
  });
});
