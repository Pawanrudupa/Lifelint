import type { ScanEvent } from "@contracts/types";
import eventsFixture from "@contracts/fixtures/events.json";
import { getApiBaseUrl, isFixturesEnabled } from "@/lib/api";
import { ApiError } from "@/lib/errors";

const MAX_RECONNECT_TRIES = 3;
const DEFAULT_BACKOFF_MS = 400;
const DEFAULT_FIXTURE_STEP_MS = 220;

export interface SubscribeScanEventsOptions {
  useFixtures?: boolean;
  baseUrl?: string;
  baseDelayMs?: number;
  fixtureStepMs?: number;
  EventSourceImpl?: typeof EventSource;
}

export function subscribeScanEvents(
  onEvent: (event: ScanEvent) => void,
  onError?: (error: ApiError) => void,
  options: SubscribeScanEventsOptions = {}
): () => void {
  const useFixtures = options.useFixtures ?? isFixturesEnabled();
  if (useFixtures) {
    return subscribeFixtureScanEvents(onEvent, options.fixtureStepMs ?? DEFAULT_FIXTURE_STEP_MS);
  }
  return subscribeLiveScanEvents(onEvent, onError, options);
}

function subscribeFixtureScanEvents(
  onEvent: (event: ScanEvent) => void,
  stepMs: number
): () => void {
  const frames = structuredClone(eventsFixture as ScanEvent[]);
  let unsubscribed = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let index = 0;

  const scheduleNext = () => {
    if (unsubscribed || index >= frames.length) return;
    timer = setTimeout(() => {
      timer = null;
      if (unsubscribed) return;
      const frame = frames[index];
      index += 1;
      if (frame) {
        onEvent(frame);
      }
      if (!unsubscribed && frame?.type !== "done" && index < frames.length) {
        scheduleNext();
      }
    }, stepMs);
  };

  scheduleNext();

  return () => {
    unsubscribed = true;
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  };
}

function subscribeLiveScanEvents(
  onEvent: (event: ScanEvent) => void,
  onError: ((error: ApiError) => void) | undefined,
  options: SubscribeScanEventsOptions
): () => void {
  const EventSourceCtor = options.EventSourceImpl ?? globalThis.EventSource;
  if (typeof EventSourceCtor !== "function") {
    onError?.(
      new ApiError(0, "SSE_UNSUPPORTED", "Live scan progress stream is unavailable right now.")
    );
    return () => {};
  }

  const baseUrl = (options.baseUrl ?? getApiBaseUrl()).replace(/\/+$/, "");
  const baseDelayMs = options.baseDelayMs ?? DEFAULT_BACKOFF_MS;

  let unsubscribed = false;
  let completed = false;
  let retries = 0;
  let currentSource: EventSource | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;

  const closeCurrent = () => {
    if (currentSource) {
      currentSource.close();
      currentSource = null;
    }
  };

  const connect = () => {
    if (unsubscribed || completed) return;
    const source = new EventSourceCtor(`${baseUrl}/api/events`);
    currentSource = source;

    source.onmessage = (event: MessageEvent) => {
      if (unsubscribed) {
        closeCurrent();
        return;
      }
      let parsed: ScanEvent;
      try {
        parsed = JSON.parse(String(event.data)) as ScanEvent;
      } catch {
        closeCurrent();
        onError?.(
          new ApiError(0, "SSE_PARSE_ERROR", "Received an unreadable progress update from server.")
        );
        return;
      }

      retries = 0;
      onEvent(parsed);

      if (parsed.type === "done") {
        completed = true;
        closeCurrent();
      }
    };

    source.onerror = () => {
      closeCurrent();
      if (unsubscribed || completed) {
        return;
      }
      if (retries < MAX_RECONNECT_TRIES) {
        retries += 1;
        const delay = baseDelayMs * 2 ** (retries - 1);
        retryTimer = setTimeout(() => {
          retryTimer = null;
          connect();
        }, delay);
        return;
      }
      onError?.(new ApiError(0, "SSE_ERROR", "Lost connection while reading inspection progress."));
    };
  };

  connect();

  return () => {
    unsubscribed = true;
    if (retryTimer !== null) {
      clearTimeout(retryTimer);
      retryTimer = null;
    }
    closeCurrent();
  };
}
