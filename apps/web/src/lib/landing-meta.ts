export const LANDING_STATUS_STRIP =
  "Works today: sandbox with a sample week. In progress: live Google sync." as const;

export interface LandingResourceLink {
  label: string;
  href: string;
  external: boolean;
}

export const LANDING_RESOURCE_LINKS: readonly LandingResourceLink[] = [
  { label: "Open the Loom", href: "/app", external: false },
  { label: "Audit trail", href: "/app/audit", external: false },
  {
    label: "GitHub",
    href: "https://github.com/Pawanrudupa/Lifelint",
    external: true,
  },
  {
    label: "Docs",
    href: "https://github.com/Pawanrudupa/Lifelint/tree/main/docs",
    external: true,
  },
  {
    label: "Licence (MIT)",
    href: "https://github.com/Pawanrudupa/Lifelint/blob/main/LICENSE",
    external: true,
  },
  {
    label: "Photo credits",
    href: "https://github.com/Pawanrudupa/Lifelint/blob/main/CREDITS.md",
    external: true,
  },
] as const;
