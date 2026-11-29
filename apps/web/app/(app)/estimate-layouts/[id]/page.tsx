"use client";
import { useParams, useRouter } from "next/navigation";
import { DEFAULT_ESTIMATE_LAYOUT } from "@crewdesk/shared";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useAction, useApi } from "@/lib/hooks";
import { ErrorBox, PageHead } from "@/components/ui";
import { EstimateLayoutEditor, type SavedLayout } from "@/components/estimate-layout-editor";

/** One estimate layout (or a new one): the editor with its live preview. */
export default function EstimateLayoutPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const { can } = useAuth();
  const isNew = id === "new";
  const saved = useApi<SavedLayout>(!isNew && can("manager", "customers") ? `/estimate-layouts/${id}` : null);
  const act = useAction();
  if (!can("manager", "customers")) return <><PageHead title="Estimate Layout" /><p className="muted">Estimate layouts need Customers &amp; billing access.</p></>;
  if (!isNew && !saved.data) return <><PageHead title="Estimate Layout" /><ErrorBox error={saved.error} /></>;
  return (
    <>
      <PageHead title={isNew ? "New Estimate Layout" : saved.data!.name} sub="Changes show in the preview as you go; nothing changes for customers until you save." />
      <EstimateLayoutEditor key={saved.data?.updatedAt ?? "new"} initial={saved.data?.layout ?? DEFAULT_ESTIMATE_LAYOUT} name={saved.data?.name ?? ""} busy={act.busy} error={act.error}
        onCancel={() => router.push("/estimate-layouts")}
        onSave={(name, layout) => act.run(async () => {
          await api(isNew ? "/estimate-layouts" : `/estimate-layouts/${id}`, { method: isNew ? "POST" : "PUT", body: { name, layout } });
          router.push("/estimate-layouts");
        })} />
    </>
  );
}
