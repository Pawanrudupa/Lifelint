import { afterEach, describe, expect, it, vi } from "vitest";
import type { ScanEvent } from "@contracts/types";
import { subscribeScanEvents } from "@/lib/sse";

class MockEventSource {
  static instances: MockEventSource[] = [];

  readonly url: string;
  closed = false;
  onmessage: ((ev: MessageEvent) => void) | null = null;
  onerror: (() => void) | null = null;

  constructor(url: string | URL) {
    this.url = String(url);
    MockEventSource.instances.push(this);
  }

  emitEvent(payload: ScanEvent) {
    this.onmessage?.({ data: JSON.stringify(payload) } as MessageEvent);
  }

  emitError() {
    this.onerror?.();
  }

  close() {
    this.closed = true;
  }
}

describe("subscribeScanEvents", () => {
  afterEach(() => {
    MockEventSource.instances = [];
    vi.useRealTimers();
  });

  it("closes EventSource after done and treats stream close as success", () => {
    const events: ScanEvent[] = [];
    const onError = vi.fn();

    subscribeScanEvents((ev) => events.push(ev), onError, {
      useFixtures: false,
      baseUrl: "http://localhost:8000",
      EventSourceImpl: MockEventSource as unknown as typeof EventSource,
    });

    const es = MockEventSource.instances[0];
    expect(es?.url).toBe("http://localhost:8000/api/events");

    es?.emitEvent({
      type: "ingest",
      ts: "2026-12-01T09:00:00+05:30",
      message: "Reading 12",
      count: 12,
    });
    es?.emitEvent({
      type: "done",
      ts: "2026-12-01T09:00:00+05:30",
      message: "Scan complete",
      count: 8,
    });
    expect(es?.closed).toBe(true);

    es?.emitError();
    expect(MockEventSource.instances).toHaveLength(1);
    expect(onError).not.toHaveBeenCalled();
    expect(events.map((e) => e.type)).toEqual(["ingest", "done"]);
  });

  it("reconnects with exponential backoff up to 3 tries on real errors before done", () => {
    vi.useFakeTimers();
    const onError = vi.fn();

    subscribeScanEvents(() => {}, onError, {
      useFixtures: false,
      baseUrl: "http://localhost:8000",
      baseDelayMs: 100,
      EventSourceImpl: MockEventSource as unknown as typeof EventSource,
    });

    expect(MockEventSource.instances).toHaveLength(1);
    MockEventSource.instances[0]?.emitError();
    vi.advanceTimersByTime(99);
    expect(MockEventSource.instances).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(MockEventSource.instances).toHaveLength(2);

    MockEventSource.instances[1]?.emitError();
    vi.advanceTimersByTime(199);
    expect(MockEventSource.instances).toHaveLength(2);
    vi.advanceTimersByTime(1);
    expect(MockEventSource.instances).toHaveLength(3);

    MockEventSource.instances[2]?.emitError();
    vi.advanceTimersByTime(399);
    expect(MockEventSource.instances).toHaveLength(3);
    vi.advanceTimersByTime(1);
    expect(MockEventSource.instances).toHaveLength(4);

    MockEventSource.instances[3]?.emitError();
    vi.advanceTimersByTime(2000);
    expect(MockEventSource.instances).toHaveLength(4);
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError.mock.calls[0]?.[0]?.code).toBe("SSE_ERROR");
  });

  it("cleans up active EventSource and pending timers on unsubscribe", () => {
    vi.useFakeTimers();
    const onError = vi.fn();

    const unsub = subscribeScanEvents(() => {}, onError, {
      useFixtures: false,
      baseDelayMs: 100,
      EventSourceImpl: MockEventSource as unknown as typeof EventSource,
    });

    const first = MockEventSource.instances[0];
    first?.emitError();
    unsub();

    expect(first?.closed).toBe(true);
    vi.advanceTimersByTime(5000);
    expect(MockEventSource.instances).toHaveLength(1);
    expect(onError).not.toHaveBeenCalled();
  });

  it("plays back captured fixture events in order and stops on unsubscribe", () => {
    vi.useFakeTimers();
    const received: ScanEvent[] = [];

    const unsub = subscribeScanEvents(
      (ev) => received.push(ev),
      () => {},
      { useFixtures: true, fixtureStepMs: 50 }
    );

    vi.advanceTimersByTime(100);
    expect(received.map((e) => e.type)).toEqual(["ingest", "extract"]);

    unsub();
    vi.advanceTimersByTime(500);
    expect(received).toHaveLength(2);

    const allEvents: ScanEvent[] = [];
    subscribeScanEvents(
      (ev) => allEvents.push(ev),
      () => {},
      { useFixtures: true, fixtureStepMs: 50 }
    );
    vi.advanceTimersByTime(500);
    expect(allEvents.map((e) => e.type)).toEqual(["ingest", "extract", "graph", "lint", "done"]);
  });
});
