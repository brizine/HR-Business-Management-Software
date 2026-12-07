import * as Location from "expo-location";
import * as Updates from "expo-updates";
import { PHOTO_LOCATION_FROM_VERSION, versionAtLeast } from "@crewdesk/shared";
import { isClockedIn } from "./location";

/**
 * Where a work order photo was taken.
 *
 * It is only ever saved by an installed app whose location permission says so. Version 1.1.0's wording says
 * location is for attendance, so on it this is off and nothing is sent: an ordinary update can't change that
 * wording, only a new version from the App Store or Google Play can. From PHOTO_LOCATION_FROM_VERSION on, a photo
 * taken with the camera while the tech is clocked in carries the phone's position. Never off the clock (the same
 * promise the app makes about location everywhere else), never for a photo picked from the phone's library (the
 * phone isn't where that was taken), and it never asks for permission here.
 */
export const photoLocationOn = () => versionAtLeast(Updates.runtimeVersion, PHOTO_LOCATION_FROM_VERSION);

export async function photoSpot(): Promise<{ lat: number; lng: number; accuracy?: number } | null> {
  if (!photoLocationOn() || !isClockedIn()) return null;
  try {
    if (!(await Location.getForegroundPermissionsAsync()).granted) return null;
    const recent = await Location.getLastKnownPositionAsync({ maxAge: 60_000, requiredAccuracy: 100 });
    const pos = recent ?? await Promise.race([
      Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }),
      new Promise<null>((r) => setTimeout(() => r(null), 6000)),
    ]);
    if (!pos) return null;
    return { lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy: pos.coords.accuracy ?? undefined };
  } catch {
    return null;
  }
}
