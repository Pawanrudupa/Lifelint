"use client";

import React from "react";
import clsx from "clsx";
import type { PolicyResult, Risk } from "@contracts/types";
import { SnagKnotMark } from "@/components/RisoIllustrations";
import {
  describePolicy,
  describeRisk,
  type PatchPolicyIcon,
  type PatchRiskIcon,
  type PolicyDescription,
  type RiskDescription,
} from "@/lib/patch-text";

export type PatchIconKey = PatchRiskIcon | PatchPolicyIcon;

function EyeReadIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 16 16" className={className} fill="none" aria-hidden="true">
      <path
        d="M1.5 8C3.2 4.9 5.5 3.5 8 3.5C10.5 3.5 12.8 4.9 14.5 8C12.8 11.1 10.5 12.5 8 12.5C5.5 12.5 3.2 11.1 1.5 8Z"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      <circle cx="8" cy="8" r="2" fill="currentColor" />
    </svg>
  );
}

function DraftNoteIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 16 16" className={className} fill="none" aria-hidden="true">
      <path
        d="M3.5 2.5H10L12.5 5V13.5H3.5V2.5Z"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      <path
        d="M5.5 7.5H10.5M5.5 10.2H9"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
      />
    </svg>
  );
}

function UndoStitchIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 16 16" className={className} fill="none" aria-hidden="true">
      <path
        d="M5.5 4L2.5 6.8L5.5 9.6"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M3 6.8H9.8C11.8 6.8 13.3 8.1 13.3 9.9C13.3 11.6 11.8 12.8 9.8 12.8H6.5"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
    </svg>
  );
}

function SettleClockIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 16 16" className={className} fill="none" aria-hidden="true">
      <circle cx="8" cy="8" r="5.5" stroke="currentColor" strokeWidth="1.5" />
      <path
        d="M8 4.8V8.2L10.4 9.7"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function CheckStitchIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 16 16" className={className} fill="none" aria-hidden="true">
      <path
        d="M3.2 8.4L6.4 11.6L12.8 4.4"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function QuestionKnotIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 16 16" className={className} fill="none" aria-hidden="true">
      <circle cx="8" cy="8" r="5.5" stroke="currentColor" strokeWidth="1.5" />
      <path d="M8 4.6V8.4" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
      <circle cx="8" cy="11.1" r="1" fill="currentColor" />
    </svg>
  );
}

function SnagKnotIcon({ className }: { className?: string }) {
  return <SnagKnotMark className={className} />;
}

export const PATCH_ICON_COMPONENTS: Record<
  PatchIconKey,
  React.ComponentType<{ className?: string }>
> = {
  "eye-read": EyeReadIcon,
  "draft-note": DraftNoteIcon,
  "undo-stitch": UndoStitchIcon,
  "settle-clock": SettleClockIcon,
  "check-stitch": CheckStitchIcon,
  "question-knot": QuestionKnotIcon,
  "snag-knot": SnagKnotIcon,
};

export function resolvePatchBadgeLabel(label: string | null | undefined, fallback: string): string {
  const trimmed = typeof label === "string" ? label.trim() : "";
  return trimmed.length > 0 ? trimmed : fallback;
}

export function PatchBadgeIcon({
  icon,
  className = "h-3.5 w-3.5 shrink-0",
}: {
  icon: PatchIconKey;
  className?: string;
}) {
  const Icon = PATCH_ICON_COMPONENTS[icon] ?? CheckStitchIcon;
  return <Icon className={className} />;
}

export function RiskBadge({ risk, className }: { risk: Risk; className?: string }) {
  const info = describeRisk(risk) as RiskDescription | undefined;
  const label = resolvePatchBadgeLabel(info?.label, "Change risk");
  const icon = info?.icon ?? "undo-stitch";

  return (
    <span
      data-risk-badge={risk}
      className={clsx(
        "inline-flex items-center gap-1.5 rounded border px-2 py-0.5 font-mono text-xs font-medium",
        risk === "irreversible"
          ? "border-apricot-deep/70 bg-apricot-wash text-ink"
          : "border-ink/30 bg-cotton text-ink",
        className
      )}
    >
      <PatchBadgeIcon icon={icon} className="h-3.5 w-3.5 shrink-0 text-ink" />
      <span>{label}</span>
    </span>
  );
}

export function PolicyBadge({ policy, className }: { policy: PolicyResult; className?: string }) {
  const info = describePolicy(policy) as PolicyDescription | undefined;
  const decision = info?.decision ?? policy?.decision ?? "ask";
  const label = resolvePatchBadgeLabel(info?.label, "Policy check");
  const icon = info?.icon ?? "question-knot";

  const surfaceClass =
    decision === "deny"
      ? "border-snag bg-paper text-snag font-semibold"
      : decision === "ask"
        ? "border-ink/45 bg-apricot-wash text-ink font-semibold"
        : "border-healed/55 bg-paper text-healed font-medium";

  return (
    <span
      data-policy-badge={decision}
      className={clsx(
        "inline-flex items-center gap-1.5 rounded border px-2 py-0.5 font-mono text-xs",
        surfaceClass,
        className
      )}
    >
      <PatchBadgeIcon icon={icon} className="h-3.5 w-3.5 shrink-0" />
      <span>{label}</span>
    </span>
  );
}
