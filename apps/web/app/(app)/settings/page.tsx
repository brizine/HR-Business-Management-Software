"use client";
import { PageHead } from "@/components/ui";
import { SettingsMenu } from "@/components/settings-tabs";

/** Settings: a button for each part. Opening one shows that part's own buttons in place of these. */
export default function SettingsHome() {
  return (
    <>
      <PageHead title="Settings" sub="Pick a part to open it. Each part has its own buttons along the top, with All Settings to come back here." back={false} />
      <SettingsMenu />
    </>
  );
}
