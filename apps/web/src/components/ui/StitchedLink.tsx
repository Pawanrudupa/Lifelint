import React from "react";
import Link from "next/link";
import clsx from "clsx";
import { ViewTransitionLink } from "./ViewTransitionLink";

interface StitchedLinkProps {
  href: string;
  children: React.ReactNode;
  className?: string;
  viewTransition?: boolean;
}

export function StitchedLink({
  href,
  children,
  className,
  viewTransition = false,
}: StitchedLinkProps) {
  if (href.startsWith("#")) {
    return (
      <a href={href} className={clsx("stitched-link whitespace-nowrap", className)}>
        {children}
      </a>
    );
  }

  const LinkComp = viewTransition ? ViewTransitionLink : Link;
  return (
    <LinkComp href={href} className={clsx("stitched-link whitespace-nowrap", className)}>
      {children}
    </LinkComp>
  );
}
