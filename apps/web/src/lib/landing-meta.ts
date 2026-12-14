export const LANDING_STATUS_STRIP =
  "Works today: sandbox with a sample week. In progress: live Google sync." as const;

export interface LandingResourceLink {
  label: string;
  href: string;
  external: boolean;
}

export const LANDING_RESOURCE_LINKS: readonly LandingResourceLink[] = [
  { label: "Open the Loom", href: "/app", external: false },
  { label: "Audit trail", href: "/app/audit", external: false },
  {
    label: "GitHub",
    href: "https://github.com/Pawanrudupa/Lifelint",
    external: true,
  },
  {
    label: "Docs",
    href: "https://github.com/Pawanrudupa/Lifelint/tree/main/docs",
    external: true,
  },
  {
    label: "Licence (MIT)",
    href: "https://github.com/Pawanrudupa/Lifelint/blob/main/LICENSE",
    external: true,
  },
  {
    label: "Photo credits",
    href: "https://github.com/Pawanrudupa/Lifelint/blob/main/CREDITS.md",
    external: true,
  },
] as const;

export type CapabilityStatus = "works" | "planned";

export interface LandingCapability {
  id:
    | "sandbox_sample_week"
    | "live_google_sync"
    | "hosted_model_mode"
    | "local_model_mode"
    | "heuristics_only_mode"
    | "body_encryption_retention"
    | "local_passcode_lock"
    | "other_services_later";
  label: string;
  status: CapabilityStatus;
  summary: string;
  sourceDoc: "09_REAL_INTEGRATIONS.md" | "12_PLAN_V3_REMAINING.md";
}

export const LANDING_CAPABILITIES = {
  sandbox_sample_week: {
    id: "sandbox_sample_week",
    label: "Sandbox sample week",
    status: "works",
    summary:
      "Today Lifelint runs on a sample week. Nothing from your real accounts is connected yet.",
    sourceDoc: "12_PLAN_V3_REMAINING.md",
  },
  live_google_sync: {
    id: "live_google_sync",
    label: "Live Google sync",
    status: "planned",
    summary: "Planned: Google Calendar and Gmail connections start read-only by default.",
    sourceDoc: "09_REAL_INTEGRATIONS.md",
  },
  hosted_model_mode: {
    id: "hosted_model_mode",
    label: "Hosted model",
    status: "planned",
    summary:
      "Planned: only message text that passes your filters leaves your computer to the provider you configure, after redaction of one-time codes, card numbers, and phone numbers.",
    sourceDoc: "09_REAL_INTEGRATIONS.md",
  },
  local_model_mode: {
    id: "local_model_mode",
    label: "Local model",
    status: "planned",
    summary:
      "Planned: your configured local model runs on your hardware, so message text stays on your machine.",
    sourceDoc: "09_REAL_INTEGRATIONS.md",
  },
  heuristics_only_mode: {
    id: "heuristics_only_mode",
    label: "Heuristics only",
    status: "planned",
    summary: "Planned: rule-based matching scans your messages with no language model at all.",
    sourceDoc: "09_REAL_INTEGRATIONS.md",
  },
  body_encryption_retention: {
    id: "body_encryption_retention",
    label: "Stored facts and body retention",
    status: "planned",
    summary:
      "Planned: once live sync arrives, extracted facts, short quotes (up to 160 characters), and message details stay local; message bodies are encrypted at rest and deleted after a retention period you set.",
    sourceDoc: "09_REAL_INTEGRATIONS.md",
  },
  local_passcode_lock: {
    id: "local_passcode_lock",
    label: "Local passcode",
    status: "planned",
    summary: "Planned: an optional local passcode protects access on shared machines.",
    sourceDoc: "12_PLAN_V3_REMAINING.md",
  },
  other_services_later: {
    id: "other_services_later",
    label: "Other mail and calendar services",
    status: "planned",
    summary:
      "Planned: additional mail and calendar providers will only be considered after Google sync ships; none are promised yet.",
    sourceDoc: "12_PLAN_V3_REMAINING.md",
  },
} as const satisfies Record<string, LandingCapability>;

export type LandingCapabilityId = keyof typeof LANDING_CAPABILITIES;

export function capabilityStatusTag(status: CapabilityStatus): "Works today" | "Planned" {
  return status === "works" ? "Works today" : "Planned";
}

export function deriveSectionCapabilityStatus(capabilityIds: readonly LandingCapabilityId[]): {
  status: CapabilityStatus;
  label: "Planned" | "Today: sample week" | "Works today";
} {
  if (capabilityIds.length === 0) {
    return { status: "works", label: "Today: sample week" };
  }
  const hasWorks = capabilityIds.some((id) => LANDING_CAPABILITIES[id].status === "works");
  const hasPlanned = capabilityIds.some((id) => LANDING_CAPABILITIES[id].status === "planned");
  if (!hasWorks) {
    return { status: "planned", label: "Planned" };
  }
  if (hasPlanned) {
    return { status: "works", label: "Today: sample week" };
  }
  return { status: "works", label: "Works today" };
}

export interface StoredLocalItemSpec {
  id: string;
  capabilityId: LandingCapabilityId;
  text: string;
}

export const PRIVACY_STORED_PLANNED_ITEMS: readonly StoredLocalItemSpec[] = [
  {
    id: "stored-facts",
    capabilityId: "body_encryption_retention",
    text: "Planned: extracted facts, short quotes (up to 160 characters), and message details stay local once live account sync arrives.",
  },
  {
    id: "body-retention",
    capabilityId: "body_encryption_retention",
    text: "Planned: message bodies are encrypted at rest and deleted after a retention period you choose.",
  },
  {
    id: "local-passcode",
    capabilityId: "local_passcode_lock",
    text: "Planned: an optional local passcode protects access when you share a computer.",
  },
] as const;

export interface PrivacyModeSpec {
  id: "hosted" | "local" | "heuristics";
  capabilityId: LandingCapabilityId;
  title: string;
  shortDestination: string;
  detail: string;
}

export const PRIVACY_MODES: readonly PrivacyModeSpec[] = [
  {
    id: "hosted",
    capabilityId: "hosted_model_mode",
    title: LANDING_CAPABILITIES.hosted_model_mode.label,
    shortDestination: "Configured provider (after local redaction)",
    detail: LANDING_CAPABILITIES.hosted_model_mode.summary,
  },
  {
    id: "local",
    capabilityId: "local_model_mode",
    title: LANDING_CAPABILITIES.local_model_mode.label,
    shortDestination: "Local model runtime on your computer",
    detail: LANDING_CAPABILITIES.local_model_mode.summary,
  },
  {
    id: "heuristics",
    capabilityId: "heuristics_only_mode",
    title: LANDING_CAPABILITIES.heuristics_only_mode.label,
    shortDestination: "Pattern rules on your computer only",
    detail: LANDING_CAPABILITIES.heuristics_only_mode.summary,
  },
] as const;

export interface ComparisonRow {
  id: string;
  capability: string;
  capabilityId?: LandingCapabilityId;
  reminderApps: string;
  generalAssistants: string;
  lifelint: string;
}

export const COMPARISON_ROWS: readonly ComparisonRow[] = [
  {
    id: "cross-check-promises",
    capability: "Checks your promises against your calendar",
    capabilityId: "sandbox_sample_week",
    reminderApps: "No — usually tracks lists of tasks separately from open calendar hours.",
    generalAssistants:
      "Often reads calendar entries when asked, though promises in mail usually stay untracked.",
    lifelint:
      "Works today (Sandbox sample week) — connects promises found in mail to open hours on your week.",
  },
  {
    id: "reviewable-fix",
    capability: "Shows each change as a fix you review first",
    capabilityId: "sandbox_sample_week",
    reminderApps: "Usually edits one reminder at a time without checking the whole week.",
    generalAssistants:
      "Often runs a quick edit or chat summary without checking a shadow copy for new overlaps.",
    lifelint:
      "Works today — tests each fix on a copy of your week and flags new overlaps before you review it.",
  },
  {
    id: "undo-coverage",
    capability: "Undo",
    capabilityId: "sandbox_sample_week",
    reminderApps: "Usually limited to restoring deleted items or editing times back by hand.",
    generalAssistants: "Often unavailable once a tool call edits an event or sends a reply.",
    lifelint:
      "Undo covers calendar changes; outgoing mail pauses 20 seconds by default and cannot be recalled after that.",
  },
  {
    id: "approval-before-send",
    capability: "Sends mail only after you approve",
    capabilityId: "sandbox_sample_week",
    reminderApps: "Usually does not draft or send email.",
    generalAssistants: "Often sends directly after a confirmation prompt or background rule.",
    lifelint:
      "Requires explicit approval first, then pauses 20 seconds by default so you can cancel before delivery.",
  },
  {
    id: "real-accounts",
    capability: "Works with your real mail and calendar",
    capabilityId: "live_google_sync",
    reminderApps: "Usually connects to your phone calendar or task list.",
    generalAssistants: "Often connects to real mail and calendar accounts after OAuth consent.",
    lifelint:
      "Not yet (Planned) — today it runs on a sample week while read-only Google sync is built.",
  },
] as const;

export interface FaqItem {
  id: string;
  question: string;
  capabilityIds: readonly LandingCapabilityId[];
  showQuestionTag?: boolean;
  answer: string;
  includeRepoLinks?: boolean;
}

export const FAQ_ITEMS: readonly FaqItem[] = [
  {
    id: "data-safe-today",
    question: "Is my data safe?",
    capabilityIds: ["sandbox_sample_week", "body_encryption_retention", "local_passcode_lock"],
    showQuestionTag: false,
    answer:
      "Today Lifelint only runs on a sample week; nothing from your real accounts is connected yet. Planned safeguards for when live accounts arrive: extracted facts, short quotes (up to 160 characters), and message details stay local (Planned), message bodies are encrypted at rest and deleted after a retention period you set (Planned), and an optional local passcode locks shared machines (Planned).",
  },
  {
    id: "send-by-itself",
    question: "Does it send email by itself?",
    capabilityIds: ["sandbox_sample_week", "live_google_sync"],
    showQuestionTag: false,
    answer:
      "No. Today, sends are simulated in the sandbox and no real message is sent. With live mail (Planned), outgoing email requires your approval on the fix first and then waits 20 seconds by default so you can cancel before delivery. Once that pause ends, a sent message cannot be recalled.",
  },
  {
    id: "what-model-sees",
    question: "What does the model see?",
    capabilityIds: ["hosted_model_mode", "local_model_mode"],
    answer:
      "Planned modes split this clearly: in Hosted model mode (Planned), only message text that passes your filters leaves your computer to your chosen provider, after local redaction strips one-time codes, card numbers, and phone numbers. In Local model mode (Planned), text stays on your machine.",
  },
  {
    id: "without-a-model",
    question: "Can I use it without a model?",
    capabilityIds: ["heuristics_only_mode"],
    answer:
      "Yes — a Planned Heuristics only mode runs rule-based matching locally with no language model at all. Today in sandbox mode, checks run locally with fixed sample rules and no external model calls.",
  },
  {
    id: "open-source",
    question: "Is it open source?",
    capabilityIds: ["sandbox_sample_week"],
    answer:
      "Yes. All code, safety policies, and automated checks live in the public repository under the MIT licence.",
    includeRepoLinks: true,
  },
  {
    id: "which-services",
    question: "Which mail and calendar services work with Lifelint?",
    capabilityIds: ["live_google_sync", "other_services_later"],
    answer:
      "Live account sync is Planned: Google Calendar and Gmail are first (read-only by default). Other mail and calendar providers may follow later, with no timeline promised today.",
  },
  {
    id: "makes-a-mistake",
    question: "What if it makes a mistake?",
    capabilityIds: ["sandbox_sample_week"],
    answer:
      "Nothing changes without your review: every suggested fix is tested on a copy of your week, recorded in the audit trail, and calendar edits can be undone with Undo. Outgoing mail can be stopped during the 20 seconds by default settle window.",
  },
  {
    id: "different-from-reminders",
    question: "How is it different from a reminder app?",
    capabilityIds: ["sandbox_sample_week"],
    answer:
      "Reminder apps store tasks on a list; Lifelint cross-checks promises from messages against your open calendar hours, spots overlapping obligations, tests proposed time blocks on a copy of your week, and provides Undo for calendar changes.",
  },
] as const;
