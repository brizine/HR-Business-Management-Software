import { Suspense } from "react";
import { PortalPage } from "@/components/portal-home";

/** The customer portal's Account page. */
export default function Page() {
  return <Suspense><PortalPage view="account" /></Suspense>;
}
