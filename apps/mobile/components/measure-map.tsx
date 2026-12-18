import { Fragment, forwardRef, useImperativeHandle, useRef } from "react";
import { View } from "react-native";
import MapView, { Marker, Polygon, Polyline, UrlTile, WMSTile, type MapPressEvent, type Region } from "react-native-maps";
import { COLORS, partOf, type Drawn, type Part, type Photo, type Pt } from "@/lib/measure";

export interface MeasureMapHandle {
  /** Moves the map to a spot (a search result), close in. */
  moveTo(lat: number, lng: number): void;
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
  /** The map moved: its middle, how much of the world is across it, and whether it has stopped. */
  onMove: (mid: Pt, longitudeDelta: number, settled: boolean) => void;
  /** A tap on the map puts a corner there. */
  onTap: (p: Pt) => void;
}

const ll = (p: Pt) => ({ latitude: p[0], longitude: p[1] });

/**
 * The map for measuring (Apple Maps on iPhone and iPad; Android once a Google key is in place): Apple's satellite map
 * with the chosen aerial photo laid over it (the Oklahoma leaf-off photo by default, as on the website's Measure page),
 * the areas traced so far, and the one being traced with dashed lines to the crosshair.
 */
export const MeasureMapView = forwardRef<MeasureMapHandle, Props>(function MeasureMapView({ start, photo, shapes, points, part, aim, onMove, onTap }, ref) {
  const map = useRef<MapView>(null);
  useImperativeHandle(ref, () => ({
    moveTo: (lat, lng) => map.current?.animateToRegion({ latitude: lat, longitude: lng, latitudeDelta: 0.0012, longitudeDelta: 0.0012 }, 600),
  }), []);
  const moved = (settled: boolean) => (r: Region) => onMove([r.latitude, r.longitude], r.longitudeDelta, settled);
  const tap = (e: MapPressEvent) => { const c = e.nativeEvent.coordinate; onTap([c.latitude, c.longitude]); };
  const color = COLORS[part];
  return (
    <MapView ref={map} style={{ position: "absolute", top: 0, bottom: 0, left: 0, right: 0 }} mapType="satellite" onPress={tap}
      onRegionChange={moved(false)} onRegionChangeComplete={moved(true)} showsUserLocation showsCompass={false} toolbarEnabled={false}
      rotateEnabled={false} pitchEnabled={false}
      initialRegion={{ latitude: start.lat, longitude: start.lng, latitudeDelta: 0.0012, longitudeDelta: 0.0012 }}>
      {/* Keyed by the photo: switching photos lays the new one down first, then the drawing back on top of it. */}
      <Fragment key={photo.key}>
        {photo.kind === "wms" && photo.template ? <WMSTile urlTemplate={photo.template} tileSize={256} maximumZ={22} /> : null}
        {photo.kind === "tiles" && photo.template ? <UrlTile urlTemplate={photo.template} tileSize={256} maximumZ={22} maximumNativeZ={photo.maxNativeZ ?? 19} /> : null}
        {shapes.map((s) => (
          <Polygon key={s.id} coordinates={s.points.map(ll)} strokeColor={COLORS[partOf(s)]} strokeWidth={3} fillColor={`${COLORS[partOf(s)]}47`} />
        ))}
        {points.length > 1 ? <Polyline coordinates={points.map(ll)} strokeColor={color} strokeWidth={3} /> : null}
        {points.length ? (
          <Polyline coordinates={(points.length > 1 ? [points[points.length - 1], aim, points[0]] : [points[0], aim]).map(ll)} strokeColor={color} strokeWidth={2} lineDashPattern={[8, 6]} />
        ) : null}
      </Fragment>
      {points.map((p, i) => (
        <Marker key={`${i}-${p[0]}-${p[1]}`} coordinate={ll(p)} anchor={{ x: 0.5, y: 0.5 }} tracksViewChanges={false}>
          <View style={{ width: 14, height: 14, borderRadius: 7, backgroundColor: "#ffffff", borderWidth: 3, borderColor: color }} />
        </Marker>
      ))}
    </MapView>
  );
});
