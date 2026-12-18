import type { ReactNode } from "react";
import { View } from "react-native";
import type { MeasureShape } from "@crewdesk/shared";
import { Txt } from "./ui";

/** The browser preview has no satellite map: measuring is in the app on iPhone and iPad (and Android with a map key). */
export type Part = "front" | "back" | "other" | "cut";
export type Drawn = Pick<MeasureShape, "id" | "kind" | "zone" | "points">;
export function totalsOf(_: Drawn[]) { return { net: 0, front: 0, back: 0 }; }
export function MeasureMap({ title, footer }: { center: { lat: number; lng: number }; initial: Drawn[]; onChange: (shapes: Drawn[]) => void; title?: string; footer?: ReactNode }) {
  return (
    <View style={{ flex: 1, padding: 16, gap: 10 }}>
      {title ? <Txt style={{ fontWeight: "700" }}>{title}</Txt> : null}
      <Txt muted>Measuring a lawn needs the satellite map in the app on an iPhone or iPad.</Txt>
      {footer}
    </View>
  );
}
