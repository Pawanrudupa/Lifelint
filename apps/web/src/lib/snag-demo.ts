export const SNAG_DEMO_MAX_CHARS = 140;

export const SNAG_DEMO_EXAMPLES = [
  "I'll send the deck by Friday",
  "Rent is due on the 5th",
  "Let's catch up next week",
  "Call mom on Sunday",
] as const;

export const SNAG_DEMO_FALLBACK_MESSAGE =
  "No promise found. Try something like 'I'll send it by Friday'" as const;

export const SNAG_DEMO_LABEL =
  "Illustration with fixed rules. Not your data. Nothing leaves your browser." as const;

export interface SampleWeekDayColumn {
  index: number;
  dayKey: string;
  shortLabel: string;
  dayNumber: string;
  isToday: boolean;
}

/** Sample week anchored around Tue 1 Dec 2026 (matches contracts/fixtures/loom.json). */
export const SAMPLE_WEEK_DAYS: readonly SampleWeekDayColumn[] = [
  { index: 0, dayKey: "2026-11-30", shortLabel: "Mon", dayNumber: "30", isToday: false },
  { index: 1, dayKey: "2026-12-01", shortLabel: "Tue", dayNumber: "1", isToday: true },
  { index: 2, dayKey: "2026-12-02", shortLabel: "Wed", dayNumber: "2", isToday: false },
  { index: 3, dayKey: "2026-12-03", shortLabel: "Thu", dayNumber: "3", isToday: false },
  { index: 4, dayKey: "2026-12-04", shortLabel: "Fri", dayNumber: "4", isToday: false },
  { index: 5, dayKey: "2026-12-05", shortLabel: "Sat", dayNumber: "5", isToday: false },
  { index: 6, dayKey: "2026-12-06", shortLabel: "Sun", dayNumber: "6", isToday: false },
  { index: 7, dayKey: "2026-12-07", shortLabel: "Next", dayNumber: "7", isToday: false },
] as const;

export interface SuggestedWorkBlock {
  dayIndex: number;
  dayLabel: string;
  timeRange: string;
  blockTitle: string;
}

export interface SnagDemoAnalysis {
  found: boolean;
  sanitizedInput: string;
  promisePhrase: string | null;
  duePhrase: string | null;
  dueDayIndex: number | null;
  dueLabel: string | null;
  effortMinutes: number;
  effortLabel: string | null;
  snagSentence: string;
  suggestedSlot: SuggestedWorkBlock | null;
  resolvedSentence: string | null;
}

interface EffortRule {
  pattern: RegExp;
  minutes: number;
  label: string;
}

const FIXED_EFFORT_TABLE: readonly EffortRule[] = [
  {
    pattern: /\b(?:deck|slides|presentation|logo|report|audit|proposal|design|portfolio)\b/i,
    minutes: 120,
    label: "2 hours",
  },
  {
    pattern: /\b(?:review|draft|write|essay|form|application|prep|prepare)\b/i,
    minutes: 60,
    label: "1 hour",
  },
  {
    pattern: /\b(?:catch\s+up|coffee|meet|meeting|sync|lunch|dinner)\b/i,
    minutes: 45,
    label: "45 min",
  },
  {
    pattern: /\b(?:rent|bill|pay|payment|invoice|renew|book)\b/i,
    minutes: 30,
    label: "30 min",
  },
  {
    pattern: /\b(?:call|phone|ring|email|mail|reply|send|text|ping|submit|ship|share)\b/i,
    minutes: 30,
    label: "30 min",
  },
];

const WEEKDAY_SPECS: readonly {
  pattern: RegExp;
  dayIndex: number;
  dueLabel: string;
  phraseFallback: string;
}[] = [
  {
    pattern: /\b(?:by|on|before|this|next)?\s*(?:mon|monday)\b/i,
    dayIndex: 7,
    dueLabel: "Monday 7 Dec",
    phraseFallback: "Monday",
  },
  {
    pattern: /\b(?:by|on|before|this)?\s*(?:tue|tues|tuesday)\b/i,
    dayIndex: 1,
    dueLabel: "Tuesday 17:00",
    phraseFallback: "Tuesday",
  },
  {
    pattern: /\b(?:by|on|before|this)?\s*(?:wed|wednesday)\b/i,
    dayIndex: 2,
    dueLabel: "Wednesday 17:00",
    phraseFallback: "Wednesday",
  },
  {
    pattern: /\b(?:by|on|before|this)?\s*(?:thu|thur|thurs|thursday)\b/i,
    dayIndex: 3,
    dueLabel: "Thursday 17:00",
    phraseFallback: "Thursday",
  },
  {
    pattern: /\b(?:by|on|before|this)?\s*(?:fri|friday)\b/i,
    dayIndex: 4,
    dueLabel: "Friday 17:00",
    phraseFallback: "Friday",
  },
  {
    pattern: /\b(?:by|on|before|this)?\s*(?:sat|saturday)\b/i,
    dayIndex: 5,
    dueLabel: "Saturday 17:00",
    phraseFallback: "Saturday",
  },
  {
    pattern: /\b(?:by|on|before|this)?\s*(?:sun|sunday)\b/i,
    dayIndex: 6,
    dueLabel: "Sunday 18:00",
    phraseFallback: "Sunday",
  },
];

const SLOT_START_HOUR_BY_DAY: Record<number, number> = {
  0: 14,
  1: 16,
  2: 13,
  3: 15,
  4: 14,
  5: 10,
  6: 11,
  7: 10,
};

const SLOT_DAY_LABEL_BY_INDEX: Record<number, string> = {
  0: "Mon 30 Nov",
  1: "Tue 1 Dec",
  2: "Wed 2 Dec",
  3: "Thu 3 Dec",
  4: "Fri 4 Dec",
  5: "Sat 5 Dec",
  6: "Sun 6 Dec",
  7: "Mon 7 Dec",
};

const ORDINAL_MONTH_DAY_NAMES = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
] as const;

const PROMISE_CUE_RE =
  /\b(?:i['’]?ll|i\s+will|i\s+promise|need\s+to|needs\s+to|must|have\s+to|has\s+to|going\s+to|let['’]?s|due|remind\s+me|send|finish|submit|pay|call|catch\s+up|review|book|write|reply|share|prep|prepare|renew|ship|deliver|complete|clean|fix|plan)\b/i;

const HOSTILE_MARKUP_RE = /<\/?[a-z][^>]*>|on\w+\s*=|javascript:/i;

function sanitizePlainText(raw: string): string {
  // Replace ASCII control chars and strip angle brackets so text stays plain and safe.
  return raw
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, SNAG_DEMO_MAX_CHARS);
}

function estimateEffort(text: string): { minutes: number; label: string } {
  for (const rule of FIXED_EFFORT_TABLE) {
    if (rule.pattern.test(text)) {
      return { minutes: rule.minutes, label: rule.label };
    }
  }
  return { minutes: 60, label: "1 hour" };
}

function formatSlotWindow(startHour: number, minutes: number): string {
  const startTotal = startHour * 60;
  const endTotal = startTotal + minutes;
  const sh = String(Math.floor(startTotal / 60)).padStart(2, "0");
  const sm = String(startTotal % 60).padStart(2, "0");
  const eh = String(Math.floor(endTotal / 60)).padStart(2, "0");
  const em = String(endTotal % 60).padStart(2, "0");
  return `${sh}:${sm}–${eh}:${em}`;
}

interface DueMatch {
  duePhrase: string;
  dueDayIndex: number;
  dueLabel: string;
}

function resolveDueDate(text: string): DueMatch {
  if (/\bnext\s+week\b/i.test(text)) {
    return {
      duePhrase: "next week",
      dueDayIndex: 7,
      dueLabel: "Monday 7 Dec",
    };
  }
  if (/\btomorrow\b/i.test(text)) {
    return {
      duePhrase: "tomorrow",
      dueDayIndex: 2,
      dueLabel: "Wednesday 17:00",
    };
  }
  if (/\btoday\b/i.test(text)) {
    return {
      duePhrase: "today",
      dueDayIndex: 1,
      dueLabel: "Tuesday 17:00",
    };
  }

  for (const spec of WEEKDAY_SPECS) {
    const m = spec.pattern.exec(text);
    if (m) {
      return {
        duePhrase: m[0].trim(),
        dueDayIndex: spec.dayIndex,
        dueLabel: spec.dueLabel,
      };
    }
  }

  const ordinalMatch = /\b(?:(?:on|by|before)\s+(?:the\s+)?)?(\d{1,2})(?:st|nd|rd|th)\b/i.exec(
    text
  );
  if (ordinalMatch) {
    const dayNum = Number(ordinalMatch[1]);
    if (dayNum >= 1 && dayNum <= 31) {
      // Sample week starts Mon 30 Nov (index 0), Tue 1 Dec (index 1) .. Sun 6 Dec (index 6).
      const utcDate = new Date(Date.UTC(2026, 11, dayNum));
      const weekdayName = ORDINAL_MONTH_DAY_NAMES[utcDate.getUTCDay()];
      const dayIndex = dayNum <= 6 ? dayNum : 7;
      return {
        duePhrase: ordinalMatch[0].trim(),
        dueDayIndex: dayIndex,
        dueLabel: `${weekdayName} ${dayNum} Dec, 17:00`,
      };
    }
  }

  // Default fallback when a clear promise has no explicit day phrase: end of the sample workweek.
  return {
    duePhrase: "by Friday",
    dueDayIndex: 4,
    dueLabel: "Friday 17:00",
  };
}

function extractPromisePhrase(text: string, duePhrase: string): string {
  let cleaned = text.replace(duePhrase, "").trim();
  cleaned = cleaned
    .replace(/^(?:i['’]?ll|i\s+will|i\s+promise\s+to|let['’]?s|we\s+should|i\s+need\s+to)\s+/i, "")
    .replace(/[.!?]+$/, "")
    .trim();
  if (!cleaned) {
    return text.replace(/[.!?]+$/, "").trim();
  }
  return cleaned;
}

function pickSuggestedSlot(
  dueDayIndex: number,
  effortMinutes: number,
  promisePhrase: string
): SuggestedWorkBlock {
  // Schedule work one day earlier when the due date is mid/late week, or same day if early/weekend.
  const targetDayIndex =
    dueDayIndex === 7 ? 5 : dueDayIndex >= 3 && dueDayIndex <= 5 ? dueDayIndex - 1 : dueDayIndex;
  const startHour = SLOT_START_HOUR_BY_DAY[targetDayIndex] ?? 15;
  const dayLabel = SLOT_DAY_LABEL_BY_INDEX[targetDayIndex] ?? "Thu 3 Dec";
  const timeRange = formatSlotWindow(startHour, effortMinutes);
  const clippedTitle =
    promisePhrase.length > 42 ? `${promisePhrase.slice(0, 39).trim()}...` : promisePhrase;
  return {
    dayIndex: targetDayIndex,
    dayLabel,
    timeRange,
    blockTitle: `Focus: ${clippedTitle}`,
  };
}

function buildEmptyResult(sanitizedInput: string): SnagDemoAnalysis {
  return {
    found: false,
    sanitizedInput,
    promisePhrase: null,
    duePhrase: null,
    dueDayIndex: null,
    dueLabel: null,
    effortMinutes: 0,
    effortLabel: null,
    snagSentence: SNAG_DEMO_FALLBACK_MESSAGE,
    suggestedSlot: null,
    resolvedSentence: null,
  };
}

/**
 * Deterministic client-side commitment parser for the landing "See a snag"
 * illustration. Anchors all relative dates to the sample week starting Tue 1 Dec 2026.
 */
export function analyzeSnagText(raw: string): SnagDemoAnalysis {
  if (typeof raw !== "string") {
    return buildEmptyResult("");
  }
  const sanitized = sanitizePlainText(raw);
  if (!sanitized || HOSTILE_MARKUP_RE.test(sanitized) || /[<>]/.test(sanitized)) {
    return buildEmptyResult(sanitized);
  }
  if (!PROMISE_CUE_RE.test(sanitized)) {
    return buildEmptyResult(sanitized);
  }

  const due = resolveDueDate(sanitized);
  const promisePhrase = extractPromisePhrase(sanitized, due.duePhrase);
  if (promisePhrase.length < 2) {
    return buildEmptyResult(sanitized);
  }

  const effort = estimateEffort(sanitized);
  const suggestedSlot = pickSuggestedSlot(due.dueDayIndex, effort.minutes, promisePhrase);

  return {
    found: true,
    sanitizedInput: sanitized,
    promisePhrase,
    duePhrase: due.duePhrase,
    dueDayIndex: due.dueDayIndex,
    dueLabel: due.dueLabel,
    effortMinutes: effort.minutes,
    effortLabel: effort.label,
    snagSentence: `Nothing is scheduled before ${due.dueLabel}`,
    suggestedSlot,
    resolvedSentence: `Scheduled ${effort.label} on ${suggestedSlot.dayLabel}, ${suggestedSlot.timeRange}`,
  };
}
