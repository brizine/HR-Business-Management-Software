/**
 * Email went out about 2 minutes late through Postmark: the mail library picks one of the mail service's addresses at
 * random for each email, and one the server can't reach was waited on for its default 2 minutes. The SMTP address now
 * carries a 10-second connection wait, which the library reads from the address itself.
 */
import { describe, expect, it } from "vitest";
import { createRequire } from "node:module";
import { withConnectionTimeout } from "../src/lib/channels";

const require = createRequire(import.meta.url);
const { parseConnectionUrl } = require("nodemailer/lib/shared") as { parseConnectionUrl: (u: string) => Record<string, unknown> };

describe("the SMTP connection wait", () => {
  it("adds a 10-second wait that the mail library reads, keeping the sign-in exactly as it was", () => {
    const url = withConnectionTimeout("smtp://5f0e2c1a-1111-4222-8333-944455556666:5f0e2c1a-1111-4222-8333-944455556666@smtp.postmarkapp.com:587");
    const o = parseConnectionUrl(url);
    expect(o).toMatchObject({ host: "smtp.postmarkapp.com", port: 587, secure: false, connectionTimeout: 10_000 });
    expect(o.auth).toEqual({ user: "5f0e2c1a-1111-4222-8333-944455556666", pass: "5f0e2c1a-1111-4222-8333-944455556666" });
  });

  it("keeps an encoded mailbox sign-in and the secure port", () => {
    const o = parseConnectionUrl(withConnectionTimeout("smtps://no-reply%40example.com:p%40ss%3Aword!@mail.example.com:465"));
    expect(o).toMatchObject({ host: "mail.example.com", port: 465, secure: true, connectionTimeout: 10_000 });
    expect(o.auth).toEqual({ user: "no-reply@example.com", pass: "p@ss:word!" });
  });

  it("keeps settings already in the address, and a wait set there wins", () => {
    const o = parseConnectionUrl(withConnectionTimeout("smtp://u:p@smtp.example.com:587?pool=true&connectionTimeout=30000"));
    expect(o).toMatchObject({ pool: true, connectionTimeout: 30_000 });
  });
});
