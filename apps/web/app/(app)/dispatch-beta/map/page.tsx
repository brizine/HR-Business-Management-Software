"use client";
import { BetaDispatch } from "@/components/dispatch/beta";

/** New Dispatch's map in a window of its own (opened from the map's top right button), for a second monitor. */
export default function DispatchMapWindowPage() {
  return <BetaDispatch role="map" />;
}
