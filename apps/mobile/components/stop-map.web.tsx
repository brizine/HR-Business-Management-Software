/** The browser preview has no map (the app on iPhone and iPad draws it with Apple Maps). */
export interface MapStop { id: string; n: number; lat: number; lng: number; title: string; address: string; done: boolean }
export const mapAvailable = false;
export function StopMap(_: { stops: MapStop[]; selected?: string | null; onOpen: (id: string) => void; height?: number }) {
  return null;
}
