import { z } from "./zodCompat";

/**
 * What a chemical service treats: the lawn, trees and shrubs (beds), or bare ground (fence lines,
 * gravel, a driveway's edges). Each service has one it starts on; a line on a work order, an
 * estimate or a package on a property can change it. Chemical records are made one per treated
 * area, each with its own site, area and products.
 */
export const TREATED_AREAS = ["lawn", "trees_shrubs", "bare_ground"] as const;
export type TreatedArea = (typeof TREATED_AREAS)[number];
export const TREATED_AREA_LABELS: Record<TreatedArea, string> = { lawn: "Lawn", trees_shrubs: "Trees & Shrubs", bare_ground: "Bare Ground" };

export const isTreatedArea = (v: unknown): v is TreatedArea => typeof v === "string" && (TREATED_AREAS as readonly string[]).includes(v);
/** A stored value as a treated area (anything else, or nothing, is the lawn). */
export const asTreatedArea = (v: unknown): TreatedArea => (isTreatedArea(v) ? v : "lawn");
/** "Lawn", "Trees & Shrubs"… (blank for nothing). */
export const treatedAreaLabel = (v: string | null | undefined) => (isTreatedArea(v) ? TREATED_AREA_LABELS[v] : "");

/** On a line: left out, the line takes its service's (else Lawn). */
export const treatedAreaField = { treatedArea: z.enum(TREATED_AREAS).optional() };
