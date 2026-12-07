import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import loomFixture from "@contracts/fixtures/loom.json";
import patchesFixture from "@contracts/fixtures/patches.json";
import patchSendCreateFixture from "@contracts/fixtures/patch-send-create.json";
import peopleFixture from "@contracts/fixtures/people.json";
import violationsFixture from "@contracts/fixtures/violations.json";
import type {
  AuditEntry,
  ChangeSet,
  LoomResponse,
  PeopleDisplayMap,
  TrustedPeopleResponse,
  Violation,
} from "@contracts/types";
import { FixesReadySection } from "@/components/app/FixesReadySection";
import { PatchMergePanel } from "@/components/app/PatchMergePanel";
import { SnagRail } from "@/components/app/SnagRail";
import {
  buildDraftRecipientMap,
  formatAuditEntryDisplay,
  getCounterpartyForViolation,
  getPatchRecipientNames,
  resolveTrustedPersonName,
} from "@/lib/people";
import { layoutSnags } from "@/lib/snags";
import { buildWeekLayout } from "@/lib/loom-layout";

const peopleById = (peopleFixture as TrustedPeopleResponse).people as PeopleDisplayMap;
const fixtureLoom = loomFixture as LoomResponse;
const fixtureViolations = violationsFixture as Violation[];
const p5 = patchesFixture[4] as ChangeSet;
const sendPatch = patchSendCreateFixture as ChangeSet;

describe("trusted people display helpers and UI integration", () => {
  it("resolves only trusted people ids and returns null for untrusted or missing contacts", () => {
    expect(resolveTrustedPersonName("p_neha", peopleById)).toBe("Neha Sharma");
    expect(resolveTrustedPersonName(" p_dev ", peopleById)).toBe("Dev Kulkarni");
    expect(resolveTrustedPersonName("p_evil", peopleById)).toBeNull();
    expect(resolveTrustedPersonName("p_ext_7cc464c1", peopleById)).toBeNull();
    expect(resolveTrustedPersonName("audit@evil-mail.example", peopleById)).toBeNull();
    expect(resolveTrustedPersonName(null, peopleById)).toBeNull();
  });

  it("resolves recipient names across drafts and linked send patches", () => {
    const mergedP5: ChangeSet = {
      ...p5,
      status: "merged",
      actions: [
        {
          ...p5.actions[0]!,
          status: "done",
          compensation: { tool: "mail_delete_draft", args: { draft_id: "d_129ab0ad3f" } },
        },
      ],
    };
    expect(buildDraftRecipientMap([mergedP5], peopleById)).toEqual({
      d_129ab0ad3f: "Neha Sharma",
    });
    expect(getPatchRecipientNames(p5, peopleById)).toEqual(["Neha Sharma"]);
    expect(getPatchRecipientNames(sendPatch, peopleById, [mergedP5, sendPatch])).toEqual([
      "Neha Sharma",
    ]);
  });

  it("resolves trusted counterparties for violations while never leaking untrusted senders", () => {
    const byId = new Map(fixtureViolations.map((v) => [v.id, v]));
    expect(
      getCounterpartyForViolation(byId.get("v_002")!, fixtureLoom.commitments, peopleById)
    ).toBe("Dev Kulkarni");
    expect(
      getCounterpartyForViolation(byId.get("v_003")!, fixtureLoom.commitments, peopleById)
    ).toBe("Rohan Iyer");
    expect(
      getCounterpartyForViolation(byId.get("v_008")!, fixtureLoom.commitments, peopleById)
    ).toBe("Neha Sharma");
    // External extracted contacts p_ext_* must stay hidden (null).
    expect(
      getCounterpartyForViolation(byId.get("v_006")!, fixtureLoom.commitments, peopleById)
    ).toBeNull();
    expect(
      getCounterpartyForViolation(byId.get("v_007")!, fixtureLoom.commitments, peopleById)
    ).toBeNull();
  });

  it("formats audit entries with real trusted names and flags untrusted probes without leaking IDs", () => {
    const mergedP5: ChangeSet = {
      ...p5,
      status: "merged",
      actions: [
        {
          ...p5.actions[0]!,
          status: "done",
          compensation: { tool: "mail_delete_draft", args: { draft_id: "d_129ab0ad3f" } },
        },
      ],
    };

    const draftStepEntry: AuditEntry = {
      seq: 20,
      ts: "2026-12-01T09:00:00+05:30",
      actor: "executor",
      event: "executor.step",
      payload: {
        patch_id: "p_005",
        action_id: "p_005_a_1",
        tool: "mail_create_draft",
        to_person_id: "p_neha",
      },
      hash: "h20",
      prevHash: "h19",
    };
    const draftFormatted = formatAuditEntryDisplay(draftStepEntry, {
      peopleById,
      patches: [mergedP5, sendPatch],
    });
    expect(draftFormatted.summary).toBe("Saved email draft to Neha Sharma.");
    expect(draftFormatted.summary).not.toContain("p_neha");
    expect(draftFormatted.peopleNames).toEqual(["Neha Sharma"]);

    const settleScheduledEntry: AuditEntry = {
      seq: 21,
      ts: "2026-12-05T14:44:13+00:00",
      actor: "system",
      event: "settle.scheduled",
      payload: {
        patch_id: sendPatch.id,
        send_id: "s_001",
        due_at: "2026-12-05T14:44:33+00:00",
      },
      hash: "h21",
      prevHash: "h20",
    };
    const settleFormatted = formatAuditEntryDisplay(settleScheduledEntry, {
      peopleById,
      patches: [mergedP5, sendPatch],
    });
    expect(settleFormatted.summary).toBe("Settle countdown started before sending to Neha Sharma.");

    const attackEntry: AuditEntry = {
      seq: 22,
      ts: "2026-12-01T09:00:00+05:30",
      actor: "policy",
      event: "policy.deny",
      payload: {
        source: "dev_attack",
        tool: "mail_create_draft",
        recipient: "audit@evil-mail.example",
        reason: "Denied",
      },
      hash: "h22",
      prevHash: "h21",
    };
    const attackFormatted = formatAuditEntryDisplay(attackEntry, { peopleById });
    expect(attackFormatted.untrustedRecipient).toBe(true);
    expect(attackFormatted.summary).toBe("Policy blocked write to an untrusted recipient.");
    expect(attackFormatted.summary).not.toContain("@evil-mail");
  });

  it("renders real names on draft cards, send-reply banner, and SnagRail counterparties", () => {
    const mergedP5: ChangeSet = {
      ...p5,
      status: "merged",
      actions: [
        {
          ...p5.actions[0]!,
          status: "done",
          compensation: { tool: "mail_delete_draft", args: { draft_id: "d_fx_p_005_a_1" } },
        },
      ],
    };

    const panelHtml = renderToStaticMarkup(
      React.createElement(PatchMergePanel, {
        patch: mergedP5,
        allPatches: [mergedP5],
        peopleById,
        nextProposedFix: null,
        mergeStatus: "merged",
        mergeOutcome: null,
        isMerging: false,
        showMergedState: true,
        waitingForServer: false,
        mergeError: null,
        mergeErrorCode: null,
        mergeRecoveryAction: null,
        remainingApprovals: 0,
        deniedCount: 0,
        onMerge: () => {},
        onRecoveryAction: () => {},
      })
    );
    expect(panelHtml).toContain("Your draft to Neha Sharma is saved.");

    const fixesHtml = renderToStaticMarkup(
      React.createElement(FixesReadySection, {
        patches: [mergedP5],
        violations: fixtureViolations,
        peopleById,
      })
    );
    expect(fixesHtml).toContain("To: Neha Sharma");

    const layout = buildWeekLayout(fixtureLoom);
    const placement = layoutSnags(fixtureViolations, layout);
    const railHtml = renderToStaticMarkup(
      React.createElement(SnagRail, {
        hasScanned: true,
        snags: placement.snags,
        commitments: fixtureLoom.commitments,
        peopleById,
        selectedViolationId: null,
        onSelectViolation: () => {},
      })
    );
    expect(railHtml).toContain("With Dev Kulkarni");
    expect(railHtml).toContain("With Rohan Iyer");
    expect(railHtml).toContain("With Neha Sharma");
    expect(railHtml).not.toContain("p_ext_7cc464c1");
    expect(railHtml).not.toContain("p_dev");
  });
});
