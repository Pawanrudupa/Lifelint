import React from "react";
import clsx from "clsx";

interface PatchProps {
  children: React.ReactNode;
  variant?: "turmeric" | "indigo";
  className?: string;
}

export function Patch({ children, variant = "turmeric", className }: PatchProps) {
  return (
    <div
      className={clsx(
        "patch-card px-5 py-4 text-ink",
        variant === "indigo" && "patch-card-indigo",
        className
      )}
    >
      {children}
    </div>
  );
}
