"use client";

import React from "react";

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
          backgroundColor: "#F5F4EE",
          color: "#1F1815",
          fontFamily: "system-ui, sans-serif",
          padding: "3rem 1.5rem",
        }}
      >
        <main style={{ maxWidth: "42rem", margin: "4rem auto" }}>
          <div
            style={{
              backgroundColor: "#FDFCF7",
              border: "2px solid #1F1815",
              borderRadius: "10px",
              padding: "2rem",
              boxShadow: "3px 3px 0 rgba(31, 24, 21, 0.14)",
            }}
          >
            <div style={{ fontFamily: "monospace", fontSize: "12px", color: "#D93226" }}>
              GLOBAL RECOVERY · SAFE STATE
            </div>
            <h1 style={{ marginTop: "0.75rem", fontSize: "2rem" }}>
              Something slipped. Nothing was changed.
            </h1>
            <button
              type="button"
              onClick={reset}
              style={{
                marginTop: "1.5rem",
                backgroundColor: "#F7A96C",
                color: "#1F1815",
                border: "2px solid #1F1815",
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
