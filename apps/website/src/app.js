// The site's one script: the phone menu, the live "open or waiting list" state, the request form and the job application.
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

  // ---- Where the visit came from: noted once, sent with a request ----
  if (!store.get("ps-from")) {
    const q = new URLSearchParams(location.search);
    const tags = ["utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content", "gclid"].filter((k) => q.get(k)).map((k) => `${k}=${q.get(k)}`).join("&");
    let ref = "";
    try { if (document.referrer && new URL(document.referrer).host !== location.host) ref = document.referrer; } catch { /* no referrer */ }
    store.set("ps-from", { ref: ref.slice(0, 500), tags: tags.slice(0, 300) });
  }

  // ---- Open or waiting list, and the Text button: Crewdesk's answer, kept five minutes ----
  const apply = (info) => {
    if (!info || !info.enabled) return;
    root.classList.toggle("wait", info.accepting !== "open");
    const digits = String(info.textNumber || "").replace(/\D/g, "").replace(/^1(?=\d{10}$)/, "");
    if (digits.length === 10) {
      document.querySelectorAll("[data-text-link]").forEach((a) => { a.href = `sms:+1${digits}`; });
      root.classList.add("has-text");
    }
  };
  const kept = store.get("ps-info");
  if (kept && Date.now() - kept.at < 300000) apply(kept.info);
  else if (API) {
    fetch(withCompany(`${API}/public/website/info`)).then((r) => (r.ok ? r.json() : null)).then((info) => {
      if (info) { store.set("ps-info", { at: Date.now(), info }); apply(info); }
    }).catch(() => { /* the page keeps what it was built with */ });
  }

  // ---- Shared by both forms ----
  const setError = (input, message) => {
    const p = document.getElementById(`${input.id}-err`);
    if (message) input.setAttribute("aria-invalid", "true"); else input.removeAttribute("aria-invalid");
    if (p) { p.textContent = message || ""; p.hidden = !message; }
  };
  const tenDigits = (v) => { const d = v.replace(/\D/g, ""); return d.length === 10 || (d.length === 11 && d[0] === "1"); };
  const emailOk = (v) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v);
  /** Checks the named boxes, shows what's wrong beside each, and puts the cursor in the first one. */
  const checkAll = (form, rules, names) => {
    let first = null;
    for (const n of names) {
      const input = form.elements[n];
      const message = rules[n](input.value.trim());
      setError(input, message);
      if (message && !first) first = input;
    }
    if (first) first.focus();
    return !first;
  };
  const watch = (form, rules) => {
    for (const n of Object.keys(rules)) {
      const input = form.elements[n];
      if (!input) continue;
      input.addEventListener("blur", () => { if (input.value.trim()) setError(input, rules[n](input.value.trim())); });
      input.addEventListener("input", () => { if (input.hasAttribute("aria-invalid") && !rules[n](input.value.trim())) setError(input, ""); });
    }
  };
  /** What Crewdesk said was wrong, beside the box it's about. Returns whether any of it could be shown. */
  const showIssues = (form, issues) => {
    let shown = false;
    for (const issue of issues || []) {
      const input = form.elements[issue.path && issue.path[0]];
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

  // ---- The request form: step one is saved the moment it's sent; step two adds to it ----
  const form = document.querySelector("[data-estimate-form]");
  if (form) {
    const shownAt = Date.now();
    const one = form.querySelector("[data-step='1']");
    const two = form.querySelector("[data-step='2']");
    const fail = form.querySelector("[data-fail]");
    const rules = {
      name: (v) => (v.length >= 2 ? "" : "Enter your name"),
      street: (v) => (v.length >= 4 ? "" : "Enter your street address"),
      zip: (v) => (/^\d{5}$/.test(v) ? "" : "Enter a 5-digit ZIP code"),
      phone: (v) => (tenDigits(v) ? "" : "Enter a 10-digit phone number"),
      email: (v) => (!v || emailOk(v) ? "" : "Enter a valid email address"),
    };
    watch(form, rules);
    let saved = null;

    const stepOne = async () => {
      if (!checkAll(form, rules, ["name", "street", "zip", "phone"])) return;
      busy(form, true);
      fail.hidden = true;
      const from = store.get("ps-from") || {};
      const consent = form.elements.textConsent;
      try {
        const r = await sendPatiently(`${API}/public/website/requests`, {
          company: COMPANY,
          name: form.elements.name.value.trim(), street: form.elements.street.value.trim(), zip: form.elements.zip.value.trim(), phone: form.elements.phone.value.trim(),
          textConsent: consent.checked, consentWording: consent.closest("label").textContent.replace(/\s+/g, " ").trim(),
          service: form.dataset.service || undefined, page: location.pathname.slice(BASE.length) || "/", referrer: from.ref || undefined, campaign: from.tags || undefined,
          trap: form.elements.lawn_code.value,
        }, shownAt);
        if (!r.ok) {
          if (r.status === 400 && showIssues(form, r.data && r.data.issues)) { busy(form, false); return; }
          throw new Error("not saved");
        }
        saved = { id: r.data.id, token: r.data.token, kind: r.data.kind };
        store.set("ps-req", { kind: saved.kind });
        if (window.gtag) window.gtag("event", "generate_lead", { request_kind: saved.kind, page_path: location.pathname });
        one.hidden = true;
        two.hidden = false;
        const got = two.querySelector("[data-got]");
        got.tabIndex = -1;
        got.focus();
      } catch {
        fail.hidden = false;
        fail.focus();
      }
      busy(form, false);
    };

    const stepTwo = async () => {
      if (!checkAll(form, rules, ["email"])) return;
      busy(form, true);
      fail.hidden = true;
      try {
        const yard = form.querySelector("input[name=yard]:checked");
        const r = await post(`${API}/public/website/requests/${saved.id}/details`, {
          token: saved.token, email: form.elements.email.value.trim(),
          services: [...form.querySelectorAll("input[name=services]:checked")].map((b) => b.value),
          yard: yard ? yard.value : null, message: form.elements.message.value.trim(),
        });
        if (!r.ok && r.status === 400 && showIssues(form, r.data && r.data.issues)) { busy(form, false); return; }
        // A 404 means the two hours for adding details have passed; the request itself is saved, so carry on.
        if (!r.ok && r.status !== 404) throw new Error("not saved");
        location.href = `${BASE}/thank-you/`;
      } catch {
        fail.hidden = false;
        fail.focus();
        busy(form, false);
      }
    };

    form.addEventListener("submit", (e) => { e.preventDefault(); (two.hidden ? stepOne : stepTwo)(); });
    form.querySelector("[data-retry]").addEventListener("click", () => form.requestSubmit());
  }

  // ---- The thank-you page says what was asked for (an estimate, or a place on the list) ----
  if (document.querySelector("[data-thanks]")) {
    const req = store.get("ps-req");
    if (req) { root.classList.toggle("wait", req.kind === "waitlist"); store.drop("ps-req"); }
  }

  // ---- Careers: the open jobs as they are now, and the application ----
  const jobsBox = document.querySelector("[data-jobs]");
  const applyForm = document.querySelector("[data-apply-form]");
  const chooseJob = (id, title) => {
    applyForm.dataset.job = id;
    applyForm.querySelector("[data-job-title]").textContent = title;
    applyForm.hidden = false;
    applyForm.scrollIntoView({ block: "start" });
    applyForm.elements.firstName.focus({ preventScroll: true });
  };
  if (jobsBox && API) {
    const none = document.querySelector("[data-no-jobs]");
    jobsBox.addEventListener("click", (e) => {
      const b = e.target.closest("[data-apply]");
      if (b && applyForm) chooseJob(b.dataset.apply, b.dataset.title);
    });
    fetch(withCompany(`${API}/public/website/jobs`)).then((r) => (r.ok ? r.json() : null)).then((d) => {
      if (!d) return;
      const live = new Map(d.jobs.map((j) => [j.id, j]));
      // Jobs that have closed since the site was built go; jobs posted since are added.
      jobsBox.querySelectorAll("[data-job]").forEach((el) => { if (live.has(el.dataset.job)) live.delete(el.dataset.job); else el.remove(); });
      for (const j of live.values()) {
        const card = document.createElement("article");
        card.className = "plain job";
        card.dataset.job = j.id;
        const h = document.createElement("h3");
        h.textContent = j.title;
        const meta = document.createElement("p");
        meta.className = "mute";
        meta.textContent = [j.location, j.payRange].filter(Boolean).join(" · ");
        card.append(h, meta);
        for (const para of String(j.description || "").split(/\n\s*\n/).filter((t) => t.trim())) {
          const p = document.createElement("p");
          p.textContent = para.trim();
          card.append(p);
        }
        const b = document.createElement("button");
        b.type = "button";
        b.className = "btn btn-primary";
        b.dataset.apply = j.id;
        b.dataset.title = j.title;
        b.textContent = "Apply for this job";
        card.append(b);
        jobsBox.append(card);
      }
      if (none) none.hidden = jobsBox.querySelectorAll("[data-job]").length > 0;
    }).catch(() => { /* the page keeps the jobs it was built with */ });
  }
  if (applyForm) {
    const shownAt = Date.now();
    const fail = applyForm.querySelector("[data-fail]");
    const rules = {
      firstName: (v) => (v ? "" : "Enter your first name"),
      lastName: (v) => (v ? "" : "Enter your last name"),
      email: (v) => (emailOk(v) ? "" : "Enter a valid email address"),
      phone: (v) => (!v || tenDigits(v) ? "" : "Enter a 10-digit phone number"),
    };
    watch(applyForm, rules);
    applyForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (!checkAll(applyForm, rules, ["firstName", "lastName", "email", "phone"])) return;
      busy(applyForm, true);
      fail.hidden = true;
      try {
        const f = applyForm.elements;
        const r = await sendPatiently(`${API}/public/website/jobs/${applyForm.dataset.job}/apply`, {
          firstName: f.firstName.value.trim(), lastName: f.lastName.value.trim(), email: f.email.value.trim(),
          phone: f.phone.value.trim() || undefined, notes: f.notes.value.trim() || undefined, trap: f.lawn_code.value,
        }, shownAt);
        if (!r.ok) throw new Error("not saved");
        applyForm.querySelector("[data-fields]").hidden = true;
        const done = applyForm.querySelector("[data-done]");
        done.hidden = false;
        done.tabIndex = -1;
        done.focus();
      } catch {
        fail.hidden = false;
        fail.focus();
      }
      busy(applyForm, false);
    });
    applyForm.querySelector("[data-retry]").addEventListener("click", () => applyForm.requestSubmit());
  }
})();
