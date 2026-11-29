import React from "react";
import clsx from "clsx";

interface KineticHeadlineProps {
  text: string;
  as?: "h1" | "h2";
  className?: string;
  scope?: "hero" | "chapter";
}

export function KineticHeadline({
  text,
  as = "h2",
  className,
  scope = "chapter",
}: KineticHeadlineProps) {
  const words = text.split(" ");
  const Tag = as;

  return (
    <Tag
      className={clsx(className)}
      data-kinetic-scope={scope}
    >
      {words.map((word, idx) => (
        <React.Fragment key={`${idx}-${word}`}>
          <span className="inline-block overflow-hidden align-bottom pb-[0.06em]">
            <span className="kinetic-word inline-block will-change-transform">{word}</span>
          </span>
          {idx < words.length - 1 ? " " : ""}
        </React.Fragment>
      ))}
    </Tag>
  );
}
