"use client";

import React, { useId, useState } from "react";
import { isDevToolsEnabled } from "@/lib/api";

export interface DeveloperDetailsDisclosureProps {
  detail?: string | null;
}

export function DeveloperDetailsDisclosure({ detail }: DeveloperDetailsDisclosureProps) {
  const [open, setOpen] = useState(false);
  const panelId = useId();

  if (!isDevToolsEnabled() || !detail || !detail.trim()) {
    return null;
  }

  return (
    <div className="mt-3 border-t border-dashed border-ink/25 pt-2.5">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        data-testid="developer-details-toggle"
        onClick={() => setOpen((prev) => !prev)}
        className="inline-flex min-h-[36px] items-center rounded-md border border-ink/35 bg-paper px-3 py-1 font-mono text-xs font-semibold text-ink transition-colors hover:border-ink hover:bg-cotton focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink"
      >
        {open ? "Hide developer details" : "Developer details"}
      </button>
      {open ? (
        <pre
          id={panelId}
          data-testid="developer-details-panel"
          className="mt-2 overflow-x-auto whitespace-pre-wrap break-words rounded-lg border border-ink/25 bg-cotton p-2.5 font-mono text-xs text-ink"
        >
          {detail}
        </pre>
      ) : null}
    </div>
  );
}
