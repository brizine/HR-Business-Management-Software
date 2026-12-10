"use client";
import { PageHead } from "@/components/ui";
import { SettingsTabs } from "@/components/settings-tabs";
import { ListsTabs } from "@/components/lists-tabs";
import { TagsCard } from "@/components/lists-settings";
import { useListSections } from "@/lib/lists-sections";

/** Settings → Lists & Fields → Tags: the one tag list for customers, properties and work orders (Customers & billing admins). */
export default function TagsPage() {
  const show = useListSections();
  return (
    <>
      <PageHead title="Tags" sub="The tags staff pick from on customers, properties and work orders." />
      <SettingsTabs />
      <ListsTabs />
      {show.tags ? <TagsCard /> : <p className="muted">Only admins in Customers &amp; billing can change the tag list.</p>}
    </>
  );
}
