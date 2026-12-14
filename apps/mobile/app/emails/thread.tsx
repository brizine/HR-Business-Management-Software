import { useLocalSearchParams } from "expo-router";
import { EmailConversation } from "@/components/email-conversation";

/** One customer's emails, on their own screen. */
export default function EmailThread() {
  const params = useLocalSearchParams<{ key: string; name?: string }>();
  return <EmailConversation convKey={params.key} name={params.name} />;
}
