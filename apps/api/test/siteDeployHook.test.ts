/**
 * The live website is built ahead of time, so a change to what it shows (lawn tips, the company facts) asks its
 * host for a new build through SITE_DEPLOY_HOOK: once, a while after the last change.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { requestLiveRebuild } from "../src/lib/sitePreview";

let server: Server;
let hook = "";
const posts: string[] = [];

beforeAll(async () => {
  server = createServer((req, res) => {
    posts.push(req.method ?? "");
    res.writeHead(req.url === "/refuse" ? 500 : 200).end("{}");
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  hook = `http://127.0.0.1:${(server.address() as AddressInfo).port}/hook`;
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("live website rebuild", () => {
  it("asks nothing when no deploy hook is set", () => {
    expect(requestLiveRebuild("")).toBe(false);
    expect(requestLiveRebuild(undefined)).toBe(false);
  });

  it("asks once, a while after the last of several changes", async () => {
    posts.length = 0;
    expect(requestLiveRebuild(hook, 150)).toBe(true);
    await wait(60);
    requestLiveRebuild(hook, 150);
    await wait(60);
    requestLiveRebuild(hook, 150);
    expect(posts).toEqual([]);
    await wait(400);
    expect(posts).toEqual(["POST"]);
  });

  it("a refusal or an unreachable host is only noted, never thrown", async () => {
    posts.length = 0;
    requestLiveRebuild(hook.replace("/hook", "/refuse"), 10);
    await wait(200);
    expect(posts).toEqual(["POST"]);
    requestLiveRebuild("http://127.0.0.1:1/hook", 10);
    await wait(300);
  });
});
