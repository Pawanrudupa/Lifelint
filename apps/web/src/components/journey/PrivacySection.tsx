import React from "react";
import { CareLabel } from "@/components/CareLabel";
import { LANDING_CAPABILITIES, PRIVACY_MODES, capabilityStatusTag } from "@/lib/landing-meta";

function ModeDiagramSvg({ modeId }: { modeId: "hosted" | "local" | "heuristics" }) {
  return (
    <svg
      viewBox="0 0 280 76"
      className="h-[76px] w-full rounded-lg border border-ink/25 bg-cotton"
      aria-hidden="true"
    >
      {/* Box 1: Filtered & redacted on device */}
      <rect
        x="8"
        y="16"
        width="104"
        height="44"
        rx="6"
        fill="#FFFFFF"
        stroke="#2B2118"
        strokeWidth="1.5"
      />
      <text x="60" y="34" textAnchor="middle" fontSize="10" fontWeight="700" fill="#2B2118">
        Filter &amp; redact
      </text>
      <text x="60" y="48" textAnchor="middle" fontSize="9" fill="#5A4A3D">
        OTPs, cards, phones
      </text>

      {/* Boundary line */}
      <line
        x1="138"
        y1="8"
        x2="138"
        y2="68"
        stroke={modeId === "hosted" ? "#B3123F" : "#237857"}
        strokeWidth="1.5"
        strokeDasharray="4 3"
      />
      <text
        x="138"
        y="74"
        textAnchor="middle"
        fontSize="8"
        fontWeight="700"
        fill={modeId === "hosted" ? "#B3123F" : "#237857"}
      >
        {modeId === "hosted" ? "LEAVES DEVICE" : "STAYS LOCAL"}
      </text>

      {/* Connector */}
      <line x1="112" y1="38" x2="156" y2="38" stroke="#2B2118" strokeWidth="1.5" />
      <polygon points="154,34 162,38 154,42" fill="#2B2118" />

      {/* Box 2: Destination */}
      <rect
        x="164"
        y="16"
        width="108"
        height="44"
        rx="6"
        fill={modeId === "hosted" ? "#FCE8D5" : "#E6F4EE"}
        stroke="#2B2118"
        strokeWidth="1.5"
      />
      <text x="218" y="34" textAnchor="middle" fontSize="10" fontWeight="700" fill="#2B2118">
        {modeId === "hosted"
          ? "Chosen model API"
          : modeId === "local"
            ? "Local model"
            : "Pattern rules"}
      </text>
      <text x="218" y="48" textAnchor="middle" fontSize="9" fill="#5A4A3D">
        {modeId === "hosted"
          ? "Provider you pick"
          : modeId === "local"
            ? "Runs offline"
            : "No model at all"}
      </text>
    </svg>
  );
}

export function PrivacySection() {
  const sampleCap = LANDING_CAPABILITIES.sandbox_sample_week;
  const retentionCap = LANDING_CAPABILITIES.body_encryption_retention;
  const passcodeCap = LANDING_CAPABILITIES.local_passcode_lock;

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
          <CareLabel tone="apricot">{capabilityStatusTag(sampleCap.status)}</CareLabel>
        </div>

        {/* Visual diagram grid: three planned reader modes */}
        <div
          aria-label="Visual data flow by reader mode"
          className="mt-7 grid grid-cols-1 gap-5 md:grid-cols-3"
        >
          {PRIVACY_MODES.map((mode) => {
            const cap = LANDING_CAPABILITIES[mode.capabilityId];
            return (
              <div
                key={mode.id}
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
                    <ModeDiagramSvg modeId={mode.id} />
                  </div>
                  <p className="mt-3 text-[15px] leading-snug text-ink/90">{mode.detail}</p>
                </div>
              </div>
            );
          })}
        </div>

        {/* Stored local facts + Planned retention / encryption / passcode */}
        <div className="mt-6 rounded-xl border-2 border-ink bg-apricot-wash p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h3 className="font-serif text-xl text-ink">What stays stored locally</h3>
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded border border-ink bg-paper px-2 py-0.5 font-mono text-xs font-semibold uppercase tracking-[0.07em] text-ink">
                {capabilityStatusTag(retentionCap.status)}
              </span>
            </div>
          </div>
          <p className="mt-2 text-[15px] leading-relaxed text-ink">
            Extracted commitments, short quotes (up to 160 characters), and message details are
            saved in your local store. {retentionCap.summary} {passcodeCap.summary}
          </p>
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
              short quotes (up to 160 characters), and message details stay in your local database;
              body encryption at rest, deletion after your chosen retention period, and an optional
              local passcode are Planned.
            </li>
          </ol>
        </div>
      </div>
    </section>
  );
}
