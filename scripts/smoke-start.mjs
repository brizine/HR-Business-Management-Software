// Starts the built server the way production does and checks that it answers. Tests import the
// source, so a problem that only shows in the bundle (such as an import cycle) would otherwise
// reach the live site. Exits non-zero if the server stops or doesn't answer within 60 seconds.
import { spawn } from "node:child_process";

const port = process.env.SMOKE_PORT ?? "3998";
const child = spawn(process.execPath, ["apps/api/dist/start.js"], {
  env: { ...process.env, PORT: port, DISABLE_SCHEDULER: "true" },
  stdio: ["ignore", "inherit", "inherit"],
});
let exited = null;
child.on("exit", (code) => { exited = code ?? 1; });

const deadline = Date.now() + 60_000;
let ok = false;
while (Date.now() < deadline && exited === null) {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/health`);
    if (res.ok) { ok = true; break; }
  } catch { /* not listening yet */ }
  await new Promise((r) => setTimeout(r, 1000));
}
// The website preview is built by `pnpm build` and served by the same process.
let preview = "";
if (ok) {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/site-preview/`);
    const page = await res.text();
    if (!res.ok || !page.includes("<h1>")) preview = `/site-preview/ answered ${res.status}`;
    else if (!/noindex/.test(res.headers.get("x-robots-tag") ?? "")) preview = "/site-preview/ is not marked to stay out of search engines";
  } catch (e) { preview = `/site-preview/ could not be read (${e.message})`; }
}
child.kill();
if (ok && preview) {
  console.error(`✖ The built server does not serve the website preview: ${preview}.`);
  process.exit(1);
}
if (!ok) {
  console.error(exited !== null ? `✖ The built server stopped while starting (exit ${exited}).` : "✖ The built server didn't answer /api/health within 60 seconds.");
  process.exit(1);
}
console.log("✓ The built server starts, answers /api/health and serves the website preview.");
process.exit(0);
