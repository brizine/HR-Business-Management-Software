import { z } from "./zodCompat";

/**
 * "Send us a message" in the customer portal: a few words for the office, about one of a short list of things. It's
 * kept with the customer's emails (so it's in the Emails inbox, unread, and on their timeline), and the office
 * answers it from there.
 */
export const PORTAL_MESSAGE_TOPICS = [
  { key: "service", label: "A service", subject: "A question about a service" },
  { key: "billing", label: "A bill or a payment", subject: "A question about a bill or a payment" },
  { key: "account", label: "My account or details", subject: "A question about my account" },
  { key: "other", label: "Something else", subject: "A message for the office" },
] as const;
export type PortalMessageTopic = (typeof PORTAL_MESSAGE_TOPICS)[number]["key"];
const TOPIC_KEYS = PORTAL_MESSAGE_TOPICS.map((t) => t.key) as [PortalMessageTopic, ...PortalMessageTopic[]];
/** The subject a message goes under (the office's answer is "Re:" this, so it reads right in the customer's mail too). */
export const portalMessageSubject = (topic: PortalMessageTopic) => PORTAL_MESSAGE_TOPICS.find((t) => t.key === topic)!.subject;

export const PORTAL_MESSAGE_MAX = 2000;
/** How many messages one customer can send from the portal in a day. */
export const PORTAL_MESSAGES_A_DAY = 5;

export const portalMessageSchema = z.object({
  customerId: z.string().guid(),
  topic: z.enum(TOPIC_KEYS),
  body: z.string().trim().min(1, "Write your message first").max(PORTAL_MESSAGE_MAX, `Keep it under ${PORTAL_MESSAGE_MAX.toLocaleString("en-US")} characters, or call us`),
});
export type PortalMessageInput = z.infer<typeof portalMessageSchema>;

/** One of their messages as the portal shows it, with what the office answered. */
export interface PortalMessageView {
  id: string; at: string; customerId: string; subject: string; body: string;
  answers: { at: string; by: string | null; body: string }[];
}
