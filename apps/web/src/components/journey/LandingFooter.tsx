"use client";

import React from "react";
import Link from "next/link";
import { CareLabel } from "@/components/CareLabel";
import { NeedleSvg } from "@/components/RisoIllustrations";
import { LANDING_RESOURCE_LINKS, LANDING_STATUS_STRIP } from "@/lib/landing-meta";
import { markFocusAppHeadingOnNavigate } from "@/lib/motion-pack";

export function LandingFooter() {
  return (
    <footer
      id="landing-footer"
      className="relative z-10 border-t-2 border-ink bg-paper px-6 py-10 text-ink md:px-10"
    >
      <div className="mx-auto max-w-6xl space-y-8">
        <div
          aria-label="Product status"
          className="flex flex-wrap items-center justify-between gap-4 rounded-xl border-2 border-ink bg-apricot-wash px-5 py-4 shadow-print"
        >
          <CareLabel tone="apricot">CURRENT STATUS</CareLabel>
          <p className="text-[15px] font-medium leading-snug text-ink">{LANDING_STATUS_STRIP}</p>
        </div>

        <div className="flex flex-col gap-6 md:flex-row md:items-start md:justify-between">
          <div className="max-w-md space-y-2">
            <Link href="/" className="inline-flex items-center gap-2 font-serif text-2xl text-ink">
              <NeedleSvg className="h-7 w-7 shrink-0" />
              <span>Lifelint</span>
            </Link>
            <p className="text-[15px] leading-relaxed text-ink/85">
              Commitments checked against your calendar, with reviewable fixes tested on a copy of
              your week first.
            </p>
            <div className="font-mono text-xs text-ink/75">
              Built solo · MIT licence · Photo sources tracked in CREDITS.md
            </div>
          </div>

          <nav aria-label="Project links" className="max-w-xl">
            <ul className="flex flex-wrap gap-x-6 gap-y-3">
              {LANDING_RESOURCE_LINKS.map((item) => (
                <li key={item.href}>
                  {item.external ? (
                    <a
                      href={item.href}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="stitched-link inline-flex min-h-[44px] items-center whitespace-nowrap text-[15px] font-medium"
                    >
                      {item.label}
                    </a>
                  ) : (
                    <Link
                      href={item.href}
                      onClick={() => {
                        if (item.href.startsWith("/app")) {
                          markFocusAppHeadingOnNavigate();
                        }
                      }}
                      className="stitched-link inline-flex min-h-[44px] items-center whitespace-nowrap text-[15px] font-medium"
                    >
                      {item.label}
                    </Link>
                  )}
                </li>
              ))}
            </ul>
          </nav>
        </div>
      </div>
    </footer>
  );
}
