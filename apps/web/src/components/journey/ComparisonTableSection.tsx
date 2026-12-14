import React from "react";
import { COMPARISON_ROWS } from "@/lib/landing-meta";

export function ComparisonTableSection() {
  return (
    <section
      id="compare-tools"
      aria-labelledby="compare-tools-heading"
      className="relative z-10 mx-auto max-w-6xl scroll-mt-24 px-6 py-6 md:px-10"
    >
      <div className="rounded-2xl border-2 border-ink bg-paper p-6 shadow-print md:p-10">
        <div className="max-w-3xl">
          <span className="font-mono text-xs font-semibold uppercase tracking-[0.08em] text-ink/75">
            Where it fits
          </span>
          <h2
            id="compare-tools-heading"
            className="mt-1.5 font-serif text-3xl leading-[1.08] tracking-tight text-ink md:text-4xl"
          >
            How Lifelint compares
          </h2>
          <p className="mt-2 text-[15px] leading-relaxed text-ink/85">
            Side-by-side differences between reminder tools, general assistants, and Lifelint today.
          </p>
        </div>

        <p className="mt-4 font-medium text-[15px] text-ink/85 md:hidden">
          Scroll horizontally to compare all three columns.
        </p>

        <div
          role="region"
          aria-label="Scrollable comparison table"
          tabIndex={0}
          className="mt-3 overflow-x-auto rounded-xl border-2 border-ink bg-cotton shadow-print focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-apricot-deep focus-visible:ring-offset-2 focus-visible:ring-offset-paper"
        >
          <table className="w-full min-w-[640px] border-collapse text-left">
            <caption className="border-b-2 border-ink bg-apricot-wash px-4 py-3 text-left font-mono text-xs font-semibold uppercase tracking-[0.07em] text-ink">
              Category comparison: reminder apps, general AI assistants, and Lifelint
            </caption>
            <thead>
              <tr className="border-b-2 border-ink bg-paper">
                <th
                  scope="col"
                  className="w-[22%] px-4 py-3 font-mono text-xs font-semibold tracking-[0.04em] text-ink"
                >
                  Capability
                </th>
                <th
                  scope="col"
                  className="w-[25%] px-4 py-3 font-mono text-xs font-semibold tracking-[0.04em] text-ink"
                >
                  Reminder apps
                </th>
                <th
                  scope="col"
                  className="w-[26%] px-4 py-3 font-mono text-xs font-semibold tracking-[0.04em] text-ink"
                >
                  General AI assistants
                </th>
                <th
                  scope="col"
                  className="w-[27%] bg-apricot-wash/60 px-4 py-3 font-mono text-xs font-semibold tracking-[0.04em] text-ink"
                >
                  Lifelint
                </th>
              </tr>
            </thead>
            <tbody>
              {COMPARISON_ROWS.map((row, idx) => (
                <tr
                  key={row.id}
                  className={
                    idx < COMPARISON_ROWS.length - 1 ? "border-b border-ink/20" : undefined
                  }
                >
                  <th
                    scope="row"
                    className="bg-paper px-4 py-3.5 align-top font-serif text-[16px] font-semibold leading-snug text-ink"
                  >
                    {row.capability}
                  </th>
                  <td className="px-4 py-3.5 align-top text-[15px] leading-snug text-ink/90">
                    {row.reminderApps}
                  </td>
                  <td className="px-4 py-3.5 align-top text-[15px] leading-snug text-ink/90">
                    {row.generalAssistants}
                  </td>
                  <td className="bg-apricot-wash/35 px-4 py-3.5 align-top text-[15px] font-medium leading-snug text-ink">
                    {row.lifelint}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}
