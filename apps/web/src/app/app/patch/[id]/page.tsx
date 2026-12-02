import type { Metadata } from "next";
import { AppPatchView } from "@/components/app/AppPatchView";

export const metadata: Metadata = {
  title: "Review fix",
};

export default async function PatchReviewPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <AppPatchView patchId={decodeURIComponent(id)} />;
}
