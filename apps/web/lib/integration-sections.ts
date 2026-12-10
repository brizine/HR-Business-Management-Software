import { useAuth } from "@/lib/auth";

/**
 * Who sees each section of Settings → Integrations (and so who gets its tab: anyone who sees one): accounting,
 * online payments, texting, email replies, Claude and the API.
 */
export function useIntegrationSections() {
  const { can, me } = useAuth();
  return {
    accounting: can("admin", "payroll"),
    stripe: can("admin", "customers"),
    texting: can("manager", "customers") || !!me?.access?.texting,
    emailReplies: can("manager", "customers"),
    claude: me?.user.role === "owner" || !!me?.access?.claude || !!me?.access?.managesPermissions,
    api: can("admin"),
  };
}
