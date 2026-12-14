"use client";

import React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { navigateWithViewTransition } from "@/lib/motion-pack";

type NextLinkProps = React.ComponentProps<typeof Link>;

/**
 * Progressive View Transitions wrapper used strictly on interactive app entry links
 * so plain SSR/unit-test Button/StitchedLink instances do not require AppRouterContext.
 */
export function ViewTransitionLink({ href, onClick, ...rest }: NextLinkProps) {
  const router = useRouter();
  const hrefStr = typeof href === "string" ? href : (href.pathname ?? "/app");

  return (
    <Link
      href={href}
      onClick={(e) => {
        onClick?.(e);
        if (
          e.defaultPrevented ||
          e.metaKey ||
          e.ctrlKey ||
          e.shiftKey ||
          e.altKey ||
          e.button !== 0
        ) {
          return;
        }
        if (navigateWithViewTransition(router, hrefStr)) {
          e.preventDefault();
        }
      }}
      {...rest}
    />
  );
}
