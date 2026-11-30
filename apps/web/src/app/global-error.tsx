"use client";

import React from "react";
import { PALETTE } from "@/lib/palette";

export default function GlobalError({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <html lang="en">
      <body
        style={{
          backgroundColor: PALETTE.cotton,
          color: PALETTE.ink,
          fontFamily: "system-ui, sans-serif",
          padding: "3rem 1.5rem",
        }}
      >
        <main style={{ maxWidth: "42rem", margin: "4rem auto" }}>
          <div
            style={{
              backgroundColor: PALETTE.paper,
              border: `2px solid ${PALETTE.ink}`,
              borderRadius: "10px",
              padding: "2rem",
              boxShadow: PALETTE.printShadow,
            }}
          >
            <div
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: "8px",
                fontFamily: "monospace",
                fontSize: "12px",
                fontWeight: 600,
                color: PALETTE.snag,
              }}
            >
              <svg viewBox="0 0 28 28" width="16" height="16" fill="none" aria-hidden="true">
                <path
                  d="M14 14 L5 5 M14 14 L23 6 M14 14 L21 23"
                  stroke={PALETTE.snag}
                  strokeWidth="2.1"
                  strokeLinecap="round"
                />
                <circle
                  cx="14"
                  cy="14"
                  r="4.5"
                  fill={PALETTE.snag}
                  stroke={PALETTE.ink}
                  strokeWidth="1.8"
                />
              </svg>
              <span>GLOBAL RECOVERY · SAFE STATE</span>
            </div>
            <h1 style={{ marginTop: "0.75rem", fontSize: "2rem" }}>
              Something slipped. Nothing was changed.
            </h1>
            <button
              type="button"
              onClick={reset}
              style={{
                marginTop: "1.5rem",
                backgroundColor: PALETTE.apricot,
                color: PALETTE.ink,
                border: `2px solid ${PALETTE.ink}`,
                borderRadius: "6px",
                padding: "0.65rem 1.25rem",
                fontWeight: 600,
                cursor: "pointer",
              }}
            >
              Try again
            </button>
          </div>
        </main>
      </body>
    </html>
  );
}
