/** The browser preview can't take a card (Stripe's card box is in the app on phones and tablets). */
export const cardEntryAvailable = false;
export interface CardSetup { clientSecret: string; publishableKey: string; setupIntentId: string }
export async function startCardSetup(_: string): Promise<CardSetup> { throw new Error("Typing a card needs the app on a phone or tablet"); }
export async function confirmCard(_: CardSetup) { throw new Error("Typing a card needs the app on a phone or tablet"); }
export function NewCardField(_: { onComplete: (complete: boolean) => void }) { return null; }
