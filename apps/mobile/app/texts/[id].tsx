import { useLocalSearchParams, useRouter } from "expo-router";
import { TextConversation } from "@/components/text-conversation";

/** One conversation by text, on its own screen. */
export default function TextThread() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  return <TextConversation id={id} onLeave={() => router.back()} />;
}
