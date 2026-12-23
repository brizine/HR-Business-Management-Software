"use client";
import { PageHead } from "@/components/ui";
import { SettingsTabs } from "@/components/settings-tabs";
import { RecycleBin } from "@/components/recycle-bin";
import { useAuth } from "@/lib/auth";

export default function RecycleBinPage() {
  const { me } = useAuth();
  return (
    <>
      <PageHead title="Recycle Bin" />
      <SettingsTabs />
      {me && me.user.role !== "owner" ? <div className="card"><p style={{ margin: 0 }}>Only the owner can open the Recycle Bin.</p></div> : <RecycleBin />}
    </>
  );
}
