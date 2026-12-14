/**
 * A customer's current properties, each once. The customer page's list has one row per role, so someone who is both
 * the bill-to and a resident of a house is on it twice; a form that picks a property wants the house once (and with
 * one house, picks it by itself).
 */
export function currentProperties<T extends { id: string; endDate?: string | null }>(list: T[] | null | undefined): T[] {
  const seen = new Set<string>();
  return (list ?? []).filter((p) => !p.endDate && !seen.has(p.id) && (seen.add(p.id), true));
}
