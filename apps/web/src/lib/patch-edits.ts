import type { EditableFields, PatchAction, PatchPreviewResponse } from "@contracts/types";
import { DISPLAY_TZ, formatTimeHHMM, getZonedParts } from "./loom-layout";
import { describeAction, type ActionDescribeContext } from "./patch-text";

export const EDITABLE_ACTION_TOOLS = [
  "calendar_create_event",
  "calendar_move_event",
  "calendar_create_reminder",
  "mail_create_draft",
] as const;

export const TITLE_MAX_LENGTH = 120;
export const SUBJECT_MAX_LENGTH = 150;
export const BODY_MAX_LENGTH = 4000;
export const MIN_EVENT_DURATION_MINUTES = 15;
export const MAX_EVENT_DURATION_MINUTES = 480;
export const STEP_MINUTES = 15;

export const DISPLAY_OFFSET = "+05:30";

export const FIFTEEN_MINUTE_TIMES: readonly string[] = Array.from({ length: 96 }, (_, idx) => {
  const totalMin = idx * STEP_MINUTES;
  const hh = String(Math.floor(totalMin / 60)).padStart(2, "0");
  const mm = String(totalMin % 60).padStart(2, "0");
  return `${hh}:${mm}`;
});

export type ActionEditFieldKey = "title" | "date" | "startTime" | "endTime" | "subject" | "body";

export interface ActionEditFormState {
  title: string;
  date: string;
  startTime: string;
  endTime: string;
  subject: string;
  body: string;
}

export interface ActionEditValidationResult {
  valid: boolean;
  errors: Partial<Record<ActionEditFieldKey, string>>;
  edits: EditableFields;
  computedMoveEndIso: string | null;
}

export type EditTestOutcome =
  | {
      kind: "valid";
      canApply: true;
      headline: string;
    }
  | {
      kind: "introduces";
      canApply: false;
      count: number;
      descriptions: string[];
      headline: string;
    }
  | {
      kind: "denied";
      canApply: false;
      headline: string;
    };

export function isActionEditable(tool: string): boolean {
  return (EDITABLE_ACTION_TOOLS as readonly string[]).includes(tool);
}

function readStringArg(args: Record<string, unknown>, key: string): string {
  const val = args[key];
  return typeof val === "string" ? val : "";
}

/** Format an instant in `DISPLAY_TZ` as `{ date: YYYY-MM-DD, time: HH:MM }`. */
export function splitIsoInDisplayTz(iso: string): { date: string; time: string } {
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) {
    return { date: "", time: "09:00" };
  }
  const parts = getZonedParts(ms, DISPLAY_TZ);
  return {
    date: parts.dayKey,
    time: formatTimeHHMM(ms, DISPLAY_TZ),
  };
}

/** Build a `+05:30` ISO timestamp in `DISPLAY_TZ` if valid YYYY-MM-DD & HH:MM. */
export function combineDateTimeInDisplayTz(dateYmd: string, timeHhMm: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateYmd)) return null;
  if (!/^\d{2}:\d{2}$/.test(timeHhMm)) return null;
  const [yStr, mStr, dStr] = dateYmd.split("-");
  const [hStr, minStr] = timeHhMm.split(":");
  const year = Number(yStr);
  const month = Number(mStr);
  const day = Number(dStr);
  const hour = Number(hStr);
  const minute = Number(minStr);
  if (hour > 23 || minute > 59) return null;
  const probe = new Date(Date.UTC(year, month - 1, day));
  if (
    probe.getUTCFullYear() !== year ||
    probe.getUTCMonth() + 1 !== month ||
    probe.getUTCDate() !== day
  ) {
    return null;
  }
  return `${dateYmd}T${timeHhMm}:00${DISPLAY_OFFSET}`;
}

function isStepAligned(timeHhMm: string): boolean {
  const parts = timeHhMm.split(":");
  if (parts.length !== 2) return false;
  const min = Number(parts[1]);
  return Number.isInteger(min) && min >= 0 && min < 60 && min % STEP_MINUTES === 0;
}

function hasControlChars(text: string, allowMultiline: boolean): boolean {
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (allowMultiline && (code === 10 || code === 9)) {
      continue;
    }
    if (code < 32 || (code >= 127 && code <= 159)) {
      return true;
    }
  }
  return false;
}

/** Build initial dialog form values from `action.args` plus any stored edits. */
export function extractActionFormState(
  action: PatchAction,
  appliedEdits?: EditableFields
): ActionEditFormState {
  const startIso = appliedEdits?.start ?? readStringArg(action.args, "start");
  const endIso = appliedEdits?.end ?? readStringArg(action.args, "end");
  const atIso = appliedEdits?.at ?? readStringArg(action.args, "at");

  const startSplit = splitIsoInDisplayTz(
    action.tool === "calendar_create_reminder" ? atIso : startIso
  );
  const endSplit = splitIsoInDisplayTz(endIso);

  const rawBody = appliedEdits?.body ?? readStringArg(action.args, "body");
  return {
    title: appliedEdits?.title ?? readStringArg(action.args, "title"),
    date: startSplit.date,
    startTime: startSplit.time,
    endTime: endSplit.time,
    subject: appliedEdits?.subject ?? readStringArg(action.args, "subject"),
    body: rawBody,
  };
}

/** Apply stored per-action edits onto a `PatchAction` for client display/diffing. */
export function applyEditsToAction(action: PatchAction, fields?: EditableFields): PatchAction {
  if (!fields || Object.keys(fields).length === 0) {
    return action;
  }
  const nextArgs: Record<string, unknown> = { ...action.args };
  if (fields.title !== undefined) nextArgs.title = fields.title;
  if (fields.start !== undefined) {
    nextArgs.start = fields.start;
    if (action.tool === "calendar_move_event" && fields.end === undefined) {
      const origStartMs = Date.parse(readStringArg(action.args, "start"));
      const origEndMs = Date.parse(readStringArg(action.args, "end"));
      const nextStartMs = Date.parse(fields.start);
      if (!Number.isNaN(origStartMs) && !Number.isNaN(origEndMs) && !Number.isNaN(nextStartMs)) {
        const endIso = addDurationInDisplayTz(fields.start, origEndMs - origStartMs);
        if (endIso) nextArgs.end = endIso;
      }
    }
  }
  if (fields.end !== undefined) nextArgs.end = fields.end;
  if (fields.at !== undefined) nextArgs.at = fields.at;
  if (fields.subject !== undefined) nextArgs.subject = fields.subject;
  if (fields.body !== undefined) nextArgs.body = fields.body;
  return { ...action, args: nextArgs };
}

function addDurationInDisplayTz(startIso: string, durationMs: number): string | null {
  const startMs = Date.parse(startIso);
  if (Number.isNaN(startMs) || durationMs <= 0) return null;
  const { date, time } = splitIsoInDisplayTz(new Date(startMs + durationMs).toISOString());
  return combineDateTimeInDisplayTz(date, time);
}

/**
 * Validate form inputs for `action` against B9a/B9b rules in `DISPLAY_TZ`
 * and build the minimal `EditableFields` payload containing only modified keys.
 */
export function validateActionEditForm(
  action: PatchAction,
  form: ActionEditFormState
): ActionEditValidationResult {
  const errors: Partial<Record<ActionEditFieldKey, string>> = {};
  const edits: EditableFields = {};
  let computedMoveEndIso: string | null = null;

  if (action.tool === "calendar_create_event") {
    const trimmedTitle = form.title.trim();
    if (hasControlChars(form.title, false)) {
      errors.title = "Remove line breaks or control characters from the title.";
    } else if (trimmedTitle.length === 0) {
      errors.title = "Enter a title (1 to 120 characters).";
    } else if (form.title.length > TITLE_MAX_LENGTH || trimmedTitle.length > TITLE_MAX_LENGTH) {
      errors.title = `Shorten the title to ${TITLE_MAX_LENGTH} characters or fewer.`;
    }

    const startIso = combineDateTimeInDisplayTz(form.date, form.startTime);
    const endIso = combineDateTimeInDisplayTz(form.date, form.endTime);

    if (!startIso) {
      errors.date = "Choose a valid date.";
    } else if (!isStepAligned(form.startTime)) {
      errors.startTime = "Start time must be in 15-minute steps.";
    }

    if (!endIso) {
      errors.date = errors.date ?? "Choose a valid date.";
    } else if (!isStepAligned(form.endTime)) {
      errors.endTime = "End time must be in 15-minute steps.";
    }

    if (startIso && endIso && !errors.startTime && !errors.endTime) {
      const diffMinutes = Math.round((Date.parse(endIso) - Date.parse(startIso)) / 60_000);
      if (diffMinutes <= 0) {
        errors.endTime = "End must be after the start.";
      } else if (
        diffMinutes < MIN_EVENT_DURATION_MINUTES ||
        diffMinutes > MAX_EVENT_DURATION_MINUTES
      ) {
        errors.endTime = "Keep duration between 15 minutes and 8 hours.";
      } else if (diffMinutes % STEP_MINUTES !== 0) {
        errors.endTime = "Duration must use 15-minute steps.";
      }
    }

    if (Object.keys(errors).length === 0 && startIso && endIso) {
      const origTitle = readStringArg(action.args, "title").trim();
      const origStart = readStringArg(action.args, "start");
      const origEnd = readStringArg(action.args, "end");
      if (trimmedTitle !== origTitle) edits.title = trimmedTitle;
      if (Date.parse(startIso) !== Date.parse(origStart)) edits.start = startIso;
      if (Date.parse(endIso) !== Date.parse(origEnd)) edits.end = endIso;
    }
  } else if (action.tool === "calendar_move_event") {
    const startIso = combineDateTimeInDisplayTz(form.date, form.startTime);
    if (!startIso) {
      errors.date = "Choose a valid date.";
    } else if (!isStepAligned(form.startTime)) {
      errors.startTime = "Start time must be in 15-minute steps.";
    } else {
      const origStartMs = Date.parse(readStringArg(action.args, "start"));
      const origEndMs = Date.parse(readStringArg(action.args, "end"));
      const durationMs =
        !Number.isNaN(origStartMs) && !Number.isNaN(origEndMs) && origEndMs > origStartMs
          ? origEndMs - origStartMs
          : 60 * 60_000;
      const newStartMs = Date.parse(startIso);
      const endSplit = splitIsoInDisplayTz(new Date(newStartMs + durationMs).toISOString());
      if (endSplit.date !== form.date) {
        errors.startTime = "Choose an earlier time so the event finishes on the same day.";
      } else {
        computedMoveEndIso = combineDateTimeInDisplayTz(endSplit.date, endSplit.time);
        if (newStartMs !== origStartMs) {
          edits.start = startIso;
        }
      }
    }
  } else if (action.tool === "calendar_create_reminder") {
    const atIso = combineDateTimeInDisplayTz(form.date, form.startTime);
    if (!atIso) {
      errors.date = "Choose a valid date.";
    } else if (!isStepAligned(form.startTime)) {
      errors.startTime = "Reminder time must be in 15-minute steps.";
    } else {
      const origAtMs = Date.parse(readStringArg(action.args, "at"));
      if (Date.parse(atIso) !== origAtMs) {
        edits.at = atIso;
      }
    }
  } else if (action.tool === "mail_create_draft") {
    const trimmedSubject = form.subject.trim();
    if (hasControlChars(form.subject, false)) {
      errors.subject = "Remove line breaks or control characters from the subject.";
    } else if (trimmedSubject.length === 0) {
      errors.subject = "Enter a subject (1 to 150 characters).";
    } else if (
      form.subject.length > SUBJECT_MAX_LENGTH ||
      trimmedSubject.length > SUBJECT_MAX_LENGTH
    ) {
      errors.subject = `Shorten the subject to ${SUBJECT_MAX_LENGTH} characters or fewer.`;
    }

    const normalizedBody = form.body.replace(/\r\n/g, "\n");
    if (hasControlChars(normalizedBody, true)) {
      errors.body = "Remove unsupported control characters from the message.";
    } else if (normalizedBody.trim().length === 0) {
      errors.body = "Write a message body (1 to 4000 characters).";
    } else if (normalizedBody.length > BODY_MAX_LENGTH) {
      errors.body = `Shorten the message to ${BODY_MAX_LENGTH} characters or fewer.`;
    }

    if (Object.keys(errors).length === 0) {
      const origSubject = readStringArg(action.args, "subject").trim();
      const origBody = readStringArg(action.args, "body").replace(/\r\n/g, "\n");
      if (trimmedSubject !== origSubject) edits.subject = trimmedSubject;
      if (normalizedBody !== origBody) edits.body = normalizedBody;
    }
  }

  return {
    valid: Object.keys(errors).length === 0,
    errors,
    edits,
    computedMoveEndIso,
  };
}

/** Build a plain-language summary of what an edit replaced. */
export function describeActionEditDiff(
  originalAction: PatchAction,
  appliedFields: EditableFields | undefined,
  context?: ActionDescribeContext
): string | null {
  if (!appliedFields || Object.keys(appliedFields).length === 0) {
    return null;
  }
  const origDesc = describeAction(originalAction, context);
  if (originalAction.tool === "mail_create_draft") {
    const changedParts: string[] = [];
    if (appliedFields.subject !== undefined) {
      changedParts.push(`subject "${readStringArg(originalAction.args, "subject")}"`);
    }
    if (appliedFields.body !== undefined) {
      changedParts.push("original draft wording");
    }
    return `Changed from ${changedParts.join(" and ")}`;
  }
  if (appliedFields.title !== undefined && origDesc.untrustedTitle) {
    return `Changed from ${origDesc.summary} ("${origDesc.untrustedTitle.text}")`;
  }
  return `Changed from ${origDesc.summary}`;
}

/** Translate a `previewPatchEdits` response into an inline result state for the dialog. */
export function formatEditTestOutcome(
  preview: PatchPreviewResponse,
  editedActionId: string
): EditTestOutcome {
  const actionPolicy =
    preview.actionPolicies?.[editedActionId] ??
    preview.actions?.find((act) => act.id === editedActionId)?.policy;

  if (actionPolicy && actionPolicy.decision === "deny") {
    const reason = actionPolicy.reason.startsWith("Denied:")
      ? actionPolicy.reason
      : `Denied: ${actionPolicy.reason}`;
    return {
      kind: "denied",
      canApply: false,
      headline: reason,
    };
  }

  const introducesCount = preview.verification.introduces.length;
  if (introducesCount > 0) {
    const beforeIds = new Set(preview.before.violations.map((v) => v.id));
    const descriptions = preview.after.violations
      .filter((v) => !beforeIds.has(v.id))
      .map((v) => v.title.trim())
      .filter((t) => t.length > 0);
    const plainDescription =
      descriptions.length > 0 ? descriptions.join("; ") : "Overlaps or violates a schedule check";
    return {
      kind: "introduces",
      canApply: false,
      count: introducesCount,
      descriptions,
      headline: `This change creates ${introducesCount} new ${introducesCount === 1 ? "problem" : "problems"}: ${plainDescription}`,
    };
  }

  return {
    kind: "valid",
    canApply: true,
    headline: `Tested: fixes ${preview.verification.resolves.length}, creates 0 new problems. Score ${preview.verification.scoreBefore} to ${preview.verification.scoreAfter}`,
  };
}
