"use client";

import React, { useState } from "react";
import Link from "next/link";
import clsx from "clsx";
import { computeMagneticOffset } from "@/lib/motion-pack";
import { ViewTransitionLink } from "./ViewTransitionLink";

export type TactileTone = "primary" | "paper";

interface SharedProps {
  tone?: TactileTone;
  size?: "sm" | "md";
  magnetic?: boolean;
  viewTransition?: boolean;
  className?: string;
  children: React.ReactNode;
}

type ButtonElementProps = SharedProps &
  Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, keyof SharedProps> & {
    href?: undefined;
  };

type LinkElementProps = SharedProps & {
  href: string;
  ariaLabel?: string;
};

export type ButtonProps = ButtonElementProps | LinkElementProps;

const TONE_CLASSES: Record<TactileTone, string> = {
  primary: "tactile-btn-primary",
  paper: "tactile-btn-paper",
};

function omitButtonCustomProps(
  props: ButtonElementProps
): React.ButtonHTMLAttributes<HTMLButtonElement> {
  const buttonProps = { ...props } as Record<string, unknown>;
  delete buttonProps.tone;
  delete buttonProps.size;
  delete buttonProps.magnetic;
  delete buttonProps.viewTransition;
  delete buttonProps.className;
  delete buttonProps.children;
  return buttonProps as React.ButtonHTMLAttributes<HTMLButtonElement>;
}

export function Button(props: ButtonProps) {
  const {
    tone = "primary",
    size = "md",
    magnetic = false,
    viewTransition = false,
    className,
    children,
  } = props;
  const [offset, setOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const allowMagnetic = magnetic && tone === "primary";

  const resetOffset = () => {
    setOffset((prev) => (prev.x === 0 && prev.y === 0 ? prev : { x: 0, y: 0 }));
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLElement>) => {
    if (!allowMagnetic || e.pointerType !== "mouse") {
      resetOffset();
      return;
    }
    const reducedMotion =
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reducedMotion) {
      resetOffset();
      return;
    }
    const rect = e.currentTarget.getBoundingClientRect();
    setOffset(computeMagneticOffset(e.clientX, e.clientY, rect, { maxPx: 6, enabled: true }));
  };

  const innerContent = allowMagnetic ? (
    <span
      data-magnetic-inner="true"
      className="inline-flex items-center gap-2 transition-transform duration-150 ease-out motion-reduce:transform-none motion-reduce:transition-none"
      style={
        offset.x === 0 && offset.y === 0
          ? undefined
          : { transform: `translate3d(${offset.x}px, ${offset.y}px, 0)` }
      }
    >
      {children}
    </span>
  ) : (
    children
  );

  const classes = clsx(
    "tactile-btn",
    TONE_CLASSES[tone],
    size === "sm" && "!text-[15px]",
    className
  );

  if (typeof props.href === "string") {
    const LinkComp = viewTransition ? ViewTransitionLink : Link;
    return (
      <LinkComp
        href={props.href}
        className={classes}
        aria-label={props.ariaLabel}
        onPointerMove={allowMagnetic ? handlePointerMove : undefined}
        onPointerLeave={allowMagnetic ? resetOffset : undefined}
        onBlur={allowMagnetic ? resetOffset : undefined}
      >
        {innerContent}
      </LinkComp>
    );
  }

  const buttonProps = omitButtonCustomProps(props);
  return (
    <button
      type={buttonProps.type ?? "button"}
      className={classes}
      {...buttonProps}
      onPointerMove={(e) => {
        if (allowMagnetic) handlePointerMove(e);
        buttonProps.onPointerMove?.(e);
      }}
      onPointerLeave={(e) => {
        if (allowMagnetic) resetOffset();
        buttonProps.onPointerLeave?.(e);
      }}
      onBlur={(e) => {
        if (allowMagnetic) resetOffset();
        buttonProps.onBlur?.(e);
      }}
    >
      {innerContent}
    </button>
  );
}
