import React from "react";
import Link from "next/link";
import clsx from "clsx";

interface StitchedLinkProps {
  href: string;
  children: React.ReactNode;
  className?: string;
}

export function StitchedLink({ href, children, className }: StitchedLinkProps) {
  if (href.startsWith("#")) {
    return (
      <a href={href} className={clsx("stitched-link whitespace-nowrap", className)}>
        {children}
      </a>
    );
  }
  return (
    <Link href={href} className={clsx("stitched-link whitespace-nowrap", className)}>
      {children}
    </Link>
  );
}
