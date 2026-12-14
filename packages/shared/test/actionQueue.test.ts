import { describe, expect, it } from "vitest";
import { actionOutcome, actionPayload, actionQueueCounts, drainActionQueue, enqueueAction, stopWithQueue, visitStopped, visitWorkedMinutes, type ActionOutcome, type QueuedAction } from "../src";

const act = (id: string, visitId: string, kind: QueuedAction["kind"], more: Partial<QueuedAction> = {}): Omit<QueuedAction, "tries" | "refused"> => ({
  id, visitId, kind, at: "2026-12-14T15:00:00.000Z", method: kind === "form" ? "PUT" : "POST", path: `/visits/${visitId}/${kind}`, body: {}, label: kind, ...more,
});
const list = (...as: Omit<QueuedAction, "tries" | "refused">[]) => as.reduce<QueuedAction[]>((q, a) => enqueueAction(q, a), []);
const OK: ActionOutcome = { ok: true };

describe("stop actions waiting on a phone for a signal", () => {
  it("an action is added once, and goes with its id and the time it was tapped", () => {
    const q = enqueueAction(list(act("a", "v1", "arrive", { body: { notes: "x" } })), act("a", "v1", "arrive"));
    expect(q).toHaveLength(1);
    expect(q[0]).toMatchObject({ tries: 0, refused: null });
    expect(actionPayload(q[0])).toEqual({ notes: "x", clientId: "a", at: "2026-12-14T15:00:00.000Z" });
  });

  it("with a signal, everything goes oldest first and the list is saved after each", async () => {
    const order: string[] = [], saves: string[][] = [];
    const r = await drainActionQueue(list(act("a", "v1", "arrive"), act("b", "v1", "complete"), act("c", "v2", "skip")), async (a) => { order.push(a.id); return OK; }, async (next) => { saves.push(next.map((a) => a.id)); });
    expect(order).toEqual(["a", "b", "c"]);
    expect(saves).toEqual([["b", "c"], ["c"], []]);
    expect(r.stopped).toBe("done");
    expect(r.sent.map((a) => a.id)).toEqual(["a", "b", "c"]);
  });

  it("no signal stops the pass: what went is gone, the rest wait", async () => {
    const tried: string[] = [];
    const r = await drainActionQueue(list(act("a", "v1", "arrive"), act("b", "v1", "complete"), act("c", "v2", "skip")), async (a) => { tried.push(a.id); return a.id === "a" ? OK : actionOutcome(null); }, async () => {});
    expect(tried).toEqual(["a", "b"]);
    expect(r.stopped).toBe("offline");
    expect(r.queue.map((a) => [a.id, a.tries, a.refused])).toEqual([["b", 1, null], ["c", 0, null]]);
  });

  it("a form whose photos haven't gone up holds that stop's Completed behind it; other stops carry on", async () => {
    const tried: string[] = [];
    const q = list(act("f", "v1", "form", { needsPhotos: ["p1"] }), act("c", "v1", "complete"), act("s", "v2", "skip"));
    const r = await drainActionQueue(q, async (a) => { tried.push(a.id); return OK; }, async () => {}, (ids) => ids.includes("p1"));
    expect(tried).toEqual(["s"]);
    expect(r.queue.map((a) => a.id)).toEqual(["f", "c"]);
    // Once the photo is up, the form goes, then the Completed.
    const after: string[] = [];
    await drainActionQueue(r.queue, async (a) => { after.push(a.id); return OK; }, async () => {}, () => false);
    expect(after).toEqual(["f", "c"]);
  });

  it("try-again-later holds the rest of that stop; a refusal is kept with why and the rest go", async () => {
    const tried: string[] = [];
    const answers: Record<string, ActionOutcome> = { a: actionOutcome(503, "Busy"), c: actionOutcome(400, "This work order is already completed") };
    const r = await drainActionQueue(list(act("a", "v1", "arrive"), act("b", "v1", "complete"), act("c", "v2", "complete"), act("d", "v3", "skip")), async (x) => { tried.push(x.id); return answers[x.id] ?? OK; }, async () => {});
    expect(tried).toEqual(["a", "c", "d"]);
    expect(r.queue.map((x) => [x.id, x.refused ?? null])).toEqual([["a", null], ["b", null], ["c", "This work order is already completed"]]);
    expect(actionQueueCounts(r.queue)).toEqual({ waiting: 2, refused: 1 });
    expect(actionQueueCounts(r.queue, "v2")).toEqual({ waiting: 0, refused: 1 });
    // Refused ones aren't sent again by themselves.
    const again: string[] = [];
    await drainActionQueue(r.queue, async (x) => { again.push(x.id); return OK; }, async () => {});
    expect(again).toEqual(["a", "b"]);
  });

  it("only the signed-in person's actions go; someone else's wait for them", async () => {
    const tried: string[] = [];
    const q = list(act("a", "v1", "arrive", { by: "tina" }), act("b", "v2", "arrive", { by: "sam" }));
    const r = await drainActionQueue(q, async (x) => { tried.push(x.id); return OK; }, async () => {}, () => false, (x) => x.by === "sam");
    expect(tried).toEqual(["b"]);
    expect(r.queue.map((x) => x.id)).toEqual(["a"]);
  });

  it("a stop shows its waiting actions: Arrived puts it on site, Completed or Skip finishes it", () => {
    const stop = { id: "v1", status: "open", title: "Round 3" };
    expect(stopWithQueue(stop, [])).toMatchObject({ status: "open", waiting: [], refused: [] });
    const arrived = list(act("a", "v1", "arrive", { label: "Arrived" }));
    expect(stopWithQueue(stop, arrived)).toMatchObject({ status: "on_site", waiting: ["Arrived"], title: "Round 3" });
    const done = list(act("a", "v1", "arrive", { label: "Arrived" }), act("b", "v1", "complete", { label: "Completed" }));
    expect(stopWithQueue(stop, done).status).toBe("completed");
    const refused = done.map((x) => (x.id === "b" ? { ...x, refused: "Already completed" } : x));
    expect(stopWithQueue(stop, refused)).toMatchObject({ status: "on_site", waiting: ["Arrived"], refused: [{ id: "b", label: "Completed", why: "Already completed" }] });
    expect(stopWithQueue({ id: "v2", status: "open" }, done).status).toBe("open");
  });

  it("Stop for now and Start again waiting on the phone: stopped, with the time worked up to the tap", () => {
    const stop = { id: "v1", status: "on_site", startedAt: "2026-12-14T14:00:00.000Z", pausedAt: null, resumedAt: null, workedBeforeMinutes: 0 };
    const paused = list(act("p", "v1", "pause", { label: "Stopped for now", at: "2026-12-14T14:40:00.000Z" }));
    const s1 = stopWithQueue(stop, paused);
    expect(s1).toMatchObject({ status: "on_site", pausedAt: "2026-12-14T14:40:00.000Z", workedBeforeMinutes: 40, waiting: ["Stopped for now"] });
    expect(visitStopped(s1)).toBe(true);
    expect(visitWorkedMinutes(s1)).toBe(40);
    // Started again later: worked again from that tap; the 40 minutes before are kept.
    const again = list(act("p", "v1", "pause", { at: "2026-12-14T14:40:00.000Z" }), act("r", "v1", "arrive", { at: "2026-12-14T15:30:00.000Z" }));
    const s2 = stopWithQueue(stop, again);
    expect(s2).toMatchObject({ pausedAt: null, resumedAt: "2026-12-14T15:30:00.000Z", workedBeforeMinutes: 40 });
    expect(visitWorkedMinutes(s2, new Date("2026-12-14T15:45:00.000Z"))).toBe(55);
    // Already stopped on the server: Start again waiting on the phone takes it up; a second Stop for now changes nothing.
    const onServer = { ...stop, pausedAt: "2026-12-14T14:40:00.000Z", workedBeforeMinutes: 40 };
    expect(stopWithQueue(onServer, list(act("r", "v1", "arrive", { at: "2026-12-14T15:00:00.000Z" })))).toMatchObject({ pausedAt: null, resumedAt: "2026-12-14T15:00:00.000Z" });
    expect(stopWithQueue(onServer, list(act("p2", "v1", "pause", { at: "2026-12-14T15:00:00.000Z" })))).toMatchObject({ pausedAt: "2026-12-14T14:40:00.000Z", workedBeforeMinutes: 40 });
    // Completed or Skip ends it.
    expect(stopWithQueue(onServer, list(act("c", "v1", "complete")))).toMatchObject({ status: "completed", pausedAt: null });
    // Stop for now on a stop that hasn't been started does nothing.
    expect(stopWithQueue({ id: "v1", status: "open" }, paused)).toMatchObject({ status: "open", pausedAt: null });
  });
});
