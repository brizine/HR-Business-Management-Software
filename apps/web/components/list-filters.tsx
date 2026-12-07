"use client";
import { useEffect, useState } from "react";
import { useApi } from "@/lib/hooks";
import { useTags } from "./customers";

/**
 * Two filters the invoice and estimate lists share: a tag (on the customer who's billed, or on the property) and
 * the property's Map Code. Like the Properties list's own: pick a tag, and type a Map Code or "none".
 */
export function TagAndMapCode({ tag, mapCode, onChange }: { tag: string; mapCode: string; onChange: (patch: { tag?: string; mapCode?: string }) => void }) {
  const { tags } = useTags();
  const codes = useApi<{ codes: { code: string; name: string | null }[] }>("/map-codes/summary");
  // The Map Code is typed: it's sent on when the typing stops.
  const [typed, setTyped] = useState(mapCode);
  useEffect(() => { setTyped(mapCode); }, [mapCode]);
  useEffect(() => { const t = setTimeout(() => { if (typed.trim() !== mapCode) onChange({ mapCode: typed.trim() }); }, 300); return () => clearTimeout(t); }, [typed]); // eslint-disable-line react-hooks/exhaustive-deps
  const shown = tags.filter((t) => !t.archived || t.id === tag);
  return (
    <>
      <label>Tag
        <select aria-label="Tag" value={tag} onChange={(e) => onChange({ tag: e.target.value })} title="On the customer who's billed, or on the property">
          <option value="">Any tag</option>
          {shown.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
        </select>
      </label>
      <label>Map Code
        <input aria-label="Map Code" value={typed} list="list-filter-map-codes" placeholder="e.g. 80, or none" onChange={(e) => setTyped(e.target.value)} style={{ width: 150 }} />
        <datalist id="list-filter-map-codes">
          {(codes.data?.codes ?? []).map((c) => <option key={c.code} value={c.code}>{c.name ?? ""}</option>)}
        </datalist>
      </label>
    </>
  );
}
