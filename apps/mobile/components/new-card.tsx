import { CardField, confirmSetupIntent, initStripe } from "@stripe/stripe-react-native";
import { api } from "@/lib/api";
import { useTheme } from "./ui";

/** Typing a new card works in the app (version 1.2.0 on); the browser preview has none. */
export const cardEntryAvailable = true;

export interface CardSetup { clientSecret: string; publishableKey: string; setupIntentId: string }

/** Stripe's setup for this property's bill-to, and Stripe's card box made ready with the company's key. */
export async function startCardSetup(propertyId: string): Promise<CardSetup> {
  const s = await api<CardSetup>(`/field/properties/${propertyId}/new-card`, { method: "POST" });
  await initStripe({ publishableKey: s.publishableKey });
  return s;
}

/** Saves the typed card into the setup (Stripe asks the bank to check it, which can show its own screen). */
export async function confirmCard(setup: CardSetup) {
  const { error } = await confirmSetupIntent(setup.clientSecret, { paymentMethodType: "Card" });
  if (error) throw new Error(error.localizedMessage ?? error.message ?? "The card wasn't accepted");
}

/** Stripe's card box: number, expiry, CVC and ZIP. The card number never touches Crewdesk. */
export function NewCardField({ onComplete }: { onComplete: (complete: boolean) => void }) {
  const t = useTheme();
  return (
    <CardField postalCodeEnabled placeholders={{ number: "Card number" }} onCardChange={(d) => onComplete(!!d.complete)}
      cardStyle={{ backgroundColor: t.surface, textColor: t.text, borderColor: t.border, borderWidth: 1, borderRadius: 8, placeholderColor: t.muted }}
      style={{ width: "100%", height: 50 }} />
  );
}
