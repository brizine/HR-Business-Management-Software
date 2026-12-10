"use client";
import { useEffect } from "react";
import { useRouter } from "next/navigation";

/** Customers & Billing became Settings → Company Defaults; old links (and bookmarks) land there, on the same section. */
export default function Moved() {
  const router = useRouter();
  useEffect(() => { router.replace(`/settings/defaults${window.location.hash || "#billing"}`); }, [router]);
  return null;
}
