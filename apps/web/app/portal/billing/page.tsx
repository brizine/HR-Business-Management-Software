import { Suspense } from "react";
import { PortalPage } from "@/components/portal-home";

/** The customer portal's Billing page. */
export default function Page() {
  return <Suspense><PortalPage view="billing" /></Suspense>;
}
