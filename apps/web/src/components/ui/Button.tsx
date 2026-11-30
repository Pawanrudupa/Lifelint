import React from "react";
import Link from "next/link";
import clsx from "clsx";

export type TactileTone = "primary" | "paper";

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
};

function omitButtonCustomProps(
  props: ButtonElementProps
): React.ButtonHTMLAttributes<HTMLButtonElement> {
  const buttonProps = { ...props } as Record<string, unknown>;
  delete buttonProps.tone;
  delete buttonProps.size;
  delete buttonProps.className;
  delete buttonProps.children;
  return buttonProps as React.ButtonHTMLAttributes<HTMLButtonElement>;
}

export function Button(props: ButtonProps) {
  const { tone = "primary", size = "md", className, children } = props;
  const classes = clsx(
    "tactile-btn",
    TONE_CLASSES[tone],
    size === "sm" && "!text-[15px]",
    className
  );

  if (typeof props.href === "string") {
    return (
      <Link href={props.href} className={classes} aria-label={props.ariaLabel}>
        {children}
      </Link>
    );
  }

  const buttonProps = omitButtonCustomProps(props);
  return (
    <button type={buttonProps.type ?? "button"} className={classes} {...buttonProps}>
      {children}
    </button>
  );
}
