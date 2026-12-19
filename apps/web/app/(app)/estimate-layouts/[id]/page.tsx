"use client";
import { useState } from "react";
import { useParams, useRouter } from "next/navigation";
import type { EmailDesign } from "@crewdesk/shared";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useLeave } from "@/lib/back";
import { useAction, useApi } from "@/lib/hooks";
import { ErrorBox, PageHead } from "@/components/ui";
import { EstimateLayoutEditor, StarterPicker, type SavedLayout } from "@/components/estimate-layout-editor";

/** One estimate layout (or a new one, which first picks a design to start from): the builder. */
export default function EstimateLayoutPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const leave = useLeave();
  const { can } = useAuth();
  const isNew = id === "new";
  const saved = useApi<SavedLayout>(!isNew && can("manager", "customers") ? `/estimate-layouts/${id}` : null);
  const [start, setStart] = useState<{ design: EmailDesign; name: string } | null>(null);
  const act = useAction();
  if (!can("manager", "customers")) return <><PageHead title="Estimate Layout" /><p className="muted">Estimate layouts need Customers &amp; billing access.</p></>;
  if (!isNew && !saved.data) return <><PageHead title="Estimate Layout" /><ErrorBox error={saved.error} /></>;
  if (isNew && !start) return (
    <>
      <PageHead title="New Estimate Layout" sub="Pick a design to start from. Everything in it can be changed: move blocks, add your own pictures and words, change colors and fonts." />
      <StarterPicker onPick={(design, name) => setStart({ design, name: name ? `${name} layout` : "" })} />
    </>
  );
  return (
    <>
      <PageHead title={isNew ? "New Estimate Layout" : saved.data!.name} sub="Drag blocks onto the page, click one to change it, and see it on a computer, a phone or the PDF. Nothing changes for customers until you save." />
      <EstimateLayoutEditor key={saved.data?.updatedAt ?? "new"} initial={saved.data?.design ?? start!.design} name={saved.data?.name ?? start!.name} busy={act.busy} error={act.error}
        onCancel={() => leave("/estimate-layouts")}
        onSave={(name, design) => act.run(async () => {
          await api(isNew ? "/estimate-layouts" : `/estimate-layouts/${id}`, { method: isNew ? "POST" : "PUT", body: { name, design } });
          leave("/estimate-layouts");
        })} />
    </>
  );
}
