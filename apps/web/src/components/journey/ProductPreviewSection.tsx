"use client";

import React, { useEffect, useRef, useState } from "react";
import clsx from "clsx";

interface PreviewTabSpec {
  id: "week-loom" | "fix-review" | "audit-trail";
  label: string;
  address: string;
  alt: string;
  note: string;
}

const PREVIEW_TABS: readonly PreviewTabSpec[] = [
  {
    id: "week-loom",
    label: "Week Loom",
    address: "localhost:3000/app",
    alt: "Week Loom workspace showing the Sandbox badge, sample week timeline from Tuesday to Sunday, eight flagged snags on the side rail, and five proposed fixes ready for review.",
    note: "Scan flags unscheduled obligations, overlaps, and travel gaps on a timeline alongside proposed fixes.",
  },
  {
    id: "fix-review",
    label: "Fix review",
    address: "localhost:3000/app · Fix 1 of 5",
    alt: "Fix review view in Sandbox mode showing action steps, a Before and After preview tested on a copy of the sample week, and controls to edit or merge.",
    note: "Every proposed change is tested on a copy of your week before it appears for approval.",
  },
  {
    id: "audit-trail",
    label: "Audit trail",
    address: "localhost:3000/app/audit",
    alt: "Audit trail page labelled Sample data and Sandbox showing timestamped plain-language activity cards, actor filters, and technical fingerprint toggles.",
    note: "Scans, approvals, merges, undos, and blocked actions are recorded with verifiable fingerprints.",
  },
] as const;

export function computePreviewZoomScale(
  rectTop: number,
  rectHeight: number,
  viewportHeight: number
): number {
  if (viewportHeight <= 0 || rectHeight <= 0) return 1;
  const totalTravel = viewportHeight + rectHeight;
  const progress = Math.min(1, Math.max(0, (viewportHeight - rectTop) / totalTravel));
  // Subtle scroll-linked emphasis clamped strictly to [1, 1.03].
  return Number((1 + progress * 0.03).toFixed(4));
}

export function ProductPreviewSection() {
  const [activeIndex, setActiveIndex] = useState(0);
  const sectionRef = useRef<HTMLElement>(null);
  const zoomRef = useRef<HTMLDivElement>(null);
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);

  useEffect(() => {
    const zoomEl = zoomRef.current;
    const sectionEl = sectionRef.current;
    if (!zoomEl || !sectionEl) return;

    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const finePointer = window.matchMedia("(pointer: fine)").matches;

    if (reducedMotion || !finePointer) {
      zoomEl.style.transform = "scale(1)";
      return;
    }

    let rafId = 0;
    let listening = false;
    const updateZoom = () => {
      rafId = 0;
      const rect = sectionEl.getBoundingClientRect();
      const scale = computePreviewZoomScale(rect.top, rect.height, window.innerHeight);
      zoomEl.style.transform = `scale(${scale})`;
    };

    const scheduleUpdate = () => {
      if (rafId !== 0) return;
      rafId = window.requestAnimationFrame(updateZoom);
    };

    const attach = () => {
      if (listening) return;
      listening = true;
      updateZoom();
      window.addEventListener("scroll", scheduleUpdate, { passive: true });
      window.addEventListener("resize", scheduleUpdate, { passive: true });
    };

    const detach = () => {
      if (!listening) return;
      listening = false;
      if (rafId !== 0) {
        window.cancelAnimationFrame(rafId);
        rafId = 0;
      }
      window.removeEventListener("scroll", scheduleUpdate);
      window.removeEventListener("resize", scheduleUpdate);
    };

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          attach();
        } else {
          detach();
        }
      },
      { rootMargin: "200px 0px" }
    );
    observer.observe(sectionEl);

    return () => {
      observer.disconnect();
      detach();
    };
  }, [activeIndex]);

  const handleTabKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>, index: number) => {
    let nextIndex = index;
    if (event.key === "ArrowRight") {
      nextIndex = (index + 1) % PREVIEW_TABS.length;
    } else if (event.key === "ArrowLeft") {
      nextIndex = (index - 1 + PREVIEW_TABS.length) % PREVIEW_TABS.length;
    } else if (event.key === "Home") {
      nextIndex = 0;
    } else if (event.key === "End") {
      nextIndex = PREVIEW_TABS.length - 1;
    } else {
      return;
    }

    event.preventDefault();
    setActiveIndex(nextIndex);
    tabRefs.current[nextIndex]?.focus();
  };

  const activeTab = PREVIEW_TABS[activeIndex];
  const activeTabId = `product-preview-tab-${activeTab.id}`;
  const activePanelId = `product-preview-panel-${activeTab.id}`;

  return (
    <section
      id="product-preview"
      ref={sectionRef}
      aria-labelledby="product-preview-heading"
      className="mx-auto max-w-6xl scroll-mt-24 px-6 py-8 md:px-10"
    >
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div className="max-w-2xl">
          <div className="inline-block rounded-full border border-ink/25 bg-paper px-2.5 py-0.5 font-mono text-xs font-semibold text-apricot-deep">
            Works today · Sample week
          </div>
          <h2
            id="product-preview-heading"
            className="mt-2 font-serif text-3xl leading-[1.08] tracking-[-0.02em] text-ink md:text-4xl"
          >
            Inside the Week Loom.
          </h2>
          <p className="mt-2 text-[15px] leading-relaxed text-ink/85">
            Switch between the three main surfaces rendered from the built-in sandbox fixture set.
          </p>
        </div>

        <div
          role="tablist"
          aria-label="Product preview views"
          className="inline-flex flex-wrap items-center gap-1 rounded-full border border-ink/20 bg-paper p-1"
        >
          {PREVIEW_TABS.map((tab, index) => {
            const isSelected = index === activeIndex;
            const tabId = `product-preview-tab-${tab.id}`;
            const panelId = `product-preview-panel-${tab.id}`;
            return (
              <button
                key={tab.id}
                ref={(el) => {
                  tabRefs.current[index] = el;
                }}
                id={tabId}
                type="button"
                role="tab"
                aria-selected={isSelected}
                aria-controls={panelId}
                tabIndex={isSelected ? 0 : -1}
                onClick={() => setActiveIndex(index)}
                onKeyDown={(event) => handleTabKeyDown(event, index)}
                className={clsx(
                  "min-h-[40px] rounded-full px-4 py-1.5 text-[15px] font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink",
                  isSelected
                    ? "bg-apricot text-ink shadow-xs"
                    : "text-ink/80 hover:bg-cotton hover:text-ink"
                )}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
      </div>

      <div
        id={activePanelId}
        role="tabpanel"
        aria-labelledby={activeTabId}
        className="overflow-hidden rounded-[22px] border border-ink/25 bg-paper shadow-print"
      >
        <div className="flex items-center justify-between gap-4 border-b border-ink/15 bg-cotton px-4 py-2.5">
          <div className="flex items-center gap-1.5" aria-hidden="true">
            <span className="h-2.5 w-2.5 rounded-full border border-ink/35 bg-paper" />
            <span className="h-2.5 w-2.5 rounded-full border border-ink/35 bg-apricot/60" />
            <span className="h-2.5 w-2.5 rounded-full border border-ink/35 bg-ink/25" />
          </div>
          <div className="truncate rounded-full border border-ink/15 bg-paper px-3 py-0.5 font-mono text-xs text-ink/85">
            {activeTab.address}
          </div>
          <span className="hidden rounded-full border border-ink/20 bg-paper px-2.5 py-0.5 font-mono text-xs font-semibold text-ink sm:inline-block">
            Sandbox
          </span>
        </div>

        <figure className="m-0 bg-cotton/50">
          <div className="overflow-hidden">
            <div
              ref={zoomRef}
              data-preview-zoom="true"
              className="origin-center will-change-transform motion-reduce:!transform-none"
            >
              <picture key={activeTab.id}>
                <source srcSet={`/preview/${activeTab.id}.avif`} type="image/avif" />
                <source srcSet={`/preview/${activeTab.id}.webp`} type="image/webp" />
                <img
                  src={`/preview/${activeTab.id}.png`}
                  width={1440}
                  height={900}
                  loading="lazy"
                  alt={activeTab.alt}
                  className="block h-auto w-full select-none"
                />
              </picture>
            </div>
          </div>

          <figcaption className="flex flex-wrap items-center justify-between gap-2 border-t border-ink/15 bg-paper px-5 py-3 text-[15px] text-ink/85">
            <span>The app running on the sample week.</span>
            <span className="text-ink/75">{activeTab.note}</span>
          </figcaption>
        </figure>
      </div>
    </section>
  );
}
