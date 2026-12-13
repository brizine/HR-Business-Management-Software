// The site's one script: the phone menu, the live "open or waiting list" state, the customer quotes, the forms and the job application.
// Every page works without it except the forms, which then ask the visitor to call.
(() => {
  const root = document.documentElement;
  const API = root.dataset.api || "";
  const BASE = root.dataset.base || "";
  const COMPANY = root.dataset.company || undefined;
  const withCompany = (url) => (COMPANY ? `${url}?company=${COMPANY}` : url);
  const store = {
    get(k) { try { return JSON.parse(sessionStorage.getItem(k)); } catch { return null; } },
    set(k, v) { try { sessionStorage.setItem(k, JSON.stringify(v)); } catch { /* private browsing: carry on without it */ } },
    drop(k) { try { sessionStorage.removeItem(k); } catch { /* same */ } },
  };
  const post = async (url, body) => {
    const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout ? AbortSignal.timeout(20000) : undefined });
    let data = null;
    try { data = await res.json(); } catch { /* an empty answer */ }
    return { ok: res.ok, status: res.status, data };
  };
  const wait = (ms) => new Promise((done) => setTimeout(done, ms));

  // ---- Menu (phones) ----
  const menuBtn = document.querySelector(".menu-btn");
  const nav = document.getElementById("nav");
  if (menuBtn && nav) {
    const set = (open) => { nav.classList.toggle("open", open); menuBtn.setAttribute("aria-expanded", String(open)); };
    menuBtn.addEventListener("click", () => set(!nav.classList.contains("open")));
    document.addEventListener("keydown", (e) => { if (e.key === "Escape" && nav.classList.contains("open")) { set(false); menuBtn.focus(); } });
  }

  // ---- Years in business and the copyright year: counted from today's date, so they turn over each January by themselves ----
  // The page is built with the numbers of the day it was built; they only ever go up from there.
  const today = new Date();
  const raise = (el, n) => { const built = Number(el.textContent); if (n > built && n < built + 50) el.textContent = String(n); };
  document.querySelectorAll("[data-years-since]").forEach((el) => {
    const [year, month] = el.dataset.yearsSince.split("-").map(Number);
    raise(el, today.getFullYear() - year - (today.getMonth() + 1 < month ? 1 : 0));
  });
  document.querySelectorAll("[data-year]").forEach((el) => raise(el, today.getFullYear()));

  // ---- Lawn Tips: this season's tips marked "In season now" ----
  // The office's own order (data-tips="as-set") is left as it is; only the site's own tips, which nobody has
  // ordered, are put with this season's first.
  const tipsBox = document.querySelector("[data-tips]");
  if (tipsBox) {
    const season = ["winter", "winter", "spring", "spring", "spring", "summer", "summer", "summer", "fall", "fall", "fall", "winter"][today.getMonth()];
    const tips = [...tipsBox.querySelectorAll("[data-seasons]")];
    const now = (el) => el.dataset.seasons.split(" ").includes(season);
    tips.forEach((el) => { const mark = el.querySelector(".tip-now"); if (mark) mark.hidden = !now(el); });
    if (tipsBox.dataset.tips === "season-first") tipsBox.append(...tips.filter(now), ...tips.filter((el) => !now(el)));
  }

  // ---- Where the visit came from: noted once, sent with a request ----
  if (!store.get("ps-from")) {
    const q = new URLSearchParams(location.search);
    const tags = ["utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content", "gclid"].filter((k) => q.get(k)).map((k) => `${k}=${q.get(k)}`).join("&");
    let ref = "";
    try { if (document.referrer && new URL(document.referrer).host !== location.host) ref = document.referrer; } catch { /* no referrer */ }
    store.set("ps-from", { ref: ref.slice(0, 500), tags: tags.slice(0, 300) });
  }

  // ---- Open or waiting list, and the Text button ----
  // The page was built with the answer of its day. Crewdesk is asked again on every page, so a flip of the switch shows on
  // the next one; the last answer is kept so that page starts out right, and counts only when it is newer than the page.
  const apply = (info) => {
    if (!info || !info.enabled) return;
    root.classList.toggle("wait", info.accepting !== "open");
    // The instant estimate on: the estimate forms offer it first, and the Free Estimate buttons go to it.
    const instant = info.ask === "instant";
    root.classList.toggle("instant", instant);
    document.querySelectorAll("[data-est-link]").forEach((a) => {
      if (!a.dataset.formHref) a.dataset.formHref = a.getAttribute("href");
      a.setAttribute("href", instant ? `${BASE}/instant-estimate/` : a.dataset.formHref);
    });
    const digits = String(info.textNumber || "").replace(/\D/g, "").replace(/^1(?=\d{10}$)/, "");
    const has = digits.length === 10;
    // "Call or Text" beside the office's number when it is the number that takes texts; otherwise the number to text is shown by itself.
    const same = has && `+1${digits}` === root.dataset.phone;
    root.classList.toggle("has-text", has);
    root.classList.toggle("text-same", same);
    root.classList.toggle("text-other", has && !same);
    if (has) {
      document.querySelectorAll("[data-text-link]").forEach((a) => { a.href = `sms:+1${digits}`; });
      document.querySelectorAll("[data-text-number]").forEach((el) => { el.textContent = `${digits.slice(0, 3)}-${digits.slice(3, 6)}-${digits.slice(6)}`; });
    }
  };
  const kept = store.get("ps-info");
  if (kept && kept.info && kept.at > Number(root.dataset.built || 0)) apply(kept.info);
  if (API) {
    fetch(withCompany(`${API}/public/website/info`), { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).then((info) => {
      // Crewdesk's clock says when the answer was given, so a visitor's wrong clock can't make an old answer look new.
      if (info) { store.set("ps-info", { at: Number(info.asOf) || Date.now(), info }); apply(info); }
    }).catch(() => { /* the page keeps what it was built with */ });
  }

  // ---- What our customers say: one quote at a time, moved by the dots, a swipe, or by itself ----
  document.querySelectorAll("[data-quotes]").forEach((box) => {
    const track = box.querySelector("ul");
    const dots = [...box.querySelectorAll(".dots button")];
    if (!track || dots.length < 2) return;
    let at = 0;
    const show = (i, smooth) => {
      at = (i + dots.length) % dots.length;
      track.scrollTo({ left: track.clientWidth * at, behavior: smooth ? "smooth" : "auto" });
      dots.forEach((d, n) => d.setAttribute("aria-current", String(n === at)));
    };
    dots.forEach((d, n) => d.addEventListener("click", () => { stop(); show(n, true); }));
    track.addEventListener("scroll", () => {
      const n = Math.round(track.scrollLeft / Math.max(1, track.clientWidth));
      if (n !== at && n >= 0 && n < dots.length) { at = n; dots.forEach((d, k) => d.setAttribute("aria-current", String(k === at))); }
    }, { passive: true });
    let timer = null;
    const stop = () => { if (timer) { clearInterval(timer); timer = null; } };
    const calm = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (!calm) {
      timer = setInterval(() => show(at + 1, true), 6000);
      ["pointerdown", "focusin", "mouseenter"].forEach((ev) => box.addEventListener(ev, stop));
    }
  });

  // ---- Shared by every form ----
  const setError = (input, message, where) => {
    const p = where || document.getElementById(`${input.id}-err`);
    if (input) { if (message) input.setAttribute("aria-invalid", "true"); else input.removeAttribute("aria-invalid"); }
    if (p) { p.textContent = message || ""; p.hidden = !message; }
  };
  const tenDigits = (v) => { const d = v.replace(/\D/g, ""); return d.length === 10 || (d.length === 11 && d[0] === "1"); };
  const emailOk = (v) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v);
  const RULES = {
    firstName: (v) => (v ? "" : "Enter your first name"),
    lastName: (v) => (v ? "" : "Enter your last name"),
    street: (v) => (v.length >= 4 ? "" : "Enter your street address"),
    zip: (v) => (/^\d{5}$/.test(v) ? "" : "Enter a 5-digit ZIP code"),
    phone: (v) => (tenDigits(v) ? "" : "Enter a 10-digit phone number"),
    email: (v) => (emailOk(v) ? "" : "Enter a valid email address"),
    message: (v) => (v ? "" : "Tell us how we can help"),
  };
  /** What is wrong with a box, if anything: an empty box that may be left empty is fine. */
  const problem = (input) => {
    const v = input.value.trim();
    if (!v && !input.required) return "";
    return RULES[input.name] ? RULES[input.name](v) : "";
  };
  /** Checks the form's boxes, shows what's wrong beside each, and puts the cursor in the first one. */
  const checkAll = (form) => {
    let first = null;
    for (const name of Object.keys(RULES)) {
      const input = form.elements[name];
      if (!input || !input.id) continue;
      const message = problem(input);
      setError(input, message);
      if (message && !first) first = input;
    }
    return first;
  };
  const watch = (form) => {
    for (const name of Object.keys(RULES)) {
      const input = form.elements[name];
      if (!input || !input.id) continue;
      input.addEventListener("blur", () => { if (input.value.trim()) setError(input, problem(input)); });
      input.addEventListener("input", () => { if (input.hasAttribute("aria-invalid") && !problem(input)) setError(input, ""); });
    }
  };
  /** What Crewdesk said was wrong, beside the box it's about. Returns whether any of it could be shown. */
  const showIssues = (form, issues) => {
    let shown = false;
    for (const issue of issues || []) {
      const key = issue.path && issue.path[0];
      const input = form.elements[key === "name" ? "firstName" : key];
      if (input && input.id) { setError(input, issue.message); if (!shown) input.focus(); shown = true; }
    }
    return shown;
  };
  const busy = (form, on) => form.querySelectorAll("button[type=submit]").forEach((b) => { b.disabled = on; });
  /** Sends once more a moment later when Crewdesk says it came too fast for a person (a filled-in-by-the-browser form can). */
  const sendPatiently = async (url, body, shownAt) => {
    let r = await post(url, { ...body, elapsedMs: Date.now() - shownAt });
    if (!r.ok && r.data && r.data.code === "too_fast") { await wait(1700); r = await post(url, { ...body, elapsedMs: Date.now() - shownAt }); }
    return r;
  };

  // ---- The site's forms: a free estimate, a message, an online account, starting service ----
  document.querySelectorAll("form[data-form]").forEach((form) => {
    const shownAt = Date.now();
    const kind = form.dataset.kind || "estimate";
    const fail = form.querySelector("[data-fail]");
    const f = form.elements;
    const value = (name) => (f[name] && typeof f[name].value === "string" ? f[name].value.trim() : "");
    watch(form);

    const send = async () => {
      let first = checkAll(form);
      const boxes = [...form.querySelectorAll("input[name=services]")];
      const ticked = boxes.filter((b) => b.checked).map((b) => b.value);
      if (boxes.length) {
        const where = form.querySelector("[id$='-services-err']");
        const message = ticked.length ? "" : "Choose at least one service";
        setError(null, message, where);
        if (message && !first) first = boxes[0];
      }
      if (f.agree) {
        const message = f.agree.checked ? "" : "Please tick the box to agree";
        setError(f.agree, message);
        if (message && !first) first = f.agree;
      }
      if (first) { first.focus(); return; }
      busy(form, true);
      fail.hidden = true;
      const from = store.get("ps-from") || {};
      const consent = f.textConsent;
      try {
        const r = await sendPatiently(`${API}/public/website/requests`, {
          company: COMPANY, kind,
          name: `${value("firstName")} ${value("lastName")}`.trim(),
          street: value("street") || undefined, zip: value("zip") || undefined, phone: value("phone"), email: value("email") || undefined,
          yard: f.yard ? f.yard.value : undefined, message: value("message") || undefined,
          textConsent: !!(consent && consent.checked),
          consentWording: consent ? consent.closest("label").textContent.replace(/\s+/g, " ").trim() : undefined,
          service: form.dataset.service || undefined, services: ticked.length ? ticked : undefined,
          page: location.pathname.slice(BASE.length) || "/", referrer: from.ref || undefined, campaign: from.tags || undefined,
          trap: f.lawn_code.value,
        }, shownAt);
        if (!r.ok) {
          if (r.status === 400 && showIssues(form, r.data && r.data.issues)) { busy(form, false); return; }
          throw new Error("not saved");
        }
        store.set("ps-req", { kind: r.data.kind });
        if (window.gtag) window.gtag("event", "generate_lead", { request_kind: r.data.kind, page_path: location.pathname });
        location.href = `${BASE}/thank-you/`;
      } catch {
        fail.hidden = false;
        fail.focus();
        busy(form, false);
      }
    };

    form.addEventListener("submit", (e) => { e.preventDefault(); send(); });
    form.querySelector("[data-retry]").addEventListener("click", () => form.requestSubmit());
  });

  // ---- The thank-you page adds a line for someone who joined the waiting list ----
  const thanks = document.querySelector("[data-thanks]");
  if (thanks) {
    const req = store.get("ps-req");
    if (req) {
      root.classList.toggle("wait", req.kind === "waitlist");
      const line = thanks.querySelector("[data-thanks-wait]");
      if (line) line.hidden = req.kind !== "waitlist";
      store.drop("ps-req");
    }
  }

  // ---- Employment: the jobs switched on in Crewdesk as they are now, and the application that is signed ----
  const jobsBox = document.querySelector("[data-jobs]");
  const applyForm = document.querySelector("[data-apply-form]");
  // Each job's application (its questions and the statement signed), by job; the page comes with the ones it was built with.
  const careers = { jobs: new Map(), general: null, company: "" };
  const takeCareers = (d) => {
    // The page's own name for the company comes first; Crewdesk's is for a page that came without one.
    if (d && d.company && !careers.company) careers.company = d.company;
    for (const j of (d && d.jobs) || []) careers.jobs.set(j.id, j);
    careers.general = (d && d.general) || null;
    if (careers.general) careers.jobs.set(careers.general.id, careers.general);
  };
  try { takeCareers(JSON.parse(document.getElementById("careers-data").textContent)); } catch { /* no jobs came with the page */ }

  const el = (tag, attrs, ...kids) => {
    const x = document.createElement(tag);
    for (const k of Object.keys(attrs || {})) { if (attrs[k] === true) x.setAttribute(k, ""); else if (attrs[k] !== false && attrs[k] != null) x.setAttribute(k, attrs[k]); }
    x.append(...kids);
    return x;
  };
  // A posting as Crewdesk drew it from the office's builder, as nodes for the page. Crewdesk cleans the words before
  // they are kept; anything that could run is taken out here all the same, and links to the site's own pages point at them.
  const builtNodes = (html) => {
    const doc = new DOMParser().parseFromString(String(html || ""), "text/html");
    doc.querySelectorAll("script,style,iframe,object,embed,form,input,button,link,meta,base").forEach((n) => n.remove());
    doc.querySelectorAll("*").forEach((n) => {
      for (const at of [...n.attributes]) {
        const v = at.value.trim();
        if (/^on/i.test(at.name) || ((at.name === "href" || at.name === "src") && /^(javascript|data|vbscript):/i.test(v))) n.removeAttribute(at.name);
        else if ((at.name === "href" || at.name === "src") && /^\/(?!\/)/.test(v)) n.setAttribute(at.name, BASE + v);
      }
    });
    return [...doc.body.childNodes];
  };
  // A box to sign in with a finger, a pen or a mouse. Kept as its strokes, in the size the box was when it was signed.
  const signPad = (svg, onSigned) => {
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    for (const [k, v] of [["fill", "none"], ["stroke", "#111"], ["stroke-width", "2"], ["stroke-linecap", "round"], ["stroke-linejoin", "round"], ["vector-effect", "non-scaling-stroke"]]) path.setAttribute(k, v);
    svg.append(path);
    let size = null;
    let d = "";
    let drawing = false;
    const n = (v) => Math.round(v * 10) / 10;
    const point = (e) => {
      const r = svg.getBoundingClientRect();
      if (!size) { size = { w: Math.max(20, Math.round(r.width)), h: Math.max(20, Math.round(r.height)) }; svg.setAttribute("viewBox", `0 0 ${size.w} ${size.h}`); }
      return { x: n((e.clientX - r.left) * (size.w / r.width)), y: n((e.clientY - r.top) * (size.h / r.height)) };
    };
    const show = () => { path.setAttribute("d", d); svg.classList.toggle("signed", !!d); if (d && onSigned) onSigned(); };
    svg.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      try { svg.setPointerCapture(e.pointerId); } catch { /* an older browser: the stroke ends at the box's edge */ }
      drawing = true;
      const p = point(e);
      // A tap leaves a dot.
      d += `${d ? " " : ""}M${p.x} ${p.y} L${n(p.x + 0.6)} ${n(p.y + 0.6)}`;
      show();
    });
    svg.addEventListener("pointermove", (e) => {
      if (!drawing || d.length > 100000) return;
      const p = point(e);
      d += ` L${p.x} ${p.y}`;
      show();
    });
    const up = () => { drawing = false; };
    svg.addEventListener("pointerup", up);
    svg.addEventListener("pointercancel", up);
    return {
      value: () => (d && size ? { w: size.w, h: size.h, d } : null),
      clear: () => { d = ""; size = null; svg.removeAttribute("viewBox"); show(); },
    };
  };
  const signWrap = (labelId, onSigned) => {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("class", "signbox");
    svg.setAttribute("role", "img");
    svg.setAttribute("aria-labelledby", labelId);
    const pad = signPad(svg, onSigned);
    const clear = el("button", { type: "button", class: "signclear" }, "Clear");
    clear.addEventListener("click", pad.clear);
    return { pad, box: el("div", { class: "signwrap" }, svg, clear) };
  };

  // The job's own questions, drawn from its application in Crewdesk; signature questions keep their boxes here.
  let pads = new Map();
  const drawQuestions = (box, def) => {
    box.textContent = "";
    pads = new Map();
    for (const s of (def && def.sections) || []) {
      if (s.name) box.append(el("h4", { class: "q-sec" }, s.name));
      for (const f of s.fields) {
        const id = `q-${f.id}`;
        const label = f.label + (f.required ? " *" : "");
        let field;
        if (f.type === "yesno" || f.type === "checkbox") {
          const list = el("div", { class: f.type === "yesno" ? "q-list q-inline" : "q-list" });
          for (const o of f.options) list.append(el("label", { class: "check" }, el("input", { type: f.type === "yesno" ? "radio" : "checkbox", name: id, value: o.id }), el("span", null, o.label)));
          field = el("fieldset", { class: "field" }, el("legend", null, label), list);
        } else if (f.type === "signature") {
          const made = signWrap(`${id}-l`, () => { const note = field.querySelector(".err"); note.textContent = ""; note.hidden = true; });
          pads.set(f.id, made.pad);
          field = el("div", { class: "field", tabindex: "-1" }, el("label", { id: `${id}-l` }, label), made.box);
        } else {
          const input = f.type === "textarea" ? el("textarea", { id, maxlength: "4000" })
            : f.type === "dropdown" ? el("select", { id }, el("option", { value: "" }, "Select an option..."), ...f.options.map((o) => el("option", { value: o.id }, o.label)))
            : el("input", { id, type: f.type === "date" ? "date" : "text", maxlength: "500", inputmode: f.type === "number" ? "decimal" : null });
          field = el("div", { class: "field" }, el("label", { for: id }, label), input);
        }
        field.dataset.q = f.id;
        field.append(el("p", { class: "err", hidden: true }));
        box.append(field);
      }
    }
  };
  // What was answered, with what is still needed marked beside its question. `first` is the first question to go back to.
  const readAnswers = (box, def) => {
    const answers = {};
    const signatures = {};
    let first = null;
    for (const f of ((def && def.sections) || []).flatMap((s) => s.fields)) {
      const field = box.querySelector(`[data-q="${f.id}"]`);
      if (!field) continue;
      let v = "";
      if (f.type === "checkbox") v = [...field.querySelectorAll("input:checked")].map((i) => i.value);
      else if (f.type === "yesno") v = (field.querySelector("input:checked") || { value: "" }).value;
      else if (f.type === "signature") v = pads.get(f.id) ? pads.get(f.id).value() : null;
      else v = field.querySelector("input,select,textarea").value.trim();
      const has = Array.isArray(v) ? v.length > 0 : !!v;
      if (has && f.type === "signature") signatures[f.id] = v;
      else if (has) answers[f.id] = v;
      let message = f.required && !has ? (f.type === "signature" ? "Please sign here" : "Please answer this") : "";
      if (!message && has && f.type === "number" && !/^-?[\d,]{1,15}(\.\d{1,6})?$/.test(v)) message = "Enter a number";
      const err = field.querySelector(".err");
      err.textContent = message;
      err.hidden = !message;
      if (message && !first) first = field;
    }
    return { answers, signatures, first };
  };

  if (applyForm) {
    const shownAt = Date.now();
    const fail = applyForm.querySelector("[data-fail]");
    const qBox = applyForm.querySelector("[data-questions]");
    const statement = applyForm.querySelector("[data-statement]");
    const signField = applyForm.querySelector("[data-sign-field]");
    const signErr = applyForm.querySelector("[data-sign-err]");
    const applyErr = applyForm.querySelector("[data-apply-err]");
    // Once it is signed, the note asking for the signature goes.
    const pad = signPad(applyForm.querySelector("[data-sign]"), () => setError(null, "", signErr));
    applyForm.querySelector("[data-sign-clear]").addEventListener("click", pad.clear);
    let drawnFor = null;
    // Puts the job's application in the form. What is already typed for the same job stays.
    const openFor = (id, title) => {
      const job = careers.jobs.get(id);
      applyForm.dataset.job = id;
      if (title) applyForm.querySelector("[data-job-title]").textContent = title;
      if (drawnFor !== id) { drawQuestions(qBox, job && job.application); pad.clear(); drawnFor = id; }
      statement.textContent = (job && job.statement) || "";
      statement.hidden = !statement.textContent;
    };
    const chooseJob = (id, title) => {
      openFor(id, title);
      applyForm.hidden = false;
      applyForm.scrollIntoView({ block: "start" });
      applyForm.elements.firstName.focus({ preventScroll: true });
    };
    // A job's own page: its application is there from the start.
    if (applyForm.dataset.job) openFor(applyForm.dataset.job);

    const none = document.querySelector("[data-no-jobs]");
    const other = document.querySelector("[data-other-jobs]");
    const opening = document.querySelector("[data-jobs-open]");
    const generalBox = document.querySelector("[data-general]");
    // What the page says around the jobs: every position filled, and the button for being in line for the next one.
    const settle = () => {
      if (!jobsBox || !none) return;
      const open = jobsBox.querySelectorAll("[data-job]").length;
      const line = !!careers.general;
      none.hidden = open > 0;
      if (opening) opening.hidden = open === 0;
      none.querySelector("[data-general-on]").hidden = !line;
      none.querySelector("[data-general-off]").hidden = line;
      if (other) other.hidden = !(open > 0 && line);
      if (generalBox) generalBox.hidden = !line;
    };
    if (generalBox) generalBox.querySelector("[data-apply-general]").addEventListener("click", () => { if (careers.general) chooseJob(careers.general.id, "Next Available Position"); });
    if (jobsBox) {
      jobsBox.addEventListener("click", (e) => {
        const b = e.target.closest("[data-apply]");
        if (b) chooseJob(b.dataset.apply, b.dataset.title);
      });
    }
    if (jobsBox && API) {
      fetch(withCompany(`${API}/public/website/jobs`), { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).then((d) => {
        if (!d) return;
        takeCareers(d);
        const live = new Map(d.jobs.map((j) => [j.id, j]));
        // Jobs switched off since the site was built go; jobs switched on since are added.
        jobsBox.querySelectorAll("[data-job]").forEach((card) => { if (live.has(card.dataset.job)) live.delete(card.dataset.job); else card.remove(); });
        for (const j of live.values()) {
          const card = el("article", { class: "job", "data-job": j.id }, el("h3", { class: j.showTitle === false ? "job-title vh" : "job-title" }, j.title));
          card.append(el("div", { class: "posting" }, ...builtNodes(j.html)));
          card.append(el("p", { class: "job-agree" }, "By clicking the Apply Now button below, you have read and agree to the requirements for this position."));
          card.append(el("p", { class: "job-apply" }, el("button", { type: "button", class: "btn btn-lime", "data-apply": j.id, "data-title": j.title }, "Apply Now!")));
          jobsBox.append(card);
        }
        settle();
      }).catch(() => { /* the page keeps the jobs it was built with */ });
    }

    watch(applyForm);
    applyForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      const job = careers.jobs.get(applyForm.dataset.job);
      let first = checkAll(applyForm);
      const q = readAnswers(qBox, job && job.application);
      first = first || q.first;
      const signature = pad.value();
      setError(null, signature ? "" : "Please sign your application", signErr);
      if (!signature && !first) first = signField;
      applyErr.hidden = true;
      if (first) {
        const box = first.matches && first.matches("input,select,textarea") ? first : first.querySelector("input,select,textarea") || first;
        first.scrollIntoView({ block: "center" });
        box.focus({ preventScroll: true });
        return;
      }
      busy(applyForm, true);
      fail.hidden = true;
      try {
        const f = applyForm.elements;
        const r = await sendPatiently(`${API}/public/website/jobs/${applyForm.dataset.job}/apply`, {
          firstName: f.firstName.value.trim(), lastName: f.lastName.value.trim(), email: f.email.value.trim(),
          phone: f.phone.value.trim() || undefined, notes: f.notes.value.trim() || undefined, trap: f.lawn_code.value,
          application: { answers: q.answers, signature, signatures: q.signatures },
        }, shownAt);
        if (!r.ok && r.data && r.data.code === "application_incomplete") {
          // Crewdesk asks for something this page did not (the questions changed while it was open): say what.
          applyErr.textContent = r.data.error;
          applyErr.hidden = false;
          applyErr.scrollIntoView({ block: "center" });
        } else {
          if (!r.ok) throw new Error("not saved");
          applyForm.querySelector("[data-fields]").hidden = true;
          const done = applyForm.querySelector("[data-done]");
          done.hidden = false;
          done.tabIndex = -1;
          done.focus();
        }
      } catch {
        fail.hidden = false;
        fail.focus();
      }
      busy(applyForm, false);
    });
    applyForm.querySelector("[data-retry]").addEventListener("click", () => applyForm.requestSubmit());
  }
})();
