"use client";
import { useEffect } from "react";
import { useRouter } from "next/navigation";

/** The API moved under Settings → Integrations; old links (and bookmarks) land on its section there. */
export default function Moved() {
  const router = useRouter();
  useEffect(() => { router.replace("/settings/integrations#api"); }, [router]);
  return null;
}
