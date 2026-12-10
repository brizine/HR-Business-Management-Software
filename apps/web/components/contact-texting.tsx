"use client";
import { useRouter } from "next/navigation";
import { api } from "@/lib/api";
import { useAction } from "@/lib/hooks";

/**
 * A customer's people and texts: the "Agreed to texts" switch beside each person (the customer, their contacts, a
 * property's contacts), which records their agreement to texts about the service on the customer's record, and a
 * Text button that opens the conversation with a contact's cell phone.
 */

const day = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });

export function TextsAgreed({ who, at, optedOut, cell, path, onChanged }: {
  /** Their name, for the switch's label. */ who: string;
  /** When they agreed (null: no agreement on file). */ at: string | null | undefined;
  optedOut?: string | boolean | null; cell: string | null | undefined;
  /** Where the switch saves: PUT {on}. */ path: string; onChanged: () => void;
}) {
  const act = useAction();
  const blocked = !at && (!!optedOut || !cell);
  const title = optedOut ? `${who} replied STOP. They can be texted again once they reply START.`
    : !cell ? `Add ${who}'s cell phone first.`
    : at ? `Agreed ${day(at)}. Switch it off if they take it back.`
    : "Switch it on once they've said yes to texts about the service (reminders, updates, invoices and estimates). It's kept on the customer's record with the date and your name.";
  return (
    <span className="texts-agreed" data-texts-agreed={who}>
      <label className="switch" title={title}>
        <input type="checkbox" role="switch" aria-label={`${who} agreed to texts`} checked={!!at} disabled={act.busy || blocked}
          onChange={(e) => act.run(async () => { await api(path, { method: "PUT", body: { on: e.target.checked } }); onChanged(); })} />
        <span>{optedOut ? "Replied STOP" : at ? `Agreed to texts ${day(at)}` : "Agreed to texts"}</span>
      </label>
      {act.error && <span className="warn-text" role="alert"> {act.error}</span>}
    </span>
  );
}

/** Opens the conversation with one of the customer's people (filed under the customer) on the Text page. */
export function TextPerson({ customerId, phone, who }: { customerId: string; phone: string; who: string }) {
  const router = useRouter();
  const act = useAction();
  return (
    <>
      <button type="button" className="btn sm" disabled={act.busy} title={`Text ${who}. The conversation is kept with the customer's texts.`}
        onClick={() => act.run(async () => { const t = await api<{ id: string }>("/texting/threads/open", { body: { customerId, phone } }); router.push(`/texts?thread=${t.id}`); })}>Text</button>
      {act.error && <span className="warn-text" role="alert"> {act.error}</span>}
    </>
  );
}
