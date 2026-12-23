/**
 * The recycle bin, set-up items: templates, automations, the price list and chemicals, scheduling set-up, training,
 * website items, employee reviews and pay rates go there when deleted and come back whole. Who may delete them is as
 * it was (deleting switched off throughout: these are not the owner's alone). Anything customers or the public can
 * see comes back switched off.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app";
import { pool } from "../src/db";
import { setEmailTransport } from "../src/lib/channels";
import { flushNotifications, setPushTransport } from "../src/lib/notify";

let app: FastifyInstance;
const suffix = Date.now();
const email = (n: string) => `${n}-${suffix}@binsetup.test`;
const T: Record<string, string> = {};
const ID: Record<string, string> = {};
let today = "";

async function call(method: string, url: string, who: string, payload?: unknown) {
  const res = await app.inject({ method: method as never, url, payload: payload as never, headers: { authorization: `Bearer ${T[who]}` } });
  let body: any = null;
  try { body = res.json(); } catch { body = res.rawPayload; }
  return { status: res.statusCode, body };
}
const bin = async (query = "") => (await call("GET", `/recycle-bin${query}`, "owner")).body as { items: any[]; total: number };
const newest = async (kind: string) => (await bin(`?kind=${kind}`)).items[0];
const restore = (id: string) => call("POST", `/recycle-bin/${id}/restore`, "owner", {});
const one = async (sql: string, params: unknown[] = []) => (await pool.query(sql, params)).rows[0];
const ins = async (sql: string, params: unknown[] = []) => (await one(`${sql} returning id`, params)).id as string;
const count = async (table: string, id: string, column = "id") => (await one(`select count(*)::int as n from ${table} where ${column} = $1`, [id])).n as number;

/** Deletes through the route, checks it left and is in the bin as said, puts it back, checks it is there again. */
async function roundTrip(o: { url: string; table: string; id: string; kind: string; label: string | RegExp; detail?: string | RegExp | null; who?: string }) {
  const res = await call("DELETE", o.url, o.who ?? "owner");
  expect(res.status, `${o.url}: ${JSON.stringify(res.body).slice(0, 200)}`).toBe(200);
  expect(await count(o.table, o.id)).toBe(0);
  const entry = await newest(o.kind);
  if (typeof o.label === "string") expect(entry.label).toBe(o.label); else expect(entry.label).toMatch(o.label);
  if (o.detail === null) expect(entry.detail).toBeNull();
  else if (typeof o.detail === "string") expect(entry.detail).toBe(o.detail);
  else if (o.detail) expect(entry.detail).toMatch(o.detail);
  const back = await restore(entry.id);
  expect(back.status, JSON.stringify(back.body).slice(0, 200)).toBe(200);
  expect(await count(o.table, o.id)).toBe(1);
  return entry;
}

beforeAll(async () => {
  setPushTransport({ send: async (m) => m.map(() => ({ status: "ok" as const, id: "x" })) });
  setEmailTransport({ send: async () => {} });
  app = await buildApp({ logger: false });
  T.owner = (await app.inject({ method: "POST", url: "/auth/signup", payload: { companyName: "Bin Setup Co", firstName: "Olive", lastName: "Owner", email: email("owner"), password: "password123" } })).json().token;
  await call("PUT", "/auth/policy", "owner", { twoFactorRequiredFor: "none" });
  for (const [who, role] of [["mgr", "manager"], ["tech", "employee"]]) {
    ID[who] = (await call("POST", "/employees", "owner", { firstName: who, lastName: "Person", email: email(who), password: "password123", role })).body.id;
    T[who] = (await app.inject({ method: "POST", url: "/auth/login", payload: { email: email(who), password: "password123" } })).json().token;
  }
  ID.co = (await one(`select company_id from employees where id = $1`, [ID.tech])).company_id;
  today = (await call("GET", "/todos?limit=1", "owner")).body.today;
  ID.fert = (await call("POST", "/service-types", "owner", { name: "Fertilizer", priceCents: 5000 })).body.id;
  ID.cust = (await call("POST", "/customers", "owner", { firstName: "Ada", lastName: "Lee", email: email("ada"), property: { street: "201 W Gray St", city: "Norman", zip: "73069", lawnSqFt: 10000 } })).body.id;
  ID.prop = (await call("GET", `/customers/${ID.cust}`, "owner")).body.properties[0].id;
  ID.asset = await ins(`insert into assets (company_id, name, type) values ($1, 'Mower 2', 'equipment')`, [ID.co]);
});

afterAll(async () => {
  await flushNotifications();
  await app.close();
  await pool.end();
});

describe("the recycle bin: set-up items (deleting switched off throughout)", () => {
  it("the switch is off, and stays off", async () => {
    expect((await call("GET", "/recycle-bin/deleting", "owner")).body.on).toBe(false);
  });

  it("templates: message, saved row, estimate, document, onboarding, shift and quick reply", async () => {
    const c = ID.co;
    await roundTrip({ id: ID.x = await ins(`insert into templates (company_id, channel, name, body) values ($1, 'email', 'Thanks for your business', 'Hi')`, [c]), url: `/templates/${ID.x}`, table: "templates", kind: "template", label: "Email template: Thanks for your business", detail: null });
    await roundTrip({ id: ID.x = await ins(`insert into templates (company_id, channel, name, body) values ($1, 'text', 'Running late', 'Hi')`, [c]), url: `/templates/${ID.x}`, table: "templates", kind: "template", label: "Text template: Running late" });
    await roundTrip({ id: ID.x = await ins(`insert into email_saved_rows (company_id, name, "row") values ($1, 'Footer', '{"id":"r1","cols":[],"p":{}}')`, [c]), url: `/templates/rows/${ID.x}`, table: "email_saved_rows", kind: "template", label: "Saved email row: Footer" });
    await roundTrip({ id: ID.x = await ins(`insert into estimate_templates (company_id, name) values ($1, 'Seven rounds')`, [c]), url: `/estimate-templates/${ID.x}`, table: "estimate_templates", kind: "template", label: "Estimate template: Seven rounds" });
    await roundTrip({ id: ID.x = await ins(`insert into marketing_doc_templates (company_id, name, content) values ($1, 'Welcome letter', '<p>Hi</p>')`, [c]), url: `/docs/templates/${ID.x}`, table: "marketing_doc_templates", kind: "template", label: "Document template: Welcome letter" });
    await roundTrip({ id: ID.x = await ins(`insert into marketing_docs (company_id, name, content) values ($1, 'Spring flyer', '<p>Hi</p>')`, [c]), url: `/docs/${ID.x}`, table: "marketing_docs", kind: "document", label: "Marketing document: Spring flyer" });
    await roundTrip({ id: ID.x = await ins(`insert into onboarding_templates (company_id, name, tasks) values ($1, 'New tech', '[]')`, [c]), url: `/onboarding/templates/${ID.x}`, table: "onboarding_templates", kind: "template", label: "Onboarding template: New tech" });
    await roundTrip({ id: ID.x = await ins(`insert into text_quick_replies (company_id, title, body) values ($1, 'Thanks', 'Thank you!')`, [c]), url: `/texting/quick-replies/${ID.x}`, table: "text_quick_replies", kind: "template", label: "Quick reply: Thanks" });
  });

  it("a manager's own delete goes to the bin too, with the switch off; only the owner sees the bin", async () => {
    const id = await ins(`insert into shift_templates (company_id, name, start_time, end_time) values ($1, 'Morning', '07:00', '15:00')`, [ID.co]);
    const entry = await roundTrip({ id, url: `/shifts/templates/${id}`, table: "shift_templates", kind: "template", label: "Shift template: Morning", who: "mgr" });
    expect(entry.deletedBy).toBe("mgr Person");
    expect((await call("GET", "/recycle-bin", "mgr")).status).toBe(403);
    expect((await call("GET", "/recycle-bin", "tech")).status).toBe(403);
  });

  it("an estimate layout; one that was a default comes back as an ordinary layout", async () => {
    const plain = await ins(`insert into estimate_layouts (company_id, name, layout) values ($1, 'Plain', '{}')`, [ID.co]);
    await roundTrip({ id: plain, url: `/estimate-layouts/${plain}`, table: "estimate_layouts", kind: "template", label: "Estimate layout: Plain", detail: null });
    const fancy = await ins(`insert into estimate_layouts (company_id, name, layout, is_default, is_text_default) values ($1, 'Fancy', '{}', true, true)`, [ID.co]);
    await roundTrip({ id: fancy, url: `/estimate-layouts/${fancy}`, table: "estimate_layouts", kind: "template", label: "Estimate layout: Fancy", detail: "Was a default: it comes back as an ordinary layout" });
    expect(await one(`select is_default, is_text_default from estimate_layouts where id = $1`, [fancy])).toEqual({ is_default: false, is_text_default: false });
  });

  it("a form goes with the blank copies on work orders, and they come back with it; a filled-in copy stays", async () => {
    const workOrder = async () => (await call("POST", "/visits", "owner", { customerId: ID.cust, propertyId: ID.prop, title: "Aeration", date: today, lines: [{ serviceTypeId: ID.fert, description: "Fertilizer", quantity: 1, unitPriceCents: 5000 }] })).body;
    const visit = await workOrder();
    const done = await workOrder();
    expect(visit.id, JSON.stringify(visit).slice(0, 200)).toBeTruthy();
    const form = await ins(`insert into visit_forms (company_id, name, def) values ($1, 'Aeration checklist', '{"fields":[]}')`, [ID.co]);
    const blank = await ins(`insert into visit_form_entries (company_id, visit_id, form_id, name, def) values ($1, $2, $3, 'Aeration checklist', '{"fields":[]}')`, [ID.co, visit.id, form]);
    const filled = await ins(`insert into visit_form_entries (company_id, visit_id, form_id, name, def, submitted_at) values ($1, $2, $3, 'Aeration checklist', '{"fields":[]}', now())`, [ID.co, done.id, form]);
    const res = await call("DELETE", `/visit-forms/${form}`, "owner");
    expect(res.body).toEqual({ ok: true, removed: 1 });
    expect(await count("visit_form_entries", blank)).toBe(0);
    expect((await one(`select form_id from visit_form_entries where id = $1`, [filled])).form_id).toBeNull();
    const entry = await newest("template");
    expect(entry).toMatchObject({ label: "Form: Aeration checklist", detail: "1 blank copy on work orders went with it" });
    expect((await restore(entry.id)).status).toBe(200);
    expect(await count("visit_forms", form)).toBe(1);
    expect((await one(`select form_id from visit_form_entries where id = $1`, [blank])).form_id).toBe(form);
    expect((await one(`select form_id from visit_form_entries where id = $1`, [filled])).form_id).toBe(form);
    ID.visit = visit.id;
  });

  it("an automation goes with its history, comes back turned off, and stays off for those it was off for", async () => {
    const a = await ins(`insert into automations (company_id, number, kind, name, def, enabled, enabled_at) values ($1, 901, 'simple', 'Thank you text', '{"kind":"simple"}', true, now())`, [ID.co]);
    const run = await ins(`insert into automation_runs (company_id, automation_id, customer_id, subject_type, trigger_key, dedupe_key, triggered_at) values ($1, $2, $3, 'customer', 'k', 'once-per-customer', now())`, [ID.co, a, ID.cust]);
    await pool.query(`update customers set automation_off_ids = array[$1]::uuid[] where id = $2`, [a, ID.cust]);
    await pool.query(`update properties set automation_off_ids = array[$1]::uuid[] where id = $2`, [a, ID.prop]);

    expect((await call("DELETE", `/automations/${a}`, "mgr")).status).toBe(403); // as before: admins only
    expect((await call("DELETE", `/automations/${a}`, "owner")).status).toBe(200);
    expect(await count("automations", a)).toBe(0);
    expect(await count("automation_runs", run)).toBe(0);
    expect((await one(`select automation_off_ids from customers where id = $1`, [ID.cust])).automation_off_ids).toEqual([]);
    expect((await one(`select automation_off_ids from properties where id = $1`, [ID.prop])).automation_off_ids).toEqual([]);
    expect(JSON.stringify((await call("GET", "/automations", "owner")).body)).not.toContain(a);

    const entry = await newest("automation");
    expect(entry).toMatchObject({ label: "Automation #901: Thank you text", detail: "Was on: it comes back turned off" });
    expect((await restore(entry.id)).status).toBe(200);
    expect(await one(`select enabled from automations where id = $1`, [a])).toEqual({ enabled: false });
    expect(await count("automation_runs", run)).toBe(1); // it remembers who it already ran for
    expect((await one(`select automation_off_ids from customers where id = $1`, [ID.cust])).automation_off_ids).toEqual([a]);
    expect((await one(`select automation_off_ids from properties where id = $1`, [ID.prop])).automation_off_ids).toEqual([a]);

    // One that was off says so, and a list that has it again already isn't given it twice.
    await pool.query(`update customers set automation_off_ids = '{}' where id = $1`, [ID.cust]);
    expect((await call("DELETE", `/automations/${a}`, "owner")).status).toBe(200);
    const second = await newest("automation");
    expect(second.detail).toBe("Was off");
    await pool.query(`update properties set automation_off_ids = array[$1]::uuid[] where id = $2`, [a, ID.prop]);
    expect((await restore(second.id)).status).toBe(200);
    expect((await one(`select automation_off_ids from properties where id = $1`, [ID.prop])).automation_off_ids).toEqual([a]);
    expect((await one(`select automation_off_ids from customers where id = $1`, [ID.cust])).automation_off_ids).toEqual([]);
  });

  it("the price list and chemicals: a service, a product cost, a method, a mix and spray mix sheets", async () => {
    const c = ID.co;
    const service = (await call("POST", "/service-types", "owner", { name: "Aeration", priceCents: 9000 })).body.id;
    await roundTrip({ id: service, url: `/service-types/${service}`, table: "service_types", kind: "price_list", label: "Service: Aeration" });
    // One in use is still kept, not deleted.
    expect((await call("DELETE", `/service-types/${ID.fert}`, "owner")).status).toBe(400);

    const product = await ins(`insert into products (company_id, name, use_unit) values ($1, 'Barricade', 'oz')`, [c]);
    const cost = await ins(`insert into product_costs (product_id, cost_per_purchase_unit_cents, effective_from, vendor) values ($1, 12500, '2026-01-01', 'SiteOne')`, [product]);
    await roundTrip({ id: cost, url: `/products/${product}/costs/${cost}`, table: "product_costs", kind: "price_list", label: "Product cost: Barricade", detail: "$125.00 from Jan 1, 2026 · SiteOne" });

    await roundTrip({ id: ID.x = await ins(`insert into application_methods (company_id, name) values ($1, 'Backpack')`, [c]), url: `/chemical-tracking/methods/${ID.x}`, table: "application_methods", kind: "price_list", label: "Application method: Backpack" });
    await roundTrip({ id: ID.x = await ins(`insert into chemical_mixes (company_id, name) values ($1, 'Spring blend')`, [c]), url: `/chemical-tracking/mixes/${ID.x}`, table: "chemical_mixes", kind: "price_list", label: "Chemical mix: Spring blend" });

    const sheet = await ins(`insert into mix_sheets (company_id, name, gallons_per_acre, default_tank_gallons) values ($1, 'Tank A', 44, 100)`, [c]);
    const iron = await ins(`insert into mix_products (sheet_id, name, rate_per_acre, unit) values ($1, 'Iron', 32, 'oz')`, [sheet]);
    await roundTrip({ id: iron, url: `/spray-mixes/products/${iron}`, table: "mix_products", kind: "price_list", label: "Spray mix product: Iron", detail: /32 oz\/acre$/ });
    // The sheet takes its products with it, and brings them back.
    await roundTrip({ id: sheet, url: `/spray-mixes/${sheet}`, table: "mix_sheets", kind: "price_list", label: "Spray mix sheet: Tank A" });
    expect(await count("mix_products", iron)).toBe(1);
  });

  it("a truck: its people go with it, the work orders it had are its again when it is put back", async () => {
    const truck = await ins(`insert into crews (company_id, name) values ($1, 'Truck 9')`, [ID.co]);
    await pool.query(`insert into crew_members (crew_id, employee_id) values ($1, $2)`, [truck, ID.tech]);
    await pool.query(`update visits set crew_id = $1 where id = $2`, [truck, ID.visit]);
    const res = await call("DELETE", `/crews/${truck}`, "mgr");
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(await count("crews", truck)).toBe(0);
    expect((await one(`select crew_id from visits where id = $1`, [ID.visit])).crew_id).toBeNull();
    const entry = await newest("setup");
    expect(entry.label).toBe("Truck: Truck 9");
    expect((await restore(entry.id)).status).toBe(200);
    expect((await one(`select crew_id from visits where id = $1`, [ID.visit])).crew_id).toBe(truck);
    expect(await count("crew_members", truck, "crew_id")).toBe(1);
  });

  it("scheduling and other set-up: schedules, areas, map codes, holidays, off-seasons, job sites, categories, fields, views, groups, licenses", async () => {
    const c = ID.co;
    await roundTrip({ id: ID.x = await ins(`insert into maintenance_schedules (company_id, asset_id, name) values ($1, $2, 'Oil change')`, [c, ID.asset]), url: `/assets/schedules/${ID.x}`, table: "maintenance_schedules", kind: "setup", label: "Maintenance schedule: Oil change (Mower 2)" });
    await roundTrip({ id: ID.x = await ins(`insert into map_areas (company_id, name, points) values ($1, 'North side', '[]')`, [c]), url: `/dispatch/areas/${ID.x}`, table: "map_areas", kind: "setup", label: "Map area: North side" });
    await roundTrip({ id: ID.x = await ins(`insert into map_codes (company_id, code, name, color, outline) values ($1, 'N1', 'North', '#cc0000', '[]')`, [c]), url: `/map-codes/${ID.x}`, table: "map_codes", kind: "setup", label: "Map code: N1 (North)" });
    await roundTrip({ id: ID.x = await ins(`insert into holidays (company_id, name, rule) values ($1, 'Founders Day', '{}')`, [c]), url: `/holidays/${ID.x}`, table: "holidays", kind: "setup", label: "Holiday: Founders Day" });
    await roundTrip({ id: ID.x = await ins(`insert into off_seasons (company_id, name, start_md, end_md) values ($1, 'Winter', '12-01', '02-28')`, [c]), url: `/off-seasons/${ID.x}`, table: "off_seasons", kind: "setup", label: "Off-season: Winter" });
    await roundTrip({ id: ID.x = await ins(`insert into job_sites (company_id, name, lat, lng) values ($1, 'Shop', 35.2, -97.4)`, [c]), url: `/job-sites/${ID.x}`, table: "job_sites", kind: "setup", label: "Job site: Shop" });
    await roundTrip({ id: ID.x = await ins(`insert into todo_categories (company_id, name) values ($1, 'Shop work')`, [c]), url: `/todos/categories/${ID.x}`, table: "todo_categories", kind: "setup", label: "To-do category: Shop work" });
    await roundTrip({ id: ID.x = await ins(`insert into custom_fields (company_id, applies_to, name, type) values ($1, 'property', 'Gate color', 'text')`, [c]), url: `/custom-fields/${ID.x}`, table: "custom_fields", kind: "setup", label: "Custom field: Gate color" });
    await roundTrip({ id: ID.x = await ins(`insert into saved_views (company_id, page, name, config) values ($1, 'waitlist', 'Big lawns', '{"filters":[],"columns":[],"sort":null}')`, [c]), url: `/waitlist/views/${ID.x}`, table: "saved_views", kind: "setup", label: "Saved view: Big lawns", detail: "Shared with everyone" });

    const group = await ins(`insert into text_groups (company_id, name) values ($1, 'North route')`, [c]);
    await pool.query(`insert into text_group_members (group_id, customer_id) values ($1, $2)`, [group, ID.cust]);
    await roundTrip({ id: group, url: `/texting/groups/${group}`, table: "text_groups", kind: "setup", label: "Text group: North route" });
    expect(await count("text_group_members", group, "group_id")).toBe(1);

    // An applicator's license is kept by the person, not by an id of its own.
    await pool.query(`insert into applicator_certs (employee_id, company_id, cert_no, expires_on) values ($1, $2, 'OK-4471', '2027-12-31')`, [ID.tech, c]);
    expect((await call("DELETE", `/chemical-records/applicators/${ID.tech}`, "owner")).status).toBe(200);
    expect(await count("applicator_certs", ID.tech, "employee_id")).toBe(0);
    const license = await newest("setup");
    expect(license).toMatchObject({ label: "Applicator license: tech Person", detail: "License OK-4471" });
    expect((await restore(license.id)).status).toBe(200);
    expect((await one(`select cert_no from applicator_certs where employee_id = $1`, [ID.tech])).cert_no).toBe("OK-4471");
  });

  it("training: an assignment keeps the lessons done, a lesson, and a whole course", async () => {
    const course = await ins(`insert into courses (company_id, title) values ($1, 'Safety basics')`, [ID.co]);
    const lesson = await ins(`insert into course_lessons (company_id, course_id, title) values ($1, $2, 'PPE')`, [ID.co, course]);
    const enrollment = await ins(`insert into course_enrollments (company_id, course_id, employee_id) values ($1, $2, $3)`, [ID.co, course, ID.tech]);
    await pool.query(`insert into lesson_progress (enrollment_id, lesson_id, completed_at) values ($1, $2, now())`, [enrollment, lesson]);
    const progress = () => count("lesson_progress", enrollment, "enrollment_id");

    await roundTrip({ id: enrollment, url: `/training/enrollments/${enrollment}`, table: "course_enrollments", kind: "training", label: "Course assignment: tech Person", detail: "Safety basics" });
    expect(await progress()).toBe(1);
    await roundTrip({ id: lesson, url: `/training/lessons/${lesson}`, table: "course_lessons", kind: "training", label: "Lesson: PPE", detail: "In Safety basics" });
    expect(await progress()).toBe(1);
    await roundTrip({ id: course, url: `/training/courses/${course}`, table: "courses", kind: "training", label: "Course: Safety basics", detail: "1 lesson · assigned to 1" });
    expect([await count("course_lessons", lesson), await count("course_enrollments", enrollment), await progress()]).toEqual([1, 1, 1]);
  });

  it("website items come back switched off: a lawn tip, a portal offer and a job template; a held request and an unsent prepay offer", async () => {
    const c = ID.co;
    const tip = await ins(`insert into website_tips (company_id, slug, title, summary, body) values ($1, 'mow-high', 'Mow high', 'Why', '<p>Because</p>')`, [c]);
    await roundTrip({ id: tip, url: `/website/tips/${tip}`, table: "website_tips", kind: "website", label: "Lawn tip: Mow high", detail: "Was shown on the website: it comes back hidden" });
    expect((await one(`select published from website_tips where id = $1`, [tip])).published).toBe(false);

    const offer = await ins(`insert into portal_offers (company_id, title, service_type_id, starts_on, ends_on, enabled) values ($1, 'Fall aeration', $2, '2026-09-01', '2026-10-31', true)`, [c, ID.fert]);
    await roundTrip({ id: offer, url: `/website/portal-offers/${offer}`, table: "portal_offers", kind: "website", label: "Portal offer: Fall aeration", detail: "Was on: it comes back turned off" });
    expect((await one(`select enabled from portal_offers where id = $1`, [offer])).enabled).toBe(false);

    const job = await ins(`insert into jobs (company_id, title) values ($1, 'Crew Lead')`, [c]);
    await roundTrip({ id: job, url: `/jobs/${job}`, table: "jobs", kind: "template", label: "Job template: Crew Lead", detail: "Was on the website: it comes back switched off" });
    expect((await one(`select status from jobs where id = $1`, [job])).status).toBe("closed");

    const held = await ins(`insert into website_requests (company_id, name, phone, street, token_hash, status, spam_reason) values ($1, 'Spam Bot', '5555550100', '1 Main', $2, 'spam', 'Too many links')`, [c, `h${suffix}`]);
    await roundTrip({ id: held, url: `/website/requests/${held}`, table: "website_requests", kind: "website", label: "Held website request: Spam Bot", detail: "Too many links" });

    const prepay = await ins(`insert into prepay_offers (company_id, name, season_year, discount_value, deadline, via, tag_name, email_subject, email_body, text_body) values ($1, 'Prepay 2027', 2027, 5, '2027-02-01', '{email}', 'PrePay', 's', 'b', 't')`, [c]);
    await roundTrip({ id: prepay, url: `/prepay-offers/${prepay}`, table: "prepay_offers", kind: "website", label: "Prepay offer: Prepay 2027", detail: "Never sent" });
  });

  it("an employee review: the bin's list says whose and what kind, never what it says", async () => {
    const review = await ins(`insert into employee_records (company_id, employee_id, kind, type, date, summary) values ($1, $2, 'review', 'annual', '2026-05-01', 'Private words about attendance')`, [ID.co, ID.tech]);
    const entry = await roundTrip({ id: review, url: `/reviews/${review}`, table: "employee_records", kind: "review", label: /: tech Person$/, detail: "May 1, 2026 · draft" });
    expect(`${entry.label} ${entry.detail}`).not.toMatch(/Private|attendance/);
    expect((await one(`select summary from employee_records where id = $1`, [review])).summary).toBe("Private words about attendance");
  });

  it("a pay rate: what they are paid today follows the rates left, and is as it was when it is put back", async () => {
    await pool.query(`delete from pay_rates where employee_id = $1`, [ID.tech]);
    await ins(`insert into pay_rates (company_id, employee_id, effective_date, pay_type, pay_rate_cents) values ($1, $2, '2025-01-01', 'hourly', 2000)`, [ID.co, ID.tech]);
    const raise = await ins(`insert into pay_rates (company_id, employee_id, effective_date, pay_type, pay_rate_cents) values ($1, $2, '2026-06-01', 'hourly', 2500)`, [ID.co, ID.tech]);
    await pool.query(`update employees set pay_type = 'hourly', pay_rate_cents = 2500 where id = $1`, [ID.tech]);
    const pay = async () => (await one(`select pay_rate_cents from employees where id = $1`, [ID.tech])).pay_rate_cents;

    expect((await call("DELETE", `/employees/${ID.tech}/pay-rates/${raise}`, "owner")).status).toBe(200);
    expect(await count("pay_rates", raise)).toBe(0);
    expect(await pay()).toBe(2000);
    const entry = await newest("pay_rate");
    expect(entry).toMatchObject({ label: "Pay rate: tech Person", detail: "$25.00 hourly from Jun 1, 2026" });
    expect((await restore(entry.id)).status).toBe(200);
    expect(await count("pay_rates", raise)).toBe(1);
    expect(await pay()).toBe(2500);
  });

  it("deleting in bulk goes to the bin too: work orders from the waiting list, shifts over a range of days, custom fields", async () => {
    const workOrder = async () => (await call("POST", "/visits", "owner", { customerId: ID.cust, propertyId: ID.prop, title: "Grub control", date: today, lines: [{ serviceTypeId: ID.fert, description: "Fertilizer", quantity: 1, unitPriceCents: 5000 }] })).body.id as string;
    const [a, b] = [await workOrder(), await workOrder()];
    const before = (await bin("?kind=work_order")).total;
    expect((await call("POST", "/waitlist/bulk", "owner", { visitIds: [a, b], action: "delete" })).body).toEqual({ done: 2, kept: 0 });
    expect([await count("visits", a), await count("visits", b)]).toEqual([0, 0]);
    const orders = await bin("?kind=work_order");
    expect(orders.total).toBe(before + 2); // each its own item
    expect(orders.items[0].label).toMatch(/^Work order #\d+: Ada Lee$/);
    expect((await restore(orders.items[0].id)).status).toBe(200);
    expect((await count("visits", a)) + (await count("visits", b))).toBe(1);

    const shift = async (h: number) => (await call("POST", "/shifts", "mgr", { employeeId: ID.tech, startsAt: `${today}T${h}:00:00.000Z`, endsAt: `${today}T${h + 2}:00:00.000Z`, position: "Spray tech" })).body.shift?.id ?? (await one(`select id from shifts where employee_id = $1 order by created_at desc limit 1`, [ID.tech])).id;
    const [s1, s2] = [await shift(14), await shift(18)];
    const ranged = await call("POST", "/shifts/range", "mgr", { from: today, to: today, who: ID.tech, action: "delete" });
    expect(ranged.body, JSON.stringify(ranged.body)).toEqual({ deleted: 2 });
    const shifts = await newest("shift");
    expect(shifts.label).toMatch(/^2 shifts: /);
    expect(shifts.detail).toBe("one person's · 0 published");
    expect((await restore(shifts.id)).status).toBe(200);
    expect([await count("shifts", s1), await count("shifts", s2)]).toEqual([1, 1]);

    const f1 = await ins(`insert into custom_fields (company_id, applies_to, name, type) values ($1, 'property', 'Dog name', 'text')`, [ID.co]);
    const f2 = await ins(`insert into custom_fields (company_id, applies_to, name, type) values ($1, 'property', 'Sprinkler brand', 'text')`, [ID.co]);
    expect((await call("POST", "/custom-fields/delete", "owner", { ids: [f1, f2] })).body).toMatchObject({ deleted: 2 });
    const fields = (await bin("?kind=setup")).items.filter((i) => /^Custom field: (Dog name|Sprinkler brand)$/.test(i.label));
    expect(fields).toHaveLength(2);
    for (const f of fields) expect((await restore(f.id)).status).toBe(200);
    expect([await count("custom_fields", f1), await count("custom_fields", f2)]).toEqual([1, 1]);
  });

  it("the bin lists them under their kinds, and deleting one for good still needs the switch", async () => {
    const id = await ins(`insert into holidays (company_id, name, rule) values ($1, 'Company picnic', '{}')`, [ID.co]);
    expect((await call("DELETE", `/holidays/${id}`, "owner")).status).toBe(200);
    const entry = await newest("setup");
    expect(entry.label).toBe("Holiday: Company picnic");
    expect((await call("POST", "/recycle-bin/purge", "owner", { ids: [entry.id] })).status).toBe(403);
    await call("PUT", "/recycle-bin/deleting", "owner", { on: true, autoOff: "never" });
    expect((await call("POST", "/recycle-bin/purge", "owner", { ids: [entry.id] })).status).toBe(200);
    await call("PUT", "/recycle-bin/deleting", "owner", { on: false });
    expect(await count("holidays", id)).toBe(0);
    expect((await bin("?kind=setup")).items.some((i) => i.id === entry.id)).toBe(false);
  });
});
