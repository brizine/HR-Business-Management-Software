"use client";
import { Suspense } from "react";
import { DispatchBoard } from "@/components/dispatch/board";

/** Schedule → Dispatch: the dispatch board from the Crewdesk plan (the waiting list's page, for the work that has a day). */
export default function DispatchPage() {
  // The board reads the address (a saved view pinned to the side menu opens with ?view=…).
  return <Suspense><DispatchBoard /></Suspense>;
}
