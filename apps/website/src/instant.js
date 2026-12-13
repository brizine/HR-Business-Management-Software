// The instant estimate page's script: find the address, shade the lawn on the aerial photo, give your details, then
// Crewdesk makes the estimate and the visitor goes on to it. Loaded on that page only. The map is the site's own, small
// one (photo tiles, drag, pinch, + and −, tap to shade), so the page stays light on a phone.
(() => {
  const root = document.documentElement;
  const API = root.dataset.api || "";
  const BASE = root.dataset.base || "";
  const COMPANY = root.dataset.company || undefined;
  const card = document.querySelector("[data-instant]");
  if (!card) return;
  const $ = (s) => card.querySelector(s);
  const withParams = (url, params) => {
    const u = new URLSearchParams(params || {});
    if (COMPANY) u.set("company", COMPANY);
    const s = u.toString();
    return s ? `${url}?${s}` : url;
  };
  const store = {
    get(k) { try { return JSON.parse(sessionStorage.getItem(k)); } catch { return null; } },
    set(k, v) { try { sessionStorage.setItem(k, JSON.stringify(v)); } catch { /* private browsing */ } },
    drop(k) { try { sessionStorage.removeItem(k); } catch { /* same */ } },
  };
  const post = async (url, body) => {
    let res;
    try {
      res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout ? AbortSignal.timeout(25000) : undefined });
    } catch { return { ok: false, status: 0, data: null }; }
    let data = null;
    try { data = await res.json(); } catch { /* an empty answer */ }
    return { ok: res.ok, status: res.status, data };
  };
  const fmt = (n) => Math.round(n).toLocaleString("en-US");
  const say = (el, text) => { if (!el) return; el.textContent = text || ""; el.hidden = !text; };
  const shownAt = Date.now();
  const toForm = `${BASE}/free-estimate/`;

  let max = Number(card.dataset.max) || 20000;
  let photo = { minZoom: 15, maxZoom: 21, attribution: "" };
  let found = null;

  // ---- The steps ----
  const show = (name) => {
    card.querySelectorAll("[data-step]").forEach((s) => { s.hidden = s.dataset.step !== name; });
    card.querySelectorAll("[data-dot]").forEach((d) => { if (d.dataset.dot === name) d.setAttribute("aria-current", "step"); else d.removeAttribute("aria-current"); });
    const h = card.querySelector(`[data-step="${name}"] h2`);
    if (h) { h.setAttribute("tabindex", "-1"); h.focus({ preventScroll: true }); }
    card.scrollIntoView({ block: "start", behavior: "smooth" });
    if (name === "shade") requestAnimationFrame(() => map.fit());
  };
  const keep = () => store.set("ps-instant", { at: Date.now(), found, shapes, current });

  // ---- Crewdesk's answer for the site: is the instant estimate on, and its largest lawn and photo ----
  const off = () => { card.hidden = true; const box = document.querySelector("[data-instant-off]"); if (box) box.hidden = false; };
  const ready = fetch(withParams(`${API}/public/website/info`), { cache: "no-store" })
    .then((r) => (r.ok ? r.json() : null))
    .then((info) => {
      if (!info) { off(); return false; }
      if (!info.enabled || info.ask !== "instant" || !info.instant) { location.replace(toForm); return false; }
      max = info.instant.maxSqFt || max;
      photo = { ...photo, ...info.instant.photo };
      map.setZooms(photo.minZoom, photo.maxZoom, photo.attribution);
      return true;
    })
    .catch(() => { off(); return false; });

  // ---- Step 1: the address, with suggestions as they type ----
  const input = $("#ie-address");
  const list = $("#ie-list");
  const addrErr = $("#ie-address-err");
  let items = [];
  let active = -1;
  let timer = null;
  let asked = "";
  const close = () => { list.hidden = true; input.setAttribute("aria-expanded", "false"); input.removeAttribute("aria-activedescendant"); active = -1; };
  const mark = (i) => {
    active = i;
    [...list.children].forEach((li, n) => li.setAttribute("aria-selected", String(n === i)));
    if (i >= 0) input.setAttribute("aria-activedescendant", `ie-opt-${i}`); else input.removeAttribute("aria-activedescendant");
  };
  const suggest = async () => {
    const v = input.value.trim();
    if (v.length < 4 || v === asked) { if (v.length < 4) close(); return; }
    asked = v;
    let got = [];
    try { const r = await fetch(withParams(`${API}/public/website/instant/suggest`, { q: v })); got = r.ok ? await r.json() : []; } catch { got = []; }
    if (input.value.trim() !== v) return;
    items = Array.isArray(got) ? got.slice(0, 6) : [];
    list.textContent = "";
    items.forEach((it, i) => {
      const li = document.createElement("li");
      li.id = `ie-opt-${i}`;
      li.setAttribute("role", "option");
      li.textContent = it.label;
      li.addEventListener("mousedown", (e) => { e.preventDefault(); pick(i); });
      list.append(li);
    });
    list.hidden = !items.length;
    input.setAttribute("aria-expanded", String(!!items.length));
    mark(-1);
  };
  const pick = (i) => { input.value = items[i].label; close(); find(); };
  input.addEventListener("input", () => { say(addrErr, ""); clearTimeout(timer); timer = setTimeout(suggest, 250); });
  input.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown" && items.length && !list.hidden) { e.preventDefault(); mark(Math.min(items.length - 1, active + 1)); }
    else if (e.key === "ArrowUp" && items.length && !list.hidden) { e.preventDefault(); mark(Math.max(-1, active - 1)); }
    else if (e.key === "Escape") close();
    else if (e.key === "Enter") { e.preventDefault(); if (active >= 0) pick(active); else { close(); find(); } }
  });
  input.addEventListener("blur", () => setTimeout(close, 150));
  $("[data-find]").addEventListener("click", () => { close(); find(); });

  const findBtn = $("[data-find]");
  async function find() {
    const v = input.value.trim();
    if (v.length < 5) { say(addrErr, "Type your street address"); input.focus(); return; }
    findBtn.disabled = true;
    say(addrErr, "");
    await ready;
    const r = await post(`${API}/public/website/instant/locate`, { address: v, company: COMPANY });
    findBtn.disabled = false;
    if (r.status === 404 && r.data && r.data.code === "instant_off") { location.replace(toForm); return; }
    if (r.status === 429) { say(addrErr, "Too many tries from here just now. Please wait a few minutes, or call us."); return; }
    if (!r.ok) { say(addrErr, "We couldn't look that up just now. Please try again, or call us."); return; }
    if (!r.data.found) { say(addrErr, "We couldn't find that address. Check it, or pick it from the list as you type."); return; }
    if (!r.data.served) {
      say(addrErr, `We don't serve ${r.data.found.label} yet. Call us, or send the request form and we'll let you know.`);
      return;
    }
    // A different address starts the shading again.
    if (!found || found.label !== r.data.found.label) { shapes = []; current = { mode: current.mode, points: [] }; }
    found = r.data.found;
    $("[data-where]").textContent = found.label;
    map.center(found.lat, found.lng, Math.min(photo.maxZoom, 20));
    keep();
    draw();
    show("shade");
  }

  // ---- Step 2: shading the lawn ----
  /** Square feet inside a ring of [lat, lng] points (flat near the lawn; Crewdesk works the true size out itself). */
  const ringSqFt = (pts) => {
    if (pts.length < 3) return 0;
    const k = 111320, c = Math.cos((pts[0][0] * Math.PI) / 180);
    let a = 0;
    for (let i = 0; i < pts.length; i++) {
      const [la1, lo1] = pts[i], [la2, lo2] = pts[(i + 1) % pts.length];
      a += lo1 * k * c * (la2 * k) - lo2 * k * c * (la1 * k);
    }
    return (Math.abs(a) / 2) * 10.7639;
  };
  let shapes = [];
  let current = { mode: "front", points: [] };
  const totals = () => {
    const all = [...shapes, ...(current.points.length >= 3 ? [current] : [])];
    const sum = (mode) => all.filter((s) => s.mode === mode).reduce((n, s) => n + ringSqFt(s.points), 0);
    const front = sum("front"), back = sum("back"), cut = sum("cut");
    return { front, back, cut, total: Math.max(0, front + back - cut) };
  };
  const totalEl = $("[data-total]");
  const shadeErr = $("[data-shade-err]");
  const bigBox = $("[data-too-big]");
  const draw = () => {
    map.drawShapes(shapes, current);
    const t = totals();
    if (!t.total) totalEl.textContent = "Nothing shaded yet.";
    else totalEl.textContent = `Shaded: about ${fmt(t.total)} sq ft${t.front && t.back ? ` (front ${fmt(t.front)}, back ${fmt(Math.max(0, t.back))})` : ""}${t.cut ? `, after ${fmt(t.cut)} sq ft left out` : ""}.`;
    const big = t.total > max;
    bigBox.hidden = !big;
    if (big) bigBox.querySelector("[data-big-words]").textContent = `That's about ${fmt(t.total)} sq ft, more than we price online (${fmt(max)} sq ft).`;
    $("[data-done]").disabled = current.points.length < 3;
    $("[data-undo]").disabled = !current.points.length && !shapes.length;
    $("[data-clear]").disabled = !current.points.length && !shapes.length;
  };
  const finish = () => {
    if (current.points.length < 3) return false;
    shapes.push({ mode: current.mode, points: current.points });
    current = { mode: current.mode, points: [] };
    return true;
  };
  const setMode = (mode) => {
    current.mode = mode;
    card.querySelectorAll("button[data-mode]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.mode === mode)));
    map.setMode(mode);
    draw();
    keep();
  };
  card.querySelectorAll("button[data-mode]").forEach((b) => b.addEventListener("click", () => {
    if (current.points.length >= 3) finish();
    setMode(b.dataset.mode);
  }));
  $("[data-done]").addEventListener("click", () => { if (finish()) { say(shadeErr, ""); draw(); keep(); } });
  $("[data-undo]").addEventListener("click", () => {
    if (current.points.length) current.points.pop();
    else if (shapes.length) { const last = shapes.pop(); current = { mode: last.mode, points: last.points.slice(0, -1) }; setMode(last.mode); }
    draw();
    keep();
  });
  $("[data-clear]").addEventListener("click", () => {
    if (!window.confirm("Clear everything you've shaded and start again?")) return;
    shapes = [];
    current = { mode: "front", points: [] };
    setMode("front");
  });
  const onTap = (lat, lng, near) => {
    say(shadeErr, "");
    if (current.points.length >= 3 && near(current.points[0])) { finish(); draw(); keep(); return; }
    if (current.points.length >= 300) { say(shadeErr, "That's a lot of corners for one area. Tap Done, then start the next area."); return; }
    if (shapes.length >= 39 && !current.points.length) { say(shadeErr, "That's more areas than a lawn needs. Start over and shade it in fewer."); return; }
    current.points.push([lat, lng]);
    draw();
    keep();
  };
  $("[data-next]").addEventListener("click", () => {
    finish();
    draw();
    keep();
    const t = totals();
    if (!shapes.some((s) => s.mode !== "cut")) { say(shadeErr, "Shade your lawn first: tap the corners of your front lawn on the photo."); return; }
    if (t.total < 100) { say(shadeErr, "That's very small for a lawn. Tap around the whole lawn, corner to corner."); return; }
    if (t.total > max) { bigBox.scrollIntoView({ block: "center", behavior: "smooth" }); return; }
    show("details");
  });
  $("[data-back-address]").addEventListener("click", () => show("address"));

  // ---- Step 3: their details, then on to the estimate ----
  const form = $("[data-ie-form]");
  const fail = form.querySelector("[data-fail]");
  const f = form.elements;
  const val = (n) => (f[n] ? f[n].value.trim() : "");
  const fieldErr = (name, message) => {
    const input = f[name];
    if (!input) return;
    if (message) input.setAttribute("aria-invalid", "true"); else input.removeAttribute("aria-invalid");
    say(document.getElementById(`${input.id}-err`), message);
  };
  const tenDigits = (v) => { const d = v.replace(/\D/g, ""); return d.length === 10 || (d.length === 11 && d[0] === "1"); };
  const RULES = {
    firstName: (v) => (v ? "" : "Enter your first name"),
    lastName: (v) => (v ? "" : "Enter your last name"),
    phone: (v) => (tenDigits(v) ? "" : "Enter a 10-digit cell number"),
    email: (v) => (/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v) ? "" : "Enter a valid email address"),
  };
  for (const name of Object.keys(RULES)) {
    if (!f[name]) continue;
    f[name].addEventListener("blur", () => { if (val(name)) fieldErr(name, RULES[name](val(name))); });
    f[name].addEventListener("input", () => { if (f[name].hasAttribute("aria-invalid") && !RULES[name](val(name))) fieldErr(name, ""); });
  }
  $("[data-back-shade]").addEventListener("click", () => show("shade"));
  const detailsErr = $("[data-details-err]");
  const sendBtn = form.querySelector("button[type=submit]");
  const send = async () => {
    let first = null;
    for (const name of Object.keys(RULES)) { const m = RULES[name](val(name)); fieldErr(name, m); if (m && !first) first = f[name]; }
    if (first) { first.focus(); return; }
    sendBtn.disabled = true;
    fail.hidden = true;
    say(detailsErr, "");
    const from = store.get("ps-from") || {};
    const consent = f.textConsent;
    const body = {
      company: COMPANY, address: found.label,
      shapes: shapes.map((s) => (s.mode === "cut"
        ? { kind: "cut", points: s.points.map(([a, b]) => [+a.toFixed(7), +b.toFixed(7)]) }
        : { kind: "turf", zone: s.mode, points: s.points.map(([a, b]) => [+a.toFixed(7), +b.toFixed(7)]) })),
      name: `${val("firstName")} ${val("lastName")}`.trim(), phone: val("phone"), email: val("email"),
      textConsent: !!(consent && consent.checked),
      consentWording: consent ? consent.closest("label").textContent.replace(/\s+/g, " ").trim() : undefined,
      page: location.pathname.slice(BASE.length) || "/", referrer: from.ref || undefined, campaign: from.tags || undefined,
      trap: f.lawn_code.value,
    };
    let r = await post(`${API}/public/website/instant/start`, { ...body, elapsedMs: Date.now() - shownAt });
    if (!r.ok && r.data && r.data.code === "too_fast") { await new Promise((d) => setTimeout(d, 1700)); r = await post(`${API}/public/website/instant/start`, { ...body, elapsedMs: Date.now() - shownAt }); }
    if (r.ok && r.data && r.data.link) {
      store.drop("ps-instant");
      if (window.gtag) window.gtag("event", "generate_lead", { request_kind: "instant", page_path: location.pathname });
      location.href = r.data.link;
      return;
    }
    sendBtn.disabled = false;
    if (r.ok && r.data && r.data.held) { store.drop("ps-instant"); show("held"); return; }
    const code = r.data && r.data.code;
    const words = (r.data && r.data.error) || "";
    if (r.status === 404 && code === "instant_off") { location.replace(toForm); return; }
    if (code === "address_not_found" || code === "outside_area") { say(addrErr, words); show("address"); return; }
    if (code === "far_away" || code === "no_lawn") { say(shadeErr, words); show("shade"); return; }
    if (code === "too_big" || code === "cant_price" || code === "not_ready") { say(detailsErr, words); $("[data-details-alt]").hidden = false; return; }
    if (r.status === 400 && r.data && Array.isArray(r.data.issues)) {
      let shown = false;
      for (const issue of r.data.issues) {
        const key = issue.path && issue.path[0];
        const name = key === "name" ? "firstName" : key;
        if (f[name] && f[name].id) { fieldErr(name, issue.message); if (!shown) f[name].focus(); shown = true; }
      }
      if (shown) return;
    }
    if (r.status === 429) { say(detailsErr, "Too many tries from here just now. Please wait a few minutes, or call us."); return; }
    fail.hidden = false;
    fail.focus();
  };
  form.addEventListener("submit", (e) => { e.preventDefault(); send(); });
  form.querySelector("[data-retry]").addEventListener("click", () => form.requestSubmit());

  // ---- The map: photo tiles in Web Mercator, dragged, pinched or zoomed by button, tapped to shade ----
  const map = (() => {
    const el = $("[data-map]");
    const TILE = 256;
    const layer = document.createElement("div");
    layer.className = "ie-layer";
    const tiles = document.createElement("div");
    tiles.className = "ie-tiles";
    const NS = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(NS, "svg");
    svg.setAttribute("aria-hidden", "true");
    layer.append(tiles, svg);
    const zoomBox = document.createElement("div");
    zoomBox.className = "ie-zoom";
    const zin = Object.assign(document.createElement("button"), { type: "button", textContent: "+", title: "Zoom in" });
    const zout = Object.assign(document.createElement("button"), { type: "button", textContent: "−", title: "Zoom out" });
    zin.setAttribute("aria-label", "Zoom in");
    zout.setAttribute("aria-label", "Zoom out");
    zoomBox.append(zin, zout);
    const attr = document.createElement("div");
    attr.className = "ie-attr";
    el.append(layer, zoomBox, attr);

    let minZ = 15, maxZ = 21, z = 20, cx = 0, cy = 0, w = 0, h = 0;
    let pin = null;
    const cache = new Map();
    const proj = (lat, lng, zz) => {
      const s = TILE * 2 ** zz, r = (lat * Math.PI) / 180;
      return [((lng + 180) / 360) * s, ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * s];
    };
    const unproj = (x, y, zz) => {
      const s = TILE * 2 ** zz, n = Math.PI - (2 * Math.PI * y) / s;
      return [(180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n))), (x / s) * 360 - 180];
    };
    const tileUrl = (zz, x, y) => withParams(`${API}/public/website/instant/photo/${zz}/${x}/${y}.jpg`);
    const toScreen = ([lat, lng]) => { const [x, y] = proj(lat, lng, z); return [x - (cx - w / 2), y - (cy - h / 2)]; };

    const render = () => {
      w = el.clientWidth; h = el.clientHeight;
      if (!w || !h) return;
      const left = cx - w / 2, top = cy - h / 2, n = 2 ** z;
      const want = new Set();
      for (let x = Math.floor(left / TILE); x <= Math.floor((left + w) / TILE); x++) {
        for (let y = Math.max(0, Math.floor(top / TILE)); y <= Math.min(n - 1, Math.floor((top + h) / TILE)); y++) {
          const key = `${z}/${x}/${y}`;
          want.add(key);
          let img = cache.get(key);
          if (!img) {
            img = new Image(TILE, TILE);
            img.alt = "";
            img.decoding = "async";
            img.draggable = false;
            img.addEventListener("error", () => { img.style.visibility = "hidden"; });
            img.src = tileUrl(z, x, y);
            cache.set(key, img);
            tiles.append(img);
          }
          img.style.transform = `translate(${x * TILE - left}px,${y * TILE - top}px)`;
        }
      }
      for (const [key, img] of cache) if (!want.has(key)) { img.remove(); cache.delete(key); }
      zin.disabled = z >= maxZ;
      zout.disabled = z <= minZ;
      paint();
    };

    let drawn = { shapes: [], current: { mode: "front", points: [] } };
    const pts = (ring) => ring.map((p) => toScreen(p).map((v) => v.toFixed(1)).join(",")).join(" ");
    const node = (tag, attrs) => { const x = document.createElementNS(NS, tag); for (const k in attrs) x.setAttribute(k, attrs[k]); return x; };
    const paint = () => {
      svg.textContent = "";
      for (const s of drawn.shapes) {
        svg.append(node("polygon", { points: pts(s.points), class: `s-${s.mode}` }));
        // The shape's size in its middle, once it's big enough on the screen to hold it.
        const scr = s.points.map(toScreen);
        const xs = scr.map((p) => p[0]), ys = scr.map((p) => p[1]);
        if (Math.max(...xs) - Math.min(...xs) > 70 && Math.max(...ys) - Math.min(...ys) > 26) {
          const t = node("text", { x: (xs.reduce((a, b) => a + b, 0) / xs.length).toFixed(1), y: (ys.reduce((a, b) => a + b, 0) / ys.length).toFixed(1), class: "s-label" });
          t.textContent = `${s.mode === "cut" ? "−" : ""}${fmt(ringSqFt(s.points))} sq ft`;
          svg.append(t);
        }
      }
      const c = drawn.current;
      if (c.points.length) {
        svg.append(node(c.points.length >= 3 ? "polygon" : "polyline", { points: pts(c.points), class: `s-${c.mode} s-open` }));
        c.points.forEach((p, i) => {
          const [x, y] = toScreen(p);
          svg.append(node("circle", { cx: x.toFixed(1), cy: y.toFixed(1), r: i === 0 && c.points.length >= 3 ? 11 : 6, class: `s-dot s-${c.mode}${i === 0 && c.points.length >= 3 ? " s-first" : ""}` }));
        });
      }
      if (pin) {
        const [x, y] = toScreen(pin);
        svg.append(node("circle", { cx: x.toFixed(1), cy: y.toFixed(1), r: 7, class: "s-pin" }));
      }
    };

    const zoomAt = (dz, px, py) => {
      const nz = Math.max(minZ, Math.min(maxZ, z + dz));
      if (nz === z) return;
      const k = 2 ** (nz - z);
      const wx = cx - w / 2 + px, wy = cy - h / 2 + py;
      cx = wx * k - px + w / 2;
      cy = wy * k - py + h / 2;
      z = nz;
      render();
    };
    zin.addEventListener("click", () => zoomAt(1, w / 2, h / 2));
    zout.addEventListener("click", () => zoomAt(-1, w / 2, h / 2));
    el.addEventListener("wheel", (e) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      zoomAt(e.deltaY < 0 ? 1 : -1, e.clientX - r.left, e.clientY - r.top);
    }, { passive: false });

    // A tap shades; a drag moves the photo; two fingers zoom.
    const down = new Map();
    let drag = null, pinch = null;
    const local = (e) => { const r = el.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
    el.addEventListener("pointerdown", (e) => {
      if (e.target.closest("button")) return;
      try { el.setPointerCapture(e.pointerId); } catch { /* fine */ }
      down.set(e.pointerId, local(e));
      if (down.size === 1) drag = { at: local(e), cx, cy, t: Date.now(), moved: false };
      else if (down.size === 2) {
        const [a, b] = [...down.values()];
        pinch = { d: Math.hypot(a[0] - b[0], a[1] - b[1]) || 1, mid: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], s: 1, shift: [0, 0] };
        drag = null;
      }
    });
    el.addEventListener("pointermove", (e) => {
      if (!down.has(e.pointerId)) return;
      down.set(e.pointerId, local(e));
      if (pinch && down.size >= 2) {
        const [a, b] = [...down.values()];
        pinch.s = Math.hypot(a[0] - b[0], a[1] - b[1]) / pinch.d;
        const mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
        pinch.shift = [mid[0] - pinch.mid[0], mid[1] - pinch.mid[1]];
        layer.style.transformOrigin = `${pinch.mid[0]}px ${pinch.mid[1]}px`;
        layer.style.transform = `translate(${pinch.shift[0]}px,${pinch.shift[1]}px) scale(${pinch.s})`;
        return;
      }
      if (!drag) return;
      const p = local(e), dx = p[0] - drag.at[0], dy = p[1] - drag.at[1];
      if (!drag.moved && Math.hypot(dx, dy) < 7) return;
      drag.moved = true;
      cx = drag.cx - dx;
      cy = drag.cy - dy;
      render();
    });
    const up = (e) => {
      if (!down.has(e.pointerId)) return;
      const p = local(e);
      down.delete(e.pointerId);
      if (pinch) {
        if (down.size < 2) {
          layer.style.transform = "";
          // The photo moved with the fingers, then zooms in or out a whole step about where they were.
          cx -= pinch.shift[0];
          cy -= pinch.shift[1];
          const dz = Math.round(Math.log2(pinch.s));
          const mid = pinch.mid;
          pinch = null;
          if (dz) zoomAt(dz, mid[0], mid[1]); else render();
          const rest = [...down.values()][0];
          drag = rest ? { at: rest, cx, cy, t: 0, moved: true } : null;
        }
        return;
      }
      if (drag && !drag.moved && e.type === "pointerup" && Date.now() - drag.t < 800) {
        const [lat, lng] = unproj(cx - w / 2 + p[0], cy - h / 2 + p[1], z);
        const near = (q) => { const [x, y] = toScreen(q); return Math.hypot(x - p[0], y - p[1]) < 22; };
        onTap(lat, lng, near);
      }
      drag = null;
    };
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", up);
    window.addEventListener("resize", () => render());

    return {
      setZooms(lo, hi, attribution) { minZ = lo; maxZ = hi; z = Math.max(minZ, Math.min(maxZ, z)); attr.textContent = String(attribution || "").replace(/<[^>]*>/g, "").replace(/\s+/g, " ").trim(); },
      center(lat, lng, zz) { z = Math.max(minZ, Math.min(maxZ, zz)); [cx, cy] = proj(lat, lng, z); pin = [lat, lng]; render(); },
      fit() { render(); },
      setMode(mode) { el.dataset.drawing = mode; },
      drawShapes(s, c) { drawn = { shapes: s, current: c }; paint(); },
    };
  })();

  // ---- Back from the estimate page, or a reload: carry on where they were (for half an hour) ----
  const kept = store.get("ps-instant");
  if (kept && kept.found && Date.now() - kept.at < 30 * 60 * 1000) {
    found = kept.found;
    shapes = Array.isArray(kept.shapes) ? kept.shapes : [];
    current = kept.current && Array.isArray(kept.current.points) ? kept.current : { mode: "front", points: [] };
    input.value = found.label;
    $("[data-where]").textContent = found.label;
    ready.then((ok) => {
      if (!ok) return;
      map.center(found.lat, found.lng, Math.min(photo.maxZoom, 20));
      setMode(current.mode || "front");
      show("shade");
    });
  } else {
    draw();
  }
  map.setMode(current.mode);
})();
