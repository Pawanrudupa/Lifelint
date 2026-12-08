import React, { Suspense } from "react";
import type { Metadata } from "next";
import { AppAuditLoadingShell, AppAuditView } from "@/components/app/AppAuditView";

export const metadata: Metadata = {
  title: "Audit trail",
};

export default function AppAuditPage() {
  return (
    <Suspense fallback={<AppAuditLoadingShell />}>
      <AppAuditView />
    </Suspense>
  );
}
