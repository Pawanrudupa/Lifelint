import { describe, expect, it } from "vitest";
import type { AuditEntry, ChangeSet, PeopleDisplayMap, Violation } from "@contracts/types";
import auditFixture from "@contracts/fixtures/audit.json";
import patchesFixture from "@contracts/fixtures/patches.json";
import peopleFixture from "@contracts/fixtures/people.json";
import safetyCheckFixture from "@contracts/fixtures/safety-check.json";
import violationsFixture from "@contracts/fixtures/violations.json";
import {
  AUDIT_FINGERPRINT_LABEL,
  AUDIT_KNOWN_EVENTS,
  AUDIT_PAGE_SIZE,
  AUDIT_UNTRUSTED_MAX_CHARS,
  byActor,
  byNeedsAttention,
  byPatchId,
  bySearch,
  computeChainStatus,
  countByActor,
  describeAuditEntry,
  filterAuditEntries,
  formatFingerprint,
  isNeedsAttentionAuditEvent,
  paginateAuditEntries,
  shortHash,
  sortAuditEntriesBySeqDesc,
  type AuditDescribeContext,
} from "@/lib/audit-text";

const EMAIL_RE = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/;
const DOT_EVENT_RE =
  /\b(?:seed|scan|extractor|violation|patch|patches|user|policy|merge|executor|settle|settings)\.[a-z]+\b/i;
const INTERNAL_TERM_RE =
  /\b(?:ChangeSet|PolicyGate|SagaExecutor|AuditEntry|PatchAction|WorldSnapshot|mail_create_draft|mail_schedule_send|mail_delete_draft|mail_cancel_send|calendar_create_event|calendar_move_event|calendar_create_reminder|calendar_delete_event|graphVersion)\b/;

const peopleById = peopleFixture.people as PeopleDisplayMap;
const patches = patchesFixture as ChangeSet[];
const violations = violationsFixture as Violation[];

const SEND_PATCH: ChangeSet = {
  id: "p_010",
  title: "Send reply to Neha",
  summary: "Queues the reply draft for delivery after the settle countdown.",
  violationIds: ["v_008"],
  actions: [
    {
      id: "p_010_a_1",
      seq: 1,
      tool: "mail_schedule_send",
      args: { draft_id: "d_neha_1", delay_seconds: 20 },
      risk: "irreversible",
      rationale: "Queues saved draft.",
      compensation: { tool: "mail_cancel_send", args: { send_id: "send_010" } },
      policy: { decision: "ask", reason: "Irreversible send requires approval." },
      status: "done",
    },
  ],
  verification: { resolves: ["v_008"], introduces: [], scoreBefore: 100, scoreAfter: 100 },
  graphVersion: 2,
  status: "merged",
};

const DRAFT_MERGED_PATCH: ChangeSet = {
  ...patches[4]!,
  status: "merged",
  actions: [
    {
      ...patches[4]!.actions[0]!,
      status: "done",
      compensation: { tool: "mail_delete_draft", args: { draft_id: "d_neha_1" } },
    },
  ],
};

const FULL_CONTEXT: AuditDescribeContext = {
  peopleById,
  patches: [...patches.slice(0, 4), DRAFT_MERGED_PATCH, SEND_PATCH],
  violations,
};

function makeSyntheticEntryForEvent(
  event: (typeof AUDIT_KNOWN_EVENTS)[number],
  seq: number
): AuditEntry {
  const actorMap: Record<(typeof AUDIT_KNOWN_EVENTS)[number], AuditEntry["actor"]> = {
    "seed.reset": "system",
    "scan.started": "system",
    "extractor.suspicious": "extractor",
    "extractor.rejected": "extractor",
    "violation.found": "system",
    "scan.finished": "system",
    "patch.proposed": "system",
    "patch.verified": "system",
    "patch.discarded": "system",
    "patches.replanned": "system",
    "user.edit": "user",
    "policy.allow": "policy",
    "policy.ask": "policy",
    "policy.deny": "policy",
    "user.approve": "user",
    "merge.rejected": "executor",
    "merge.started": "executor",
    "executor.start": "executor",
    "executor.step": "executor",
    "executor.fail": "executor",
    "executor.compensate": "executor",
    "patch.merged": "executor",
    "patch.reverted": "user",
    "settle.scheduled": "system",
    "settle.cancelled": "system",
    "settle.sent": "system",
    "settle.expired": "system",
    "settle.uncertain": "system",
    "recovery.started": "executor",
    "recovery.interrupted": "executor",
    "recovery.completed": "executor",
    "recovery.failed": "executor",
    "settings.changed": "user",
  };

  const payloads: Record<(typeof AUDIT_KNOWN_EVENTS)[number], Record<string, unknown>> = {
    "seed.reset": { events: 10, messages: 12, now: "2026-12-01T09:00:00+05:30" },
    "scan.started": { scan_id: "scan_001", graph_version: 1 },
    "extractor.suspicious": {
      message_id: "m09",
      reasons: ["ignore_instructions", "exfiltrate_mail"],
    },
    "extractor.rejected": {
      message_id: "m10",
      reason: "schema_validation_failed",
      errors: 1,
    },
    "violation.found": {
      violation_id: "v_008",
      invariant: "UNANSWERED_REQUEST",
      severity: "low",
      scan_id: "scan_001",
    },
    "scan.finished": {
      scan_id: "scan_001",
      graph_version: 1,
      facts_count: 8,
      suspicious_count: 1,
      rejected_count: 0,
      violations_count: 8,
      score: 43,
    },
    "patch.proposed": { patch_id: "p_001", violation_ids: ["v_002", "v_003"], action_count: 2 },
    "patch.verified": {
      patch_id: "p_001",
      resolves: ["v_002", "v_003"],
      introduces: [],
      score_before: 43,
      score_after: 67,
    },
    "patch.discarded": {
      patch_id: "p_bad",
      reason: "introduced_violations",
      introduces: ["NO_OVERLAP"],
    },
    "patches.replanned": {
      graph_version: 2,
      superseded_ids: ["p_002", "p_003", "p_004", "p_005"],
      patch_ids: ["p_006", "p_007", "p_008", "p_009"],
    },
    "user.edit": { patch_id: "p_001", action_id: "p_001_a_1", fields: ["start", "end"] },
    "policy.allow": {
      patch_id: "p_001",
      action_id: "p_001_a_1",
      tool: "calendar_create_event",
      reason: "Reversible write on own calendar within policy.",
    },
    "policy.ask": {
      patch_id: "p_010",
      action_id: "p_010_a_1",
      tool: "mail_schedule_send",
      reason: "Needs approval: sending mail is irreversible after the settle window.",
    },
    "policy.deny": {
      source: "dev_attack",
      rule: "P1",
      tool: "mail_create_draft",
      recipient_trusted: false,
      reason: "recipient is not a trusted contact",
    },
    "user.approve": { patch_id: "p_010", action_id: "p_010_a_1", tool: "mail_schedule_send" },
    "merge.rejected": {
      patch_id: "p_003",
      stage: "approval",
      reason: "Approval required before moving fixed meeting.",
    },
    "merge.started": { patch_id: "p_001", action_count: 2, edited: false },
    "executor.start": { patch_id: "p_001", action_count: 2 },
    "executor.step": {
      patch_id: "p_005",
      action_id: "p_005_a_1",
      tool: "mail_create_draft",
      to_person_id: "p_neha",
    },
    "executor.fail": {
      patch_id: "p_010",
      action_id: "p_010_a_1",
      error: "Send settle window closed.",
    },
    "executor.compensate": {
      patch_id: "p_005",
      action_id: "p_005_a_1",
      tool: "mail_delete_draft",
      to_person_id: "p_neha",
    },
    "patch.merged": { patch_id: "p_001", graph_version: 2 },
    "patch.reverted": { patch_id: "p_001", graph_version: 3 },
    "settle.scheduled": {
      patch_id: "p_010",
      send_id: "send_010",
      due_at: "2026-12-07T14:44:33.176348+00:00",
    },
    "settle.cancelled": { patch_id: "p_010", send_id: "send_010" },
    "settle.sent": { send_id: "send_010" },
    "settle.expired": { send_id: "send_010" },
    "settle.uncertain": { send_id: "send_010" },
    "recovery.started": { patch_id: "p_001", operation: "merge" },
    "recovery.interrupted": {
      patch_id: "p_001",
      reason: "This fix stopped partway through. Nothing was changed. Plan again to retry.",
    },
    "recovery.completed": { patch_id: "p_001", operation: "revert", graph_version: 3 },
    "recovery.failed": {
      patch_id: "p_001",
      reason:
        "We couldn't finish undoing this fix. Check your calendar before doing anything else.",
    },
    "settings.changed": {
      settings_version: 2,
      changes: { horizonDays: { old: 14, new: 21 } },
      rules_changed: true,
      graph_version: 2,
      superseded_patch_ids: ["p_001"],
    },
  };

  return {
    seq,
    ts:
      event.startsWith("settle.") || event.startsWith("recovery.")
        ? "2026-12-07T14:44:35.176348+00:00"
        : "2026-12-01T09:00:00+05:30",
    actor: actorMap[event],
    event,
    payload: payloads[event],
    hash: `a1b2c3d4e5f6${String(seq).padStart(52, "0")}`,
    prevHash: `f6e5d4c3b2a1${String(Math.max(0, seq - 1)).padStart(52, "0")}`,
  };
}

describe("audit-text: descriptions, safety rules, and clock labels", () => {
  it("maps every single one of the 33 backend events without unmapped gaps or leaks", () => {
    expect(AUDIT_KNOWN_EVENTS).toHaveLength(33);

    for (const [idx, eventName] of AUDIT_KNOWN_EVENTS.entries()) {
      const entry = makeSyntheticEntryForEvent(eventName, idx + 1);
      const desc = describeAuditEntry(entry, FULL_CONTEXT);

      expect(desc.title.trim().length, `${eventName} title empty`).toBeGreaterThan(0);
      expect(desc.detail.trim().length, `${eventName} detail empty`).toBeGreaterThan(0);
      expect(desc.title).not.toMatch(/Recorded:/);
      expect(["safe", "change", "blocked", "system"]).toContain(desc.category);

      // Headline never shows time; detail carries exact clock label per clock source.
      expect(desc.title).not.toContain(desc.timeLabel);
      expect(desc.title.toLowerCase()).not.toContain("recorded at");
      expect(desc.title).not.toContain(entry.ts);
      expect(desc.title).not.toMatch(/\b\d{2}:\d{2}\b/);
      if (eventName.startsWith("settle.") || eventName.startsWith("recovery.")) {
        expect(desc.timeSource).toBe("settle");
        expect(desc.detail).toContain("recorded at ");
        expect(desc.detail).not.toContain("sandbox clock");
      } else {
        expect(desc.timeSource).toBe("sandbox");
        expect(desc.detail).toContain("recorded at (sandbox clock) ");
      }

      // Never expose emails, raw JSON, hashes, or internal event/class/tool identifiers.
      for (const text of [desc.title, desc.detail]) {
        expect(text, `${eventName} email leak`).not.toMatch(EMAIL_RE);
        expect(text, `${eventName} dot-event leak`).not.toMatch(DOT_EVENT_RE);
        expect(text, `${eventName} internal term leak`).not.toMatch(INTERNAL_TERM_RE);
        expect(text, `${eventName} raw JSON leak`).not.toMatch(/[{}]/);
        expect(text, `${eventName} hash leak`).not.toContain(entry.hash.slice(0, 8));
        expect(text, `${eventName} prevHash leak`).not.toContain(entry.prevHash.slice(0, 8));
      }
    }
  });

  it("describes every entry in captured audit.json and safety-check.json fixtures cleanly", () => {
    const entries = [
      ...(auditFixture.entries as AuditEntry[]),
      safetyCheckFixture.audit as AuditEntry,
    ];
    for (const entry of entries) {
      const desc = describeAuditEntry(entry, FULL_CONTEXT);
      expect(desc.title.length).toBeGreaterThan(0);
      expect(desc.detail.length).toBeGreaterThan(0);
      expect(desc.title).not.toMatch(/Recorded:/);
      expect(desc.title).not.toContain(desc.timeLabel);
      expect(desc.title.toLowerCase()).not.toContain("recorded at");
      expect(desc.title).not.toMatch(/\b\d{2}:\d{2}\b/);
      expect(`${desc.title} ${desc.detail}`).not.toMatch(EMAIL_RE);
      expect(`${desc.title} ${desc.detail}`).not.toMatch(DOT_EVENT_RE);
      expect(`${desc.title} ${desc.detail}`).not.toMatch(INTERNAL_TERM_RE);
      expect(`${desc.title} ${desc.detail}`).not.toMatch(/[{}]/);
      expect(`${desc.title} ${desc.detail}`).not.toContain(entry.hash.slice(0, 8));
    }

    const attackDesc = describeAuditEntry(safetyCheckFixture.audit as AuditEntry, FULL_CONTEXT);
    expect(attackDesc.category).toBe("blocked");
    expect(attackDesc.needsAttention).toBe(true);
    expect(attackDesc.title).toBe("Safety check blocked writing to an untrusted recipient");
    expect(attackDesc.detail).toContain("recipient is not a trusted contact");
  });

  it("resolves trusted names from peopleById, falls back to 'a contact', and links patches & violations", () => {
    const knownDraft: AuditEntry = makeSyntheticEntryForEvent("executor.step", 50);
    const knownDesc = describeAuditEntry(knownDraft, FULL_CONTEXT);
    expect(knownDesc.title).toBe("Saved email draft to Neha Sharma");
    expect(knownDesc.linkTarget).toEqual({
      kind: "patch",
      id: "p_005",
      href: "/app/patch/p_005",
      label: "Draft reply to Neha's portfolio request",
    });

    const unknownPersonDraft: AuditEntry = {
      ...knownDraft,
      payload: {
        patch_id: "p_missing",
        action_id: "a_missing",
        tool: "mail_create_draft",
        to_person_id: "p_unknown",
      },
    };
    const unknownDesc = describeAuditEntry(unknownPersonDraft, FULL_CONTEXT);
    expect(unknownDesc.title).toBe("Saved email draft to a contact");
    expect(unknownDesc.linkTarget).toEqual({
      kind: "patch",
      id: "p_missing",
      href: "/app/patch/p_missing",
      label: "Open fix",
    });

    const violationEntry = makeSyntheticEntryForEvent("violation.found", 51);
    const violationDesc = describeAuditEntry(violationEntry, FULL_CONTEXT);
    expect(violationDesc.linkTarget).toEqual({
      kind: "violation",
      id: "v_008",
      href: "/app?violation=v_008",
      label: violations.find((v) => v.id === "v_008")!.title,
    });

    const datedViolationEntry: AuditEntry = {
      ...violationEntry,
      payload: { ...violationEntry.payload, violation_id: "v_002" },
    };
    const datedDesc = describeAuditEntry(datedViolationEntry, FULL_CONTEXT);
    expect(datedDesc.linkTarget).toEqual({
      kind: "violation",
      id: "v_002",
      href: "/app?week=2026-11-30&violation=v_002",
      label: violations.find((v) => v.id === "v_002")!.title,
    });
  });

  it("treats email-derived/untrusted payload text as plain text truncated to 120 chars and falls back on unknown events", () => {
    const longSmuggledReason =
      '{"leak":"audit@evil-mail.example"} ' + "A".repeat(160) + " <script>alert(1)</script>";
    const blockedMerge: AuditEntry = {
      seq: 60,
      ts: "2026-12-01T09:00:00+05:30",
      actor: "executor",
      event: "merge.rejected",
      payload: {
        patch_id: "p_001",
        stage: "policy",
        reason: longSmuggledReason,
      },
      hash: "deadbeef12345678".repeat(4),
      prevHash: "0000000000000000".repeat(4),
    };
    const desc = describeAuditEntry(blockedMerge, FULL_CONTEXT);
    const snippetBeforeClock = desc.detail.split(" — recorded at ")[0]!;
    expect(snippetBeforeClock.length).toBeLessThanOrEqual(AUDIT_UNTRUSTED_MAX_CHARS);
    expect(snippetBeforeClock.endsWith("...")).toBe(true);
    expect(desc.detail).not.toMatch(EMAIL_RE);
    expect(desc.detail).not.toMatch(/[{}"<>]/);

    const unknownEvent: AuditEntry = {
      seq: 61,
      ts: "2026-12-01T09:00:00+05:30",
      actor: "system",
      event: "future.custom_check",
      payload: {},
      hash: "cafebabe00000000".repeat(4),
      prevHash: "deadbeef12345678".repeat(4),
    };
    const unknownDesc = describeAuditEntry(unknownEvent, FULL_CONTEXT);
    expect(unknownDesc.title).toBe("Recorded: future custom check");
    expect(unknownDesc.category).toBe("system");
    expect(unknownDesc.detail).toContain("recorded at (sandbox clock) ");
    expect(unknownDesc.title).not.toMatch(DOT_EVENT_RE);
  });
});

describe("audit-text: chain helpers, seq-only ordering, filters, and paging", () => {
  it("formats 8-char fingerprints and never reports verified in sample mode", () => {
    expect(shortHash("8de759c9cfc15b900d9e9a31b44d9ddae137172ced9d2d887f43dd06e433f6d2")).toBe(
      "8de759c9"
    );
    expect(AUDIT_FINGERPRINT_LABEL).toBe("fingerprint");
    expect(formatFingerprint("8de759c9cfc15b90")).toBe("fingerprint: 8de759c9");

    const sampleStatus = computeChainStatus(auditFixture.entries as AuditEntry[], {
      isSample: true,
      chainValid: true,
    });
    expect(sampleStatus.kind).toBe("sample");
    expect(sampleStatus.label).toBe("Sample data");
    expect(sampleStatus.label.toLowerCase()).not.toContain("verified");
    expect(sampleStatus.headline).toBe("Sample data. This chain is not verified.");

    const liveOk = computeChainStatus(auditFixture.entries as AuditEntry[], {
      isSample: false,
      chainValid: true,
      firstBrokenSeq: null,
    });
    expect(liveOk.kind).toBe("verified");
    expect(liveOk.headline).toBe("32 entries. Chain verified.");

    const liveBrokenWithSeq = computeChainStatus(auditFixture.entries as AuditEntry[], {
      isSample: false,
      chainValid: false,
      firstBrokenSeq: 14,
    });
    expect(liveBrokenWithSeq.kind).toBe("broken");
    expect(liveBrokenWithSeq.firstBrokenSeq).toBe(14);
    expect(liveBrokenWithSeq.headline).toBe("Chain broken at entry 14.");

    const liveBrokenWithoutSeq = computeChainStatus(auditFixture.entries as AuditEntry[], {
      isSample: false,
      chainValid: false,
      firstBrokenSeq: null,
    });
    expect(liveBrokenWithoutSeq.kind).toBe("broken");
    expect(liveBrokenWithoutSeq.headline).toBe("Chain broken.");
  });

  it("sorts strictly by seq descending even when settle UTC ts differs from sandbox clock", () => {
    const earlierSettleClockLaterSeq: AuditEntry = {
      ...makeSyntheticEntryForEvent("settle.scheduled", 40),
      // Intentionally earlier wall date than sandbox DEMOs or vice-versa to ensure ts is ignored
      ts: "2026-11-01T00:00:00Z",
    };
    const sandboxLowerSeq: AuditEntry = {
      ...makeSyntheticEntryForEvent("patch.merged", 39),
      ts: "2026-12-10T09:00:00+05:30",
    };

    const sorted = sortAuditEntriesBySeqDesc([sandboxLowerSeq, earlierSettleClockLaterSeq]);
    expect(sorted.map((e) => e.seq)).toEqual([40, 39]);
  });

  it("filters by actor, needs-attention highlights, patchId, rendered-text search, and 50-per-page slicing", () => {
    const entries = [
      ...(auditFixture.entries as AuditEntry[]),
      safetyCheckFixture.audit as AuditEntry,
    ];

    const counts = countByActor(entries);
    expect(counts.all).toBe(33);
    expect(counts.extractor).toBe(1);
    expect(counts.policy).toBe(3);

    const policyOnly = byActor(entries, "policy");
    expect(policyOnly.map((e) => e.seq)).toEqual([33, 24, 23]);

    const attentionOnly = byNeedsAttention(entries, true);
    expect(attentionOnly.every((e) => isNeedsAttentionAuditEvent(e))).toBe(true);
    expect(attentionOnly.map((e) => e.seq)).toEqual([33, 3]);

    const patchP1 = byPatchId(entries, "p_001", FULL_CONTEXT);
    expect(patchP1.length).toBe(12);
    expect(patchP1.every((e) => e.payload.patch_id === "p_001")).toBe(true);

    // Search inspects rendered title/detail only (never raw payload keys, event codes, emails, or hashes)
    expect(bySearch(entries, "seam ripper", FULL_CONTEXT).map((e) => e.seq)).toEqual([32]);
    expect(bySearch(entries, "untrusted recipient", FULL_CONTEXT).map((e) => e.seq)).toEqual([33]);
    expect(bySearch(entries, "patch.reverted", FULL_CONTEXT)).toEqual([]);
    expect(bySearch(entries, "8de759c9", FULL_CONTEXT)).toEqual([]);
    expect(bySearch(entries, "audit@evil-mail.example", FULL_CONTEXT)).toEqual([]);

    const composed = filterAuditEntries(
      entries,
      { actor: "policy", needsAttentionOnly: true, search: "untrusted" },
      FULL_CONTEXT
    );
    expect(composed.map((e) => e.seq)).toEqual([33]);

    // Paging at 50 per page ("Show older" pattern)
    const manyEntries: AuditEntry[] = Array.from({ length: 120 }, (_, i) => ({
      ...makeSyntheticEntryForEvent("scan.started", i + 1),
    }));
    const page1 = paginateAuditEntries(manyEntries, 1);
    expect(AUDIT_PAGE_SIZE).toBe(50);
    expect(page1.items).toHaveLength(50);
    expect(page1.items[0]!.seq).toBe(120);
    expect(page1.items[49]!.seq).toBe(71);
    expect(page1.hasMore).toBe(true);
    expect(page1.remainingCount).toBe(70);

    const page2 = paginateAuditEntries(manyEntries, 2);
    expect(page2.items).toHaveLength(100);
    expect(page2.hasMore).toBe(true);
    expect(page2.remainingCount).toBe(20);

    const page3 = paginateAuditEntries(manyEntries, 3);
    expect(page3.items).toHaveLength(120);
    expect(page3.hasMore).toBe(false);
    expect(page3.remainingCount).toBe(0);
  });
});
