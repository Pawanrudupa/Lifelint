import React from "react";
import clsx from "clsx";

interface ChapterShellProps {
  id: string;
  children: React.ReactNode;
  className?: string;
}

export function ChapterShell({ id, children, className }: ChapterShellProps) {
  return (
    <section
      id={id}
      data-chapter-shell={id}
      className={clsx("relative", className)}
    >
      {children}
    </section>
  );
}
