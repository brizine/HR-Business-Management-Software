import { Suspense } from "react";
import { PortalPage } from "@/components/portal-home";

/** The customer portal's Home page. */
export default function Page() {
  return <Suspense><PortalPage view="home" /></Suspense>;
}
