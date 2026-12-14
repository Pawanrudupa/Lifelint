import React from "react";
import { CareLabel } from "@/components/CareLabel";
import {
  LANDING_CAPABILITIES,
  PRIVACY_MODES,
  PRIVACY_STORED_PLANNED_ITEMS,
  capabilityStatusTag,
  deriveSectionCapabilityStatus,
} from "@/lib/landing-meta";

function BoundaryIcon({ leavesDevice }: { leavesDevice: boolean }) {
  if (leavesDevice) {
    return (
      <svg viewBox="0 0 16 16" className="h-3.5 w-3.5 shrink-0" fill="none" aria-hidden="true">
        <path
          d="M3 8 H12 M9 4.5 L12.5 8 L9 11.5"
          stroke="currentColor"
          strokeWidth="1.7"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 16 16" className="h-3.5 w-3.5 shrink-0" fill="none" aria-hidden="true">
      <rect x="4" y="7" width="8" height="6" rx="1.2" stroke="currentColor" strokeWidth="1.6" />
      <path d="M5.5 7 V5.2 A2.5 2.5 0 0 1 10.5 5.2 V7" stroke="currentColor" strokeWidth="1.6" />
    </svg>
  );
}

function ModeFlowDiagram({ modeId }: { modeId: "hosted" | "local" | "heuristics" }) {
  const leavesDevice = modeId === "hosted";
  const destTitle =
    modeId === "hosted" ? "Chosen model API" : modeId === "local" ? "Local model" : "Pattern rules";
  const destSubtitle =
    modeId === "hosted"
      ? "Provider you pick"
      : modeId === "local"
        ? "Runs on device"
        : "No model at all";

  return (
    <div data-privacy-diagram={modeId} className="rounded-lg border border-ink/25 bg-paper p-3">
      <div className="flex flex-col gap-2.5 sm:grid sm:grid-cols-[1fr_auto_1fr] sm:items-center sm:gap-2">
        <div className="rounded-md border border-ink bg-cotton px-2.5 py-2">
          <div className="text-xs font-bold leading-snug text-ink">Filter &amp; redact</div>
          <div className="mt-0.5 text-xs leading-snug text-ink/80">OTPs, cards, phones</div>
        </div>

        <div className="flex items-center justify-center gap-1.5 sm:flex-col">
          <svg
            viewBox="0 0 44 16"
            className={`h-4 w-11 shrink-0 ${leavesDevice ? "text-apricot-deep" : "text-ink"}`}
            fill="none"
            aria-hidden="true"
          >
            <line
              x1="2"
              y1="8"
              x2="34"
              y2="8"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeDasharray="3 2"
            />
            <polygon points="34,4 42,8 34,12" fill="currentColor" />
          </svg>
          <span
            className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 font-mono text-xs font-semibold ${
              leavesDevice
                ? "border-apricot-deep bg-paper text-apricot-deep"
                : "border-ink bg-paper text-ink"
            }`}
          >
            <BoundaryIcon leavesDevice={leavesDevice} />
            <span>{leavesDevice ? "Leaves device" : "Stays local"}</span>
          </span>
        </div>

        <div
          className={`rounded-md border border-ink px-2.5 py-2 ${
            leavesDevice ? "bg-apricot-wash" : "bg-cotton"
          }`}
        >
          <div className="text-xs font-bold leading-snug text-ink">{destTitle}</div>
          <div className="mt-0.5 text-xs leading-snug text-ink/85">{destSubtitle}</div>
        </div>
      </div>
    </div>
  );
}

export function PrivacySection() {
  const sampleCap = LANDING_CAPABILITIES.sandbox_sample_week;
  const headerStatus = deriveSectionCapabilityStatus([
    "hosted_model_mode",
    "local_model_mode",
    "heuristics_only_mode",
    "body_encryption_retention",
    "local_passcode_lock",
  ]);

  return (
    <section
      id="privacy-flow"
      aria-labelledby="privacy-flow-heading"
      className="relative z-10 mx-auto max-w-6xl scroll-mt-24 px-6 py-6 md:px-10"
    >
      <div className="rounded-2xl border-2 border-ink bg-paper p-6 shadow-print md:p-10">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="max-w-3xl">
            <span className="font-mono text-xs font-semibold uppercase tracking-[0.08em] text-ink/75">
              Privacy &amp; data boundaries
            </span>
            <h2
              id="privacy-flow-heading"
              className="mt-1.5 font-serif text-3xl leading-[1.08] tracking-tight text-ink md:text-4xl"
            >
              What leaves your computer
            </h2>
            <p className="mt-3 text-[15px] leading-relaxed text-ink">{sampleCap.summary}</p>
          </div>
          <CareLabel tone={headerStatus.status === "planned" ? "neutral" : "apricot"}>
            {headerStatus.label}
          </CareLabel>
        </div>

        {/* Visual diagram grid: stacks vertically on small viewports, 3 columns on md+ */}
        <div
          aria-label="Visual data flow by reader mode"
          className="mt-7 grid grid-cols-1 gap-5 lg:grid-cols-3"
        >
          {PRIVACY_MODES.map((mode) => {
            const cap = LANDING_CAPABILITIES[mode.capabilityId];
            return (
              <div
                key={mode.id}
                data-privacy-mode-card={mode.id}
                className="flex flex-col justify-between rounded-xl border-2 border-ink bg-cotton p-5"
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="font-serif text-xl text-ink">{mode.title}</h3>
                    <span className="rounded border border-ink bg-paper px-2 py-0.5 font-mono text-xs font-semibold uppercase tracking-[0.07em] text-ink">
                      {capabilityStatusTag(cap.status)}
                    </span>
                  </div>
                  <div className="mt-3">
                    <ModeFlowDiagram modeId={mode.id} />
                  </div>
                  <p className="mt-3 text-[15px] leading-snug text-ink/90">{mode.detail}</p>
                </div>
              </div>
            );
          })}
        </div>

        {/* Stored local facts + simplified list of planned safeguards */}
        <div className="mt-6 rounded-xl border-2 border-ink bg-apricot-wash p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h3 className="font-serif text-xl text-ink">What stays stored locally</h3>
            <span className="rounded border border-ink bg-paper px-2 py-0.5 font-mono text-xs font-semibold uppercase tracking-[0.07em] text-ink">
              Today: sample week
            </span>
          </div>
          <p className="mt-2 text-[15px] leading-relaxed text-ink">
            Today, sample week data lives in your local store while live account storage is built.
          </p>
          <ul className="mt-3 space-y-2 text-[15px] leading-snug text-ink">
            {PRIVACY_STORED_PLANNED_ITEMS.map((item) => {
              const cap = LANDING_CAPABILITIES[item.capabilityId];
              return (
                <li key={item.id} className="flex flex-wrap items-baseline gap-2">
                  <span className="inline-block shrink-0 rounded border border-ink bg-paper px-2 py-0.5 font-mono text-xs font-semibold uppercase tracking-[0.07em] text-ink">
                    {capabilityStatusTag(cap.status)}
                  </span>
                  <span>{item.text.replace(/^Planned:\s*/, "")}</span>
                </li>
              );
            })}
          </ul>
        </div>

        {/* Semantically equivalent ordered list describing the diagram */}
        <div className="mt-6 rounded-xl border border-ink/25 bg-cotton p-5">
          <h3 className="font-mono text-xs font-semibold uppercase tracking-[0.08em] text-ink">
            Step-by-step text description
          </h3>
          <ol
            aria-label="Text description of data flow by mode"
            className="mt-3 list-decimal space-y-2 pl-5 text-[15px] leading-snug text-ink"
          >
            <li>
              <strong>Hosted model (Planned):</strong> Only message text that passes your filters
              goes to the provider you configure, after redaction of one-time codes, card numbers,
              and phone numbers.
            </li>
            <li>
              <strong>Local model (Planned):</strong> Configured local model runs on your machine,
              so message text stays on your machine.
            </li>
            <li>
              <strong>Heuristics only (Planned):</strong> Pattern rules inspect your messages
              locally with no language model at all.
            </li>
            <li>
              <strong>Stored locally (Planned retention &amp; passcode):</strong> Extracted facts,
              short quotes (up to 160 characters), and message details stay in your local store;
              body encryption at rest, deletion after your chosen retention period, and an optional
              local passcode are Planned.
            </li>
          </ol>
        </div>
      </div>
    </section>
  );
}
