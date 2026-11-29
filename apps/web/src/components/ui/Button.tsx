import React from "react";
import Link from "next/link";
import clsx from "clsx";

export type TactileTone = "primary" | "paper" | "turmeric";

interface SharedProps {
  tone?: TactileTone;
  size?: "sm" | "md";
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
  turmeric: "tactile-btn-turmeric",
};

export function Button(props: ButtonProps) {
  const { tone = "primary", size = "md", className, children } = props;
  const classes = clsx(
    "tactile-btn",
    TONE_CLASSES[tone],
    size === "sm" && "text-sm",
    className
  );

  if (typeof props.href === "string") {
    return (
      <Link href={props.href} className={classes} aria-label={props.ariaLabel}>
        {children}
      </Link>
    );
  }

  const { type = "button", tone: _t, size: _s, className: _c, children: _ch, ...rest } = props;
  return (
    <button type={type} className={classes} {...rest}>
      {children}
    </button>
  );
}
