import { ImageResponse } from "next/og";

export const size = {
  width: 1200,
  height: 630,
};

export const contentType = "image/png";

export default function OpenGraphImage() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          backgroundColor: "#F5F4EE",
          padding: "56px 64px",
          color: "#1F1815",
          border: "10px solid #1F1815",
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            width: "100%",
          }}
        >
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: "14px",
              fontSize: 32,
              fontWeight: 700,
            }}
          >
            <div
              style={{
                width: 24,
                height: 24,
                borderRadius: 12,
                backgroundColor: "#F7A96C",
                border: "3px solid #1F1815",
              }}
            />
            <span>Lifelint</span>
          </div>
          <div
            style={{
              backgroundColor: "#FDFCF7",
              border: "3px solid #1F1815",
              borderLeft: "10px solid #F7A96C",
              padding: "10px 20px",
              fontSize: 18,
              letterSpacing: "0.08em",
              fontWeight: 600,
            }}
          >
            YOUR LIFE, LINTED.
          </div>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: "20px", maxWidth: "940px" }}>
          <div
            style={{
              fontSize: 68,
              lineHeight: 1.05,
              fontWeight: 700,
              letterSpacing: "-0.02em",
            }}
          >
            Your promises are threads. Lifelint finds the ones about to snag.
          </div>
          <div style={{ fontSize: 28, color: "#443732" }}>
            Checks mail and calendar commitments and prepares reviewable, reversible patches.
          </div>
        </div>

        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            width: "100%",
            backgroundColor: "#F7A96C",
            border: "3px solid #1F1815",
            borderRadius: 8,
            padding: "18px 26px",
            fontSize: 22,
            fontWeight: 600,
          }}
        >
          <span>Verified before you see it</span>
          <span>Every merge has a seam ripper</span>
        </div>
      </div>
    ),
    size
  );
}
