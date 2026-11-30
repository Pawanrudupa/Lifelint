import React from "react";

interface LintRollerProps {
  className?: string;
  progress?: number;
}

export function LintRoller({ className = "w-28 h-28", progress = 0 }: LintRollerProps) {
  const peelShift = Math.round((progress % 0.35) * 28);
  const speckVisible = progress > 0.25;

  return (
    <svg viewBox="0 0 120 120" fill="none" className={className} aria-hidden="true">
      {/* Light-orange apricot riso misregistration offset */}
      <rect x="20" y="18" width="76" height="36" rx="8" fill="var(--apricot)" />
      {/* Adhesive roller cylinder */}
      <rect
        x="17"
        y="15"
        width="76"
        height="36"
        rx="8"
        fill="var(--paper)"
        stroke="var(--ink)"
        strokeWidth="2"
      />
      {/* Rotating diagonal peel sheet seams */}
      <path
        d={`M${30 + peelShift} 15 L${47 + peelShift} 51`}
        stroke="var(--ink)"
        strokeWidth="1.5"
        strokeDasharray="3 3"
      />
      <path
        d={`M${56 + peelShift * 0.7} 15 L${73 + peelShift * 0.7} 51`}
        stroke="var(--thread)"
        strokeWidth="1.4"
      />
      {/* Picked-up lint & snag specks */}
      <circle cx="31" cy="27" r="2.2" fill="var(--snag)" />
      <path
        d="M44 38 L52 34"
        stroke="var(--apricot-deep)"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
      <circle cx="75" cy="29" r="2" fill="var(--apricot-deep)" opacity={speckVisible ? 1 : 0.4} />
      {speckVisible ? <circle cx="61" cy="23" r="1.8" fill="var(--snag)" /> : null}
      {/* Wire yoke */}
      <path
        d="M93 33 H103 C106 33 108 35 108 38 V55 C108 59 104 61 99 61 H55 V73"
        stroke="var(--ink)"
        strokeWidth="2.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {/* Handle with peach-wash offset */}
      <rect x="48" y="75" width="18" height="34" rx="6" fill="var(--apricot-wash)" />
      <rect
        x="46"
        y="73"
        width="18"
        height="34"
        rx="6"
        fill="var(--paper)"
        stroke="var(--ink)"
        strokeWidth="2"
      />
      <circle cx="55" cy="99" r="2.2" fill="var(--ink)" />
    </svg>
  );
}
