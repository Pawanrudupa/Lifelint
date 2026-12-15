"use client";

import React, { useEffect, useId, useMemo, useRef, useState } from "react";
import clsx from "clsx";
import type { EditableFields, PatchAction } from "@contracts/types";
import { SnagKnotMark } from "@/components/RisoIllustrations";
import { Button } from "@/components/ui/Button";
import { toUserErrorMessage, type SampledPatchPreviewResponse } from "@/lib/api";
import { DISPLAY_TZ, formatTimeHHMM, getZonedParts } from "@/lib/loom-layout";
import {
  BODY_MAX_LENGTH,
  FIFTEEN_MINUTE_TIMES,
  SUBJECT_MAX_LENGTH,
  TITLE_MAX_LENGTH,
  extractActionFormState,
  formatEditTestOutcome,
  validateActionEditForm,
  type ActionEditFormState,
  type EditTestOutcome,
} from "@/lib/patch-edits";

interface ActionEditDialogProps {
  patchId: string;
  action: PatchAction;
  existingPatchEdits: Readonly<Record<string, EditableFields>>;
  peopleById?: Readonly<Record<string, string>>;
  timeZone?: string;
  returnFocusEl: HTMLElement | null;
  onTestEdits: (
    patchId: string,
    edits: Record<string, EditableFields>
  ) => Promise<SampledPatchPreviewResponse>;
  onApply: (actionId: string, fields: EditableFields, preview: SampledPatchPreviewResponse) => void;
  onClose: () => void;
}

const TOOL_HEADING: Record<string, string> = {
  calendar_create_event: "Schedule block",
  calendar_move_event: "Move calendar event",
  calendar_create_reminder: "Reminder time",
  mail_create_draft: "Reply draft",
};

function formatDisplaySlot(iso: string, timeZone: string): string {
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return iso;
  const parts = getZonedParts(ms, timeZone);
  return `${parts.weekdayShort} ${parts.day} ${parts.monthShort}, ${formatTimeHHMM(ms, timeZone)}`;
}

function getFocusableElements(root: HTMLElement): HTMLElement[] {
  const nodes = root.querySelectorAll<HTMLElement>(
    'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])'
  );
  return Array.from(nodes).filter((el) => {
    const style = window.getComputedStyle(el);
    return style.display !== "none" && style.visibility !== "hidden";
  });
}

export function ActionEditDialog({
  patchId,
  action,
  existingPatchEdits,
  peopleById,
  timeZone = DISPLAY_TZ,
  returnFocusEl,
  onTestEdits,
  onApply,
  onClose,
}: ActionEditDialogProps) {
  const titleId = useId();
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const firstInputRef = useRef<HTMLInputElement | HTMLSelectElement | null>(null);
  const reqSeqRef = useRef(0);

  const appliedForAction = existingPatchEdits[action.id];
  const [form, setForm] = useState<ActionEditFormState>(() =>
    extractActionFormState(action, appliedForAction, timeZone)
  );
  const [showValidation, setShowValidation] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testError, setTestError] = useState<string | null>(null);
  const [unchangedHint, setUnchangedHint] = useState<string | null>(null);
  const [testedPreview, setTestedPreview] = useState<SampledPatchPreviewResponse | null>(null);
  const [testOutcome, setTestOutcome] = useState<EditTestOutcome | null>(null);

  const validation = useMemo(
    () => validateActionEditForm(action, form, timeZone),
    [action, form, timeZone]
  );

  const combinedPatchEdits = useMemo(() => {
    const next: Record<string, EditableFields> = { ...existingPatchEdits };
    if (Object.keys(validation.edits).length > 0) {
      next[action.id] = validation.edits;
    } else {
      delete next[action.id];
    }
    return next;
  }, [action.id, existingPatchEdits, validation.edits]);

  useEffect(() => {
    const raf = window.requestAnimationFrame(() => {
      if (firstInputRef.current) {
        firstInputRef.current.focus({ preventScroll: true });
      } else {
        dialogRef.current?.focus({ preventScroll: true });
      }
    });
    return () => {
      window.cancelAnimationFrame(raf);
      if (returnFocusEl && document.body.contains(returnFocusEl)) {
        window.requestAnimationFrame(() => {
          returnFocusEl.focus({ preventScroll: true });
        });
      }
    };
  }, [returnFocusEl]);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      const root = dialogRef.current;
      if (!root) return;

      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        reqSeqRef.current += 1;
        onClose();
        return;
      }

      if (e.key === "Tab") {
        const focusable = getFocusableElements(root);
        if (focusable.length === 0) {
          e.preventDefault();
          return;
        }
        const first = focusable[0]!;
        const last = focusable[focusable.length - 1]!;
        const active = document.activeElement as HTMLElement | null;

        if (e.shiftKey) {
          if (!active || !root.contains(active) || active === first) {
            e.preventDefault();
            last.focus();
          }
        } else if (!active || !root.contains(active) || active === last) {
          e.preventDefault();
          first.focus();
        }
      }
    }

    document.addEventListener("keydown", onKeyDown, true);
    return () => document.removeEventListener("keydown", onKeyDown, true);
  }, [onClose]);

  function updateForm(updater: (prev: ActionEditFormState) => ActionEditFormState) {
    reqSeqRef.current += 1;
    setForm(updater);
    setShowValidation(true);
    setTesting(false);
    setTestedPreview(null);
    setTestOutcome(null);
    setTestError(null);
    setUnchangedHint(null);
  }

  function handleResetToOriginal() {
    reqSeqRef.current += 1;
    setForm(extractActionFormState(action));
    setShowValidation(false);
    setTesting(false);
    setTestedPreview(null);
    setTestOutcome(null);
    setTestError(null);
    setUnchangedHint(null);
  }

  async function handleTestChange() {
    setShowValidation(true);
    setTestError(null);
    setUnchangedHint(null);

    if (!validation.valid) {
      setTestedPreview(null);
      setTestOutcome(null);
      return;
    }

    if (Object.keys(combinedPatchEdits).length === 0) {
      setTestedPreview(null);
      setTestOutcome(null);
      setUnchangedHint("Change at least one field above before testing.");
      return;
    }

    const seq = ++reqSeqRef.current;
    setTesting(true);
    setTestedPreview(null);
    setTestOutcome(null);
    try {
      const result = await onTestEdits(patchId, combinedPatchEdits);
      if (reqSeqRef.current !== seq) return;
      const outcome = formatEditTestOutcome(result, action.id);
      setTesting(false);
      setTestedPreview(result);
      setTestOutcome(outcome);
    } catch (err) {
      if (reqSeqRef.current !== seq) return;
      setTesting(false);
      setTestedPreview(null);
      setTestOutcome(null);
      setTestError(toUserErrorMessage(err));
    }
  }

  function handleApplyChange() {
    if (!testedPreview || !testOutcome?.canApply || !validation.valid) {
      return;
    }
    onApply(action.id, validation.edits, testedPreview);
  }

  const canApply = Boolean(testedPreview && testOutcome?.canApply && validation.valid && !testing);
  const recipientId = typeof action.args.to_person_id === "string" ? action.args.to_person_id : "";
  const recipientLabel = (recipientId && peopleById?.[recipientId]?.trim()) || "a trusted contact";
  const originalReminderTitle =
    typeof action.args.title === "string" ? action.args.title.trim() : "";

  const startOptions = useMemo(() => {
    if (!form.startTime || FIFTEEN_MINUTE_TIMES.includes(form.startTime)) {
      return FIFTEEN_MINUTE_TIMES;
    }
    return [form.startTime, ...FIFTEEN_MINUTE_TIMES];
  }, [form.startTime]);

  const endOptions = useMemo(() => {
    if (!form.endTime || FIFTEEN_MINUTE_TIMES.includes(form.endTime)) {
      return FIFTEEN_MINUTE_TIMES;
    }
    return [form.endTime, ...FIFTEEN_MINUTE_TIMES];
  }, [form.endTime]);

  return (
    <div
      data-testid="action-edit-backdrop"
      className="fixed inset-0 z-50 flex items-end justify-center bg-ink/45 p-0 sm:items-center sm:p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) {
          reqSeqRef.current += 1;
          onClose();
        }
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        data-testid="action-edit-dialog"
        className="flex h-[100dvh] w-full flex-col overflow-hidden bg-paper text-ink shadow-print outline-none sm:h-auto sm:max-h-[90vh] sm:max-w-xl sm:rounded-2xl sm:border-2 sm:border-ink"
      >
        <div className="flex shrink-0 items-start justify-between gap-3 border-b-2 border-ink bg-cotton px-4 py-3.5 sm:px-6">
          <div>
            <span className="font-mono text-xs font-semibold uppercase tracking-wide text-apricot-deep">
              Step {action.seq} · {TOOL_HEADING[action.tool] ?? "Step details"}
            </span>
            <h2
              id={titleId}
              className="mt-0.5 font-serif text-xl leading-snug text-ink sm:text-2xl"
            >
              Edit step {action.seq}
            </h2>
          </div>
          <Button type="button" tone="paper" size="sm" onClick={onClose}>
            Close
          </Button>
        </div>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-4 sm:px-6">
          {action.tool === "calendar_create_event" ? (
            <>
              <div>
                <div className="flex items-baseline justify-between gap-2">
                  <label htmlFor="edit-event-title" className="text-[15px] font-semibold text-ink">
                    Title
                  </label>
                  <span
                    className={clsx(
                      "font-mono text-xs",
                      form.title.length > TITLE_MAX_LENGTH
                        ? "font-semibold text-snag"
                        : "text-ink/75"
                    )}
                  >
                    {form.title.length} / {TITLE_MAX_LENGTH}
                  </span>
                </div>
                <input
                  id="edit-event-title"
                  ref={(node) => {
                    firstInputRef.current = node;
                  }}
                  type="text"
                  value={form.title}
                  onChange={(e) => updateForm((prev) => ({ ...prev, title: e.target.value }))}
                  aria-invalid={Boolean(showValidation && validation.errors.title)}
                  aria-describedby={
                    showValidation && validation.errors.title
                      ? "edit-event-title-hint edit-event-title-error"
                      : "edit-event-title-hint"
                  }
                  className="mt-1.5 w-full rounded-lg border-2 border-ink bg-paper px-3 py-2 text-[15px] text-ink"
                />
                <p id="edit-event-title-hint" className="mt-1 font-mono text-xs text-ink/75">
                  1 to {TITLE_MAX_LENGTH} characters, single line.
                </p>
                {showValidation && validation.errors.title ? (
                  <p
                    id="edit-event-title-error"
                    data-testid="edit-error-title"
                    role="alert"
                    className="mt-1 text-[15px] font-semibold text-snag"
                  >
                    {validation.errors.title}
                  </p>
                ) : null}
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div>
                  <label htmlFor="edit-event-date" className="text-[15px] font-semibold text-ink">
                    Date
                  </label>
                  <input
                    id="edit-event-date"
                    type="date"
                    value={form.date}
                    onChange={(e) => updateForm((prev) => ({ ...prev, date: e.target.value }))}
                    aria-invalid={Boolean(showValidation && validation.errors.date)}
                    aria-describedby={
                      showValidation && validation.errors.date
                        ? "edit-event-date-hint edit-event-date-error"
                        : "edit-event-date-hint"
                    }
                    className="mt-1.5 w-full rounded-lg border-2 border-ink bg-paper px-3 py-2 text-[15px] text-ink"
                  />
                  <p id="edit-event-date-hint" className="mt-1 font-mono text-xs text-ink/75">
                    {timeZone}
                  </p>
                  {showValidation && validation.errors.date ? (
                    <p
                      id="edit-event-date-error"
                      data-testid="edit-error-date"
                      role="alert"
                      className="mt-1 text-[15px] font-semibold text-snag"
                    >
                      {validation.errors.date}
                    </p>
                  ) : null}
                </div>

                <div>
                  <label htmlFor="edit-event-start" className="text-[15px] font-semibold text-ink">
                    Start time
                  </label>
                  <select
                    id="edit-event-start"
                    value={form.startTime}
                    onChange={(e) => updateForm((prev) => ({ ...prev, startTime: e.target.value }))}
                    aria-invalid={Boolean(showValidation && validation.errors.startTime)}
                    aria-describedby={
                      showValidation && validation.errors.startTime
                        ? "edit-event-start-hint edit-event-start-error"
                        : "edit-event-start-hint"
                    }
                    className="mt-1.5 w-full rounded-lg border-2 border-ink bg-paper px-3 py-2 text-[15px] text-ink"
                  >
                    {startOptions.map((slot) => (
                      <option key={slot} value={slot}>
                        {slot}
                      </option>
                    ))}
                  </select>
                  <p id="edit-event-start-hint" className="mt-1 font-mono text-xs text-ink/75">
                    15-minute steps
                  </p>
                  {showValidation && validation.errors.startTime ? (
                    <p
                      id="edit-event-start-error"
                      data-testid="edit-error-startTime"
                      role="alert"
                      className="mt-1 text-[15px] font-semibold text-snag"
                    >
                      {validation.errors.startTime}
                    </p>
                  ) : null}
                </div>

                <div>
                  <label htmlFor="edit-event-end" className="text-[15px] font-semibold text-ink">
                    End time
                  </label>
                  <select
                    id="edit-event-end"
                    value={form.endTime}
                    onChange={(e) => updateForm((prev) => ({ ...prev, endTime: e.target.value }))}
                    aria-invalid={Boolean(showValidation && validation.errors.endTime)}
                    aria-describedby={
                      showValidation && validation.errors.endTime
                        ? "edit-event-end-hint edit-event-end-error"
                        : "edit-event-end-hint"
                    }
                    className="mt-1.5 w-full rounded-lg border-2 border-ink bg-paper px-3 py-2 text-[15px] text-ink"
                  >
                    {endOptions.map((slot) => (
                      <option key={slot} value={slot}>
                        {slot}
                      </option>
                    ))}
                  </select>
                  <p id="edit-event-end-hint" className="mt-1 font-mono text-xs text-ink/75">
                    15 min to 8 hr, same day
                  </p>
                  {showValidation && validation.errors.endTime ? (
                    <p
                      id="edit-event-end-error"
                      data-testid="edit-error-endTime"
                      role="alert"
                      className="mt-1 text-[15px] font-semibold text-snag"
                    >
                      {validation.errors.endTime}
                    </p>
                  ) : null}
                </div>
              </div>
            </>
          ) : null}

          {action.tool === "calendar_move_event" ? (
            <>
              <div className="rounded-lg border border-ink/25 bg-cotton px-3.5 py-2.5 text-[15px] text-ink">
                <p className="font-mono text-xs text-ink/75">Event stay rules</p>
                <p className="mt-0.5 text-[15px] text-ink">
                  Moving keeps the original duration and stays unchanged if you do not apply.
                </p>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="edit-move-date" className="text-[15px] font-semibold text-ink">
                    New date
                  </label>
                  <input
                    id="edit-move-date"
                    ref={(node) => {
                      firstInputRef.current = node;
                    }}
                    type="date"
                    value={form.date}
                    onChange={(e) => updateForm((prev) => ({ ...prev, date: e.target.value }))}
                    aria-invalid={Boolean(showValidation && validation.errors.date)}
                    aria-describedby={
                      showValidation && validation.errors.date
                        ? "edit-move-date-hint edit-move-date-error"
                        : "edit-move-date-hint"
                    }
                    className="mt-1.5 w-full rounded-lg border-2 border-ink bg-paper px-3 py-2 text-[15px] text-ink"
                  />
                  <p id="edit-move-date-hint" className="mt-1 font-mono text-xs text-ink/75">
                    {timeZone}
                  </p>
                  {showValidation && validation.errors.date ? (
                    <p
                      id="edit-move-date-error"
                      data-testid="edit-error-date"
                      role="alert"
                      className="mt-1 text-[15px] font-semibold text-snag"
                    >
                      {validation.errors.date}
                    </p>
                  ) : null}
                </div>

                <div>
                  <label htmlFor="edit-move-start" className="text-[15px] font-semibold text-ink">
                    New start time
                  </label>
                  <select
                    id="edit-move-start"
                    value={form.startTime}
                    onChange={(e) => updateForm((prev) => ({ ...prev, startTime: e.target.value }))}
                    aria-invalid={Boolean(showValidation && validation.errors.startTime)}
                    aria-describedby={
                      showValidation && validation.errors.startTime
                        ? "edit-move-start-hint edit-move-start-error"
                        : "edit-move-start-hint"
                    }
                    className="mt-1.5 w-full rounded-lg border-2 border-ink bg-paper px-3 py-2 text-[15px] text-ink"
                  >
                    {startOptions.map((slot) => (
                      <option key={slot} value={slot}>
                        {slot}
                      </option>
                    ))}
                  </select>
                  <p id="edit-move-start-hint" className="mt-1 font-mono text-xs text-ink/75">
                    15-minute steps
                  </p>
                  {showValidation && validation.errors.startTime ? (
                    <p
                      id="edit-move-start-error"
                      data-testid="edit-error-startTime"
                      role="alert"
                      className="mt-1 text-[15px] font-semibold text-snag"
                    >
                      {validation.errors.startTime}
                    </p>
                  ) : null}
                </div>
              </div>

              {validation.computedMoveEndIso ? (
                <p className="font-mono text-xs text-ink/80">
                  Updated end time: {formatDisplaySlot(validation.computedMoveEndIso, timeZone)}
                </p>
              ) : null}
            </>
          ) : null}

          {action.tool === "calendar_create_reminder" ? (
            <>
              {originalReminderTitle ? (
                <div className="rounded-lg border border-ink/25 bg-cotton px-3.5 py-2.5 text-[15px] text-ink">
                  <span className="font-mono text-xs text-ink/75">
                    Reminder taken from your email:
                  </span>
                  <p className="mt-0.5 text-[15px] font-medium text-ink">
                    <q>{originalReminderTitle}</q>
                  </p>
                </div>
              ) : null}

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="edit-reminder-date"
                    className="text-[15px] font-semibold text-ink"
                  >
                    Reminder date
                  </label>
                  <input
                    id="edit-reminder-date"
                    ref={(node) => {
                      firstInputRef.current = node;
                    }}
                    type="date"
                    value={form.date}
                    onChange={(e) => updateForm((prev) => ({ ...prev, date: e.target.value }))}
                    aria-invalid={Boolean(showValidation && validation.errors.date)}
                    aria-describedby={
                      showValidation && validation.errors.date
                        ? "edit-reminder-date-hint edit-reminder-date-error"
                        : "edit-reminder-date-hint"
                    }
                    className="mt-1.5 w-full rounded-lg border-2 border-ink bg-paper px-3 py-2 text-[15px] text-ink"
                  />
                  <p id="edit-reminder-date-hint" className="mt-1 font-mono text-xs text-ink/75">
                    {timeZone}
                  </p>
                  {showValidation && validation.errors.date ? (
                    <p
                      id="edit-reminder-date-error"
                      data-testid="edit-error-date"
                      role="alert"
                      className="mt-1 text-[15px] font-semibold text-snag"
                    >
                      {validation.errors.date}
                    </p>
                  ) : null}
                </div>

                <div>
                  <label
                    htmlFor="edit-reminder-time"
                    className="text-[15px] font-semibold text-ink"
                  >
                    Reminder time
                  </label>
                  <select
                    id="edit-reminder-time"
                    value={form.startTime}
                    onChange={(e) => updateForm((prev) => ({ ...prev, startTime: e.target.value }))}
                    aria-invalid={Boolean(showValidation && validation.errors.startTime)}
                    aria-describedby={
                      showValidation && validation.errors.startTime
                        ? "edit-reminder-time-hint edit-reminder-time-error"
                        : "edit-reminder-time-hint"
                    }
                    className="mt-1.5 w-full rounded-lg border-2 border-ink bg-paper px-3 py-2 text-[15px] text-ink"
                  >
                    {startOptions.map((slot) => (
                      <option key={slot} value={slot}>
                        {slot}
                      </option>
                    ))}
                  </select>
                  <p id="edit-reminder-time-hint" className="mt-1 font-mono text-xs text-ink/75">
                    15-minute steps
                  </p>
                  {showValidation && validation.errors.startTime ? (
                    <p
                      id="edit-reminder-time-error"
                      data-testid="edit-error-startTime"
                      role="alert"
                      className="mt-1 text-[15px] font-semibold text-snag"
                    >
                      {validation.errors.startTime}
                    </p>
                  ) : null}
                </div>
              </div>
            </>
          ) : null}

          {action.tool === "mail_create_draft" ? (
            <>
              <div className="rounded-lg border border-ink/25 bg-cotton px-3.5 py-2.5 text-[15px] text-ink">
                <p className="font-mono text-xs text-ink/75">Recipient (locked)</p>
                <p className="mt-0.5 text-[15px] font-medium text-ink">
                  To: {recipientLabel} · Draft only, nothing is sent.
                </p>
              </div>

              <div>
                <div className="flex items-baseline justify-between gap-2">
                  <label
                    htmlFor="edit-draft-subject"
                    className="text-[15px] font-semibold text-ink"
                  >
                    Subject
                  </label>
                  <span
                    className={clsx(
                      "font-mono text-xs",
                      form.subject.length > SUBJECT_MAX_LENGTH
                        ? "font-semibold text-snag"
                        : "text-ink/75"
                    )}
                  >
                    {form.subject.length} / {SUBJECT_MAX_LENGTH}
                  </span>
                </div>
                <input
                  id="edit-draft-subject"
                  ref={(node) => {
                    firstInputRef.current = node;
                  }}
                  type="text"
                  value={form.subject}
                  onChange={(e) => updateForm((prev) => ({ ...prev, subject: e.target.value }))}
                  aria-invalid={Boolean(showValidation && validation.errors.subject)}
                  aria-describedby={
                    showValidation && validation.errors.subject
                      ? "edit-draft-subject-hint edit-draft-subject-error"
                      : "edit-draft-subject-hint"
                  }
                  className="mt-1.5 w-full rounded-lg border-2 border-ink bg-paper px-3 py-2 text-[15px] text-ink"
                />
                <p id="edit-draft-subject-hint" className="mt-1 font-mono text-xs text-ink/75">
                  1 to {SUBJECT_MAX_LENGTH} characters, single line.
                </p>
                {showValidation && validation.errors.subject ? (
                  <p
                    id="edit-draft-subject-error"
                    data-testid="edit-error-subject"
                    role="alert"
                    className="mt-1 text-[15px] font-semibold text-snag"
                  >
                    {validation.errors.subject}
                  </p>
                ) : null}
              </div>

              <div>
                <div className="flex items-baseline justify-between gap-2">
                  <label htmlFor="edit-draft-body" className="text-[15px] font-semibold text-ink">
                    Draft message
                  </label>
                  <span
                    className={clsx(
                      "font-mono text-xs",
                      form.body.length > BODY_MAX_LENGTH ? "font-semibold text-snag" : "text-ink/75"
                    )}
                  >
                    {form.body.length} / {BODY_MAX_LENGTH}
                  </span>
                </div>
                <textarea
                  id="edit-draft-body"
                  rows={5}
                  value={form.body}
                  onChange={(e) => updateForm((prev) => ({ ...prev, body: e.target.value }))}
                  aria-invalid={Boolean(showValidation && validation.errors.body)}
                  aria-describedby={
                    showValidation && validation.errors.body
                      ? "edit-draft-body-hint edit-draft-body-error"
                      : "edit-draft-body-hint"
                  }
                  className="mt-1.5 w-full rounded-lg border-2 border-ink bg-paper px-3 py-2 text-[15px] leading-relaxed text-ink"
                />
                <p id="edit-draft-body-hint" className="mt-1 font-mono text-xs text-ink/75">
                  1 to {BODY_MAX_LENGTH} characters. Links and untrusted email addresses are
                  blocked.
                </p>
                {showValidation && validation.errors.body ? (
                  <p
                    id="edit-draft-body-error"
                    data-testid="edit-error-body"
                    role="alert"
                    className="mt-1 text-[15px] font-semibold text-snag"
                  >
                    {validation.errors.body}
                  </p>
                ) : null}
              </div>
            </>
          ) : null}

          <div aria-live="polite" data-testid="edit-test-status">
            {testing ? (
              <div
                data-testid="edit-test-result"
                className="rounded-lg border-2 border-ink bg-cotton px-3.5 py-2.5 text-[15px] font-medium text-ink"
              >
                Testing your change...
              </div>
            ) : testOutcome ? (
              testOutcome.kind === "valid" ? (
                <div
                  data-testid="edit-test-result"
                  className="flex items-start gap-2 rounded-lg border-2 border-healed bg-paper px-3.5 py-2.5 text-healed"
                >
                  <svg
                    viewBox="0 0 16 16"
                    className="mt-0.5 h-4 w-4 shrink-0 text-healed"
                    fill="none"
                    aria-hidden="true"
                  >
                    <path
                      d="M3.2 8.2 L6.4 11.4 L12.8 4.8"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                  <p className="text-[15px] font-semibold text-healed">{testOutcome.headline}</p>
                </div>
              ) : (
                <div
                  data-testid="edit-test-result"
                  className="flex items-start gap-2 rounded-lg border-2 border-snag bg-apricot-wash/60 px-3.5 py-2.5 text-snag"
                >
                  <SnagKnotMark className="mt-0.5 h-4 w-4 shrink-0" />
                  <p className="text-[15px] font-semibold text-snag">{testOutcome.headline}</p>
                </div>
              )
            ) : testError ? (
              <div
                data-testid="edit-test-result"
                className="flex items-start gap-2 rounded-lg border-2 border-snag bg-apricot-wash/60 px-3.5 py-2.5 text-snag"
              >
                <SnagKnotMark className="mt-0.5 h-4 w-4 shrink-0" />
                <p className="text-[15px] font-semibold text-snag">{testError}</p>
              </div>
            ) : unchangedHint ? (
              <p className="font-mono text-xs text-ink/80">{unchangedHint}</p>
            ) : null}
          </div>
        </div>

        <div
          data-testid="action-edit-footer"
          className="flex shrink-0 flex-wrap items-center justify-between gap-2.5 border-t-2 border-ink bg-cotton px-4 py-3 sm:px-6"
        >
          <Button
            type="button"
            tone="paper"
            size="sm"
            onClick={handleResetToOriginal}
            disabled={testing}
          >
            Reset to original
          </Button>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              tone="primary"
              size="sm"
              aria-busy={testing}
              disabled={testing}
              onClick={() => void handleTestChange()}
            >
              {testing ? "Testing..." : "Test this change"}
            </Button>
            <Button
              type="button"
              tone="paper"
              size="sm"
              data-testid="apply-action-edit-button"
              disabled={!canApply}
              onClick={handleApplyChange}
            >
              Apply change
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
