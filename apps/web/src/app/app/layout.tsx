import type { ReactNode } from "react";

export default function AppSectionLayout({ children }: { children: ReactNode }) {
  return <div className="lifelint-app-surface">{children}</div>;
}
