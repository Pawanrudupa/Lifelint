import type { Metadata } from "next";
import { AppSettingsView } from "@/components/app/AppSettingsView";

export const metadata: Metadata = {
  title: "Settings · Lifelint",
  description: "Configure timezone, working hours, look-ahead window, and commitment rules.",
};

export default function AppSettingsPage() {
  return <AppSettingsView />;
}
