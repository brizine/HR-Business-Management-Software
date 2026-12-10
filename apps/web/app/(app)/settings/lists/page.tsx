"use client";
import { PageHead } from "@/components/ui";
import { SettingsTabs } from "@/components/settings-tabs";
import { ListsTabs } from "@/components/lists-tabs";
import { MenuEditors } from "@/components/menu-editors";
import { ReasonsCard, TodoCategoriesCard } from "@/components/lists-settings";
import { useListSections } from "@/lib/lists-sections";
import { useKeepHashInView } from "@/lib/keep-hash";

/**
 * Settings → Lists & Fields → Drop-down Lists: the reasons for going inactive (Customers & billing admins), the to-do
 * categories (To-dos managers), and every
 * drop-down menu with editable choices (the owner): job titles, departments, contact types and the rest.
 */
export default function DropDownLists() {
  const show = useListSections();
  useKeepHashInView();
  return (
    <>
      <PageHead title="Drop-down Lists" sub="The choices in Crewdesk's drop-down menus. Changes save as you make them and apply everywhere the menu is used." />
      <SettingsTabs />
      <ListsTabs />
      {!show.menus && <p className="muted">Only the owner, admins in Customers &amp; billing and To-dos managers can change these lists.</p>}
      {show.reasons && <ReasonsCard />}
      {show.todoCategories && <TodoCategoriesCard />}
      {show.dropDowns && (
        <div className="card" id="menus">
          <h2 style={{ fontSize: 16, margin: 0 }}>Drop-down Menus</h2>
          <p className="muted" style={{ margin: "4px 0 0" }}>Lists you keep (job titles, departments, contact types…) and the wording of the fixed choices. In the layout editor, <strong>Edit drop-down menus</strong> shows just the page you&apos;re on.</p>
          <MenuEditors />
        </div>
      )}
    </>
  );
}
