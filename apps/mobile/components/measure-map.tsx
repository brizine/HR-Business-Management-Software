import { Fragment, forwardRef, useImperativeHandle, useRef } from "react";
import MapView, { Circle, Marker, Polygon, Polyline, UrlTile, WMSTile, type MapPressEvent, type Region } from "react-native-maps";
import { COLORS, partOf, type Drawn, type Part, type Photo, type Pt } from "@/lib/measure";

export interface MeasureMapHandle {
  /** Moves the map to a spot (a search result), close in. */
  moveTo(lat: number, lng: number): void;
  /** Exactly what's under the crosshair now (the middle of the map on screen), read from the map itself. */
  center(): Promise<Pt | null>;
}

interface Props {
  start: { lat: number; lng: number };
  photo: Photo;
  shapes: Drawn[];
  /** The corners placed so far on the area being traced. */
  points: Pt[];
  part: Part;
  /** Where the crosshair is (the middle of the map): the dashed lines run from the last corner to it and back to the first. */
  aim: Pt;
  /** How big a corner's dot is, in meters on the ground (about 6 points on screen at the current zoom). */
  dotMeters: number;
  /** The corner of the area being traced that's picked to move or remove (drawn bigger, in yellow). */
  selected?: number | null;
  /** The pin on the house being measured (the property's spot, or the address searched for). */
  pin?: Pt | null;
  pinLabel?: string;
  /** The map moved: what's under the crosshair, how much of the world is across it, and whether it has stopped. */
  onMove: (mid: Pt, longitudeDelta: number, settled: boolean) => void;
  /** A tap on the map puts a corner there. */
  onTap: (p: Pt) => void;
}

const ll = (p: Pt) => ({ latitude: p[0], longitude: p[1] });

/**
 * The map for measuring (Apple Maps on iPhone and iPad; Android once a Google key is in place): the chosen aerial photo
 * (the Oklahoma leaf-off photo by default, as on the website's Measure page), the areas traced so far, and the one being
 * traced with dashed lines to the crosshair. Apple's own satellite photo is only shown when it's the photo chosen:
 * under another photo it would show through (leaves on) wherever that photo hasn't loaded yet.
 *
 * The corners are drawn on the map itself (small circles), not as pins: a pin on iPhone and iPad can sit a few points
 * off its spot, and a corner must show exactly where it was placed.
 *
 * What's under the crosshair is read from the screen point in the middle of the map (Apple Maps' own "centre" can sit
 * a few points off it, below the crosshair on an iPad, as it allows for the status bar and the home bar).
 */
export const MeasureMapView = forwardRef<MeasureMapHandle, Props>(function MeasureMapView({ start, photo, shapes, points, part, aim, dotMeters, selected, pin, pinLabel, onMove, onTap }, ref) {
  const map = useRef<MapView>(null);
  const size = useRef({ w: 0, h: 0 });
  // How far the spot under the crosshair is from Apple Maps' "centre", as last measured (used while the map moves).
  const shift = useRef<Pt>([0, 0]);
  /** The spot under the middle of the map view on screen, where the crosshair is. */
  const underCrosshair = async (): Promise<Pt | null> => {
    const { w, h } = size.current;
    if (!map.current || !w || !h) return null;
    try {
      const c = await map.current.coordinateForPoint({ x: w / 2, y: h / 2 });
      return [c.latitude, c.longitude];
    } catch { return null; }
  };
  useImperativeHandle(ref, () => ({
    moveTo: (lat, lng) => map.current?.animateToRegion({ latitude: lat, longitude: lng, latitudeDelta: 0.0012, longitudeDelta: 0.0012 }, 600),
    center: underCrosshair,
  }), []); // eslint-disable-line react-hooks/exhaustive-deps
  const moved = (settled: boolean) => (r: Region) => {
    const guess: Pt = [r.latitude + shift.current[0], r.longitude + shift.current[1]];
    if (!settled) { onMove(guess, r.longitudeDelta, false); return; }
    void underCrosshair().then((at) => {
      if (at) shift.current = [at[0] - r.latitude, at[1] - r.longitude];
      onMove(at ?? guess, r.longitudeDelta, true);
    });
  };
  const tap = (e: MapPressEvent) => { const c = e.nativeEvent.coordinate; onTap([c.latitude, c.longitude]); };
  const color = COLORS[part];
  const own = photo.kind !== "apple";
  return (
    <MapView ref={map} style={{ position: "absolute", top: 0, bottom: 0, left: 0, right: 0 }} mapType="satellite" onPress={tap}
      onLayout={(e) => { size.current = { w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height }; }}
      onRegionChange={moved(false)} onRegionChangeComplete={moved(true)} showsUserLocation showsCompass={false} toolbarEnabled={false}
      rotateEnabled={false} pitchEnabled={false}
      initialRegion={{ latitude: start.lat, longitude: start.lng, latitudeDelta: 0.0012, longitudeDelta: 0.0012 }}>
      {/* Keyed by the photo: switching photos lays the new one down first, then the drawing back on top of it. */}
      <Fragment key={photo.key}>
        {own && photo.kind === "wms" && photo.template ? <WMSTile urlTemplate={photo.template} tileSize={256} maximumZ={22} shouldReplaceMapContent /> : null}
        {own && photo.kind === "tiles" && photo.template ? <UrlTile urlTemplate={photo.template} tileSize={256} maximumZ={22} maximumNativeZ={photo.maxNativeZ ?? 19} shouldReplaceMapContent /> : null}
        {shapes.map((s) => (
          <Polygon key={s.id} coordinates={s.points.map(ll)} strokeColor={COLORS[partOf(s)]} strokeWidth={3} fillColor={`${COLORS[partOf(s)]}47`} />
        ))}
        {points.length > 1 ? <Polyline coordinates={points.map(ll)} strokeColor={color} strokeWidth={3} /> : null}
        {points.length ? (
          <Polyline coordinates={(points.length > 1 ? [points[points.length - 1], aim, points[0]] : [points[0], aim]).map(ll)} strokeColor={color} strokeWidth={2} lineDashPattern={[8, 6]} />
        ) : null}
        {points.map((p, i) => (
          <Circle key={`${i}-${p[0]}-${p[1]}-${i === selected}`} center={ll(p)} radius={i === selected ? dotMeters * 1.8 : dotMeters}
            strokeColor={i === selected ? "#000000" : color} strokeWidth={3} fillColor={i === selected ? "#fde047" : "#ffffff"} />
        ))}
      </Fragment>
      {/* The house being measured: a pin, so you know you're on the right lawn. */}
      {pin ? <Marker coordinate={ll(pin)} pinColor="red" title={pinLabel} tracksViewChanges={false} /> : null}
    </MapView>
  );
});
