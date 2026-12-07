import { describe, expect, it } from "vitest";
import { distanceWords, drainPhotoQueue, enqueuePhoto, photoQueueCounts, photoUploadOutcome, versionAtLeast, type PhotoUploadOutcome, type QueuedPhoto } from "../src";

const photo = (id: string, visitId = "v1"): Omit<QueuedPhoto, "tries" | "refused"> => ({ id, visitId, file: `/docs/photo-queue/${id}.jpg`, name: `${id}.jpg`, label: null, takenAt: "2026-12-07T15:00:00.000Z" });
const queued = (...ids: string[]) => ids.reduce<QueuedPhoto[]>((q, id) => enqueuePhoto(q, photo(id)), []);
const OK: PhotoUploadOutcome = { ok: true };

describe("photos waiting on a phone for a signal", () => {
  it("a photo is added once: the same id twice is the same photo", () => {
    const q = enqueuePhoto(queued("a", "b"), photo("a"));
    expect(q.map((p) => p.id)).toEqual(["a", "b"]);
    expect(q[0]).toMatchObject({ tries: 0, refused: null });
  });

  it("with a signal, every photo goes up oldest first, the list is saved after each, and the phone's copies are cleared", async () => {
    const order: string[] = [], saves: string[][] = [], cleared: string[] = [];
    const r = await drainPhotoQueue(queued("a", "b", "c"), async (p) => { order.push(p.id); return OK; }, async (next) => { saves.push(next.map((p) => p.id)); }, (p) => { cleared.push(p.file); });
    expect(order).toEqual(["a", "b", "c"]);
    expect(saves).toEqual([["b", "c"], ["c"], []]);
    expect(cleared).toEqual(["/docs/photo-queue/a.jpg", "/docs/photo-queue/b.jpg", "/docs/photo-queue/c.jpg"]);
    expect(r).toEqual({ queue: [], sent: 3, stopped: "done" });
  });

  it("no signal stops the pass: what was sent is gone, the rest wait, and nothing is tried twice in one pass", async () => {
    const tried: string[] = [];
    const r = await drainPhotoQueue(queued("a", "b", "c"), async (p) => { tried.push(p.id); return p.id === "a" ? OK : photoUploadOutcome(null); }, async () => {});
    expect(tried).toEqual(["a", "b"]);
    expect(r.stopped).toBe("offline");
    expect(r.sent).toBe(1);
    expect(r.queue.map((p) => [p.id, p.tries, p.refused])).toEqual([["b", 1, null], ["c", 0, null]]);
    // An upload that throws (the connection dropped half way) is no signal too.
    const thrown = await drainPhotoQueue(queued("a"), async () => { throw new Error("Network request failed"); }, async () => {});
    expect(thrown).toMatchObject({ sent: 0, stopped: "offline" });
    expect(thrown.queue[0].tries).toBe(1);
  });

  it("a photo the server refuses stays, marked with why, and isn't tried again by itself; the others still go", async () => {
    const first = await drainPhotoQueue(queued("a", "b"), async (p) => (p.id === "a" ? photoUploadOutcome(400, "A work order can have up to 40 photos and documents") : OK), async () => {});
    expect(first).toMatchObject({ sent: 1, stopped: "done" });
    expect(first.queue).toMatchObject([{ id: "a", refused: "A work order can have up to 40 photos and documents", tries: 1 }]);
    const tried: string[] = [];
    const again = await drainPhotoQueue(first.queue, async (p) => { tried.push(p.id); return OK; }, async () => {});
    expect(tried).toEqual([]);
    expect(again.queue).toHaveLength(1);
    expect(photoQueueCounts(again.queue)).toEqual({ waiting: 0, refused: 1 });
  });

  it("a server hiccup leaves that photo for next time and carries on with the rest", async () => {
    const r = await drainPhotoQueue(queued("a", "b"), async (p) => (p.id === "a" ? photoUploadOutcome(503) : OK), async () => {});
    expect(r).toMatchObject({ sent: 1, stopped: "done" });
    expect(r.queue).toMatchObject([{ id: "a", tries: 1, refused: null }]);
  });

  it("an answer is read the right way", () => {
    expect(photoUploadOutcome(200)).toEqual({ ok: true });
    expect(photoUploadOutcome(null)).toMatchObject({ kind: "offline" });
    expect(photoUploadOutcome(401)).toMatchObject({ kind: "offline", message: "Signed out" });
    expect(photoUploadOutcome(404, "Work order not found")).toEqual({ ok: false, kind: "refused", message: "Work order not found" });
    expect(photoUploadOutcome(429)).toMatchObject({ kind: "retry" });
    expect(photoUploadOutcome(500)).toMatchObject({ kind: "retry" });
  });

  it("counts are for everything, or for one work order", () => {
    const q = [...queued("a", "b"), { ...photo("c", "v2"), tries: 2, refused: "Work order not found" }];
    expect(photoQueueCounts(q)).toEqual({ waiting: 2, refused: 1 });
    expect(photoQueueCounts(q, "v1")).toEqual({ waiting: 2, refused: 0 });
    expect(photoQueueCounts(q, "v2")).toEqual({ waiting: 0, refused: 1 });
  });
});

describe("where a photo was taken", () => {
  it("only an app version whose permission wording covers photos sends it", () => {
    expect(versionAtLeast("1.1.0", "1.2.0")).toBe(false);
    expect(versionAtLeast("1.2.0", "1.2.0")).toBe(true);
    expect(versionAtLeast("1.10.0", "1.2.0")).toBe(true);
    expect(versionAtLeast("2.0", "1.2.0")).toBe(true);
    expect(versionAtLeast(null, "1.2.0")).toBe(false);
    expect(versionAtLeast("", "1.2.0")).toBe(false);
  });
  it("distance is said in round numbers", () => {
    expect(distanceWords(34)).toBe("30 m");
    expect(distanceWords(4)).toBe("4 m");
    expect(distanceWords(450)).toBe("450 m");
    expect(distanceWords(1234)).toBe("1.2 km");
    expect(distanceWords(15600)).toBe("16 km");
  });
});
