/**
 * A file whose record is there but whose contents are gone (deleted from the folder or bucket, or never copied over in
 * a move): opening it says so. It used to be a server error.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app";
import { db, pool } from "../src/db";
import { documents } from "../src/db/schema";
import { FILE_MISSING, storage } from "../src/lib/storage";

let app: FastifyInstance;
const suffix = Date.now();
let token = "";
let companyId = "";
const get = (url: string) => app.inject({ method: "GET", url, headers: { authorization: `Bearer ${token}` } });

beforeAll(async () => {
  app = await buildApp({ logger: false });
  const signup = await app.inject({ method: "POST", url: "/auth/signup", payload: { companyName: "Gone Co", firstName: "Mia", lastName: "Owner", email: `owner-${suffix}@gone.test`, password: "password123" } });
  token = signup.json().token;
  companyId = (await get("/auth/me")).json().company.id;
});

afterAll(async () => {
  await app.close();
  await pool.end();
});

describe("a stored file that is missing", () => {
  it("reading it is a 404 with words that say what happened, not a server error", async () => {
    await expect(storage.get(`nowhere/${suffix}/gone.pdf`)).rejects.toMatchObject({ statusCode: 404, message: FILE_MISSING, code: "file_missing" });
  });

  it("downloading a document whose contents are gone says so; one that is there still downloads", async () => {
    const key = `documents/${companyId}/${suffix}-here.txt`;
    await storage.put(key, Buffer.from("still here"));
    const [here, gone] = await db.insert(documents).values([
      { companyId, storageKey: key, name: "Here.txt", mimeType: "text/plain", sizeBytes: 10, category: "general" },
      { companyId, storageKey: `documents/${companyId}/${suffix}-gone.txt`, name: "Gone.txt", mimeType: "text/plain", sizeBytes: 10, category: "general" },
    ]).returning();
    const ok = await get(`/documents/${here.id}/download`);
    expect(ok.statusCode).toBe(200);
    expect(ok.body).toBe("still here");
    const missing = await get(`/documents/${gone.id}/download`);
    expect(missing.statusCode).toBe(404);
    expect(missing.json()).toMatchObject({ error: FILE_MISSING, code: "file_missing" });
    // The answer is a message to read, not a file to save under the document's name.
    expect(missing.headers["content-type"]).toMatch(/application\/json/);
    expect(missing.headers["content-disposition"]).toBeUndefined();
    // Opened in its own browser tab (a link, which asks for a page): the same words as a page to read.
    const tab = await app.inject({ method: "GET", url: `/documents/${gone.id}/download`, headers: { authorization: `Bearer ${token}`, accept: "text/html,application/xhtml+xml,*/*;q=0.8" } });
    expect(tab.statusCode).toBe(404);
    expect(tab.headers["content-type"]).toMatch(/text\/html/);
    expect(tab.body).toContain("contents are missing from storage");
    expect(tab.body).not.toContain("{");
    // Taking the file away afterwards gives the same answer.
    await storage.remove(key);
    expect((await get(`/documents/${here.id}/download`)).statusCode).toBe(404);
  });
});
