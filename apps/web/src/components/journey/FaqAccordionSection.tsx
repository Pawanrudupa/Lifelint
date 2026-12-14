"use client";

import React, { useState } from "react";
import { FAQ_ITEMS, LANDING_CAPABILITIES, capabilityStatusTag } from "@/lib/landing-meta";

export function FaqAccordionSection() {
  const [openIds, setOpenIds] = useState<Record<string, boolean>>({});

  const toggleItem = (id: string) => {
    setOpenIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  return (
    <section
      id="faq"
      aria-labelledby="faq-heading"
      className="relative z-10 mx-auto max-w-6xl scroll-mt-24 px-6 py-6 md:px-10"
    >
      <div className="rounded-2xl border-2 border-ink bg-paper p-6 shadow-print md:p-10">
        <div className="max-w-3xl">
          <span className="font-mono text-xs font-semibold uppercase tracking-[0.08em] text-ink/75">
            Plain answers
          </span>
          <h2
            id="faq-heading"
            className="mt-1.5 font-serif text-3xl leading-[1.08] tracking-tight text-ink md:text-4xl"
          >
            Frequently asked questions
          </h2>
        </div>

        <div className="mt-6 divide-y-2 divide-ink/20 rounded-xl border-2 border-ink bg-cotton">
          {FAQ_ITEMS.map((item) => {
            const isOpen = Boolean(openIds[item.id]);
            const buttonId = `faq-trigger-${item.id}`;
            const panelId = `faq-panel-${item.id}`;
            const hasPlanned =
              item.showQuestionTag !== false &&
              item.capabilityIds.some((capId) => LANDING_CAPABILITIES[capId].status === "planned");

            return (
              <div key={item.id}>
                <h3>
                  <button
                    type="button"
                    id={buttonId}
                    aria-expanded={isOpen}
                    aria-controls={panelId}
                    onClick={() => toggleItem(item.id)}
                    className="flex min-h-[52px] w-full items-center justify-between gap-4 px-5 py-3.5 text-left font-serif text-lg leading-snug text-ink transition-colors hover:bg-apricot-wash/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-apricot-deep motion-reduce:transition-none"
                  >
                    <span className="flex flex-wrap items-center gap-2.5">
                      <span>{item.question}</span>
                      {hasPlanned ? (
                        <span className="rounded border border-ink bg-paper px-2 py-0.5 font-mono text-xs font-semibold uppercase tracking-[0.07em] text-ink">
                          {capabilityStatusTag("planned")}
                        </span>
                      ) : null}
                    </span>
                    <span
                      aria-hidden="true"
                      className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-ink bg-paper font-mono text-xs font-bold text-ink"
                    >
                      {isOpen ? "-" : "+"}
                    </span>
                  </button>
                </h3>
                <div
                  id={panelId}
                  role="region"
                  aria-labelledby={buttonId}
                  hidden={!isOpen}
                  className="border-t border-ink/15 bg-paper px-5 py-4 text-[15px] leading-relaxed text-ink/90"
                >
                  <p>{item.answer}</p>
                  {item.includeRepoLinks ? (
                    <p className="mt-2.5 flex flex-wrap items-center gap-4">
                      <a
                        href="https://github.com/Pawanrudupa/Lifelint"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="font-medium text-ink underline decoration-ink/60 underline-offset-4 hover:text-apricot-deep focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-apricot-deep"
                      >
                        GitHub repository
                      </a>
                      <a
                        href="https://github.com/Pawanrudupa/Lifelint/blob/main/LICENSE"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="font-medium text-ink underline decoration-ink/60 underline-offset-4 hover:text-apricot-deep focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-apricot-deep"
                      >
                        MIT licence
                      </a>
                    </p>
                  ) : null}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
