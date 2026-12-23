import { describe, expect, it } from "vitest";
import { CUSTOMER_COLUMNS, CUSTOMER_FILTER_FIELDS, DEFAULT_CUSTOMER_COLUMNS, automationPick, deliveryGaps, deliveryNeeds, describeFilter, filterField, filterReady, parseCustomerFilters } from "../src";

describe("customer list filters", () => {
  it("reads filters from the query string and ignores junk", () => {
    expect(parseCustomerFilters(JSON.stringify([{ f: "balance", op: "gt", v: 50 }]))).toEqual([{ f: "balance", op: "gt", v: 50 }]);
    expect(parseCustomerFilters("not json")).toEqual([]);
    expect(parseCustomerFilters(JSON.stringify({ f: "x" }))).toEqual([]);
    expect(parseCustomerFilters(undefined)).toEqual([]);
  });

  it("describes each kind of filter for its chip", () => {
    const f = (k: string) => filterField(k);
    expect(describeFilter({ f: "balance", op: "gt", v: 50 }, { field: f("balance") })).toBe("Balance owed more than $50");
    expect(describeFilter({ f: "name", op: "starts", v: "Jo" }, { field: f("name") })).toBe('Name starts with "Jo"');
    expect(describeFilter({ f: "email", op: "blank" }, { field: f("email") })).toBe("Email is blank");
    expect(describeFilter({ f: "status", op: "isnot", v: ["cancelled"] }, { field: f("status") })).toBe("Status is not Inactive");
    expect(describeFilter({ f: "tags", op: "any", v: ["a", "b"] }, { field: f("tags"), tagName: (id) => (id === "a" ? "MAP 100" : "MAP 200") })).toBe("Tags has any of MAP 100, MAP 200");
    expect(describeFilter({ f: "since", op: "between", v: "2026-01-01", v2: "2026-03-31" }, { field: f("since") })).toBe("Customer since Jan 1, 2026 – Mar 31, 2026");
    expect(describeFilter({ f: "lastService", op: "never" }, { field: f("lastService") })).toBe("Last service: never");
    expect(describeFilter({ f: "service", op: "completed", v: ["s1"], from: "2026-04-01" }, { field: f("service"), serviceName: () => "Core aeration" })).toBe("Core aeration completed (Apr 1, 2026 – now)");
    expect(describeFilter({ f: "nextService", op: "no" }, { field: f("nextService") })).toBe("Nothing scheduled");
  });

  it("knows when a filter is ready to apply", () => {
    expect(filterReady({ f: "balance", op: "between", v: 10 }, filterField("balance"))).toBe(false);
    expect(filterReady({ f: "balance", op: "between", v: 10, v2: 20 }, filterField("balance"))).toBe(true);
    expect(filterReady({ f: "name", op: "contains", v: " " }, filterField("name"))).toBe(false);
    expect(filterReady({ f: "email", op: "blank" }, filterField("email"))).toBe(true);
    expect(filterReady({ f: "status", op: "nope", v: ["active"] }, filterField("status"))).toBe(false);
  });

  it("turns custom fields into filters by type", () => {
    const custom = [{ id: "c1", name: "Grass type", type: "select", options: ["Bermuda", "Fescue"] }, { id: "c2", name: "Gallons", type: "decimal", options: [] }];
    expect(filterField("cf:c1", custom)).toMatchObject({ label: "Grass type", kind: "enum", options: [["Bermuda", "Bermuda"], ["Fescue", "Fescue"]] });
    expect(filterField("cf:c2", custom)?.kind).toBe("number");
    expect(filterField("cf:zz", custom)).toBeUndefined();
  });

  it("an automation turned off: for the customer, a property, either or neither; one automation or any", () => {
    const field = filterField("automationOff")!;
    const A = "11111111-1111-4111-8111-111111111111";
    const automationName = (id: string) => (id === A ? "Failed payment (Crewdesk)" : "A removed automation");
    expect(field).toMatchObject({ label: "Automation turned off", kind: "automation", group: "Customer" });
    const say = (op: string, v?: string | null) => describeFilter({ f: "automationOff", op, v }, { field, automationName });
    expect(say("customer", A)).toBe('"Failed payment (Crewdesk)" turned off for the customer');
    expect(say("property", A)).toBe('"Failed payment (Crewdesk)" turned off for one of their properties');
    expect(say("either", A)).toBe('"Failed payment (Crewdesk)" turned off for the customer or one of their properties');
    expect(say("none", A)).toBe('"Failed payment (Crewdesk)" not turned off');
    // Nothing picked: any of them.
    expect(say("customer")).toBe("Any automation turned off for the customer");
    expect(say("either", null)).toBe("Any automation turned off for the customer or one of their properties");
    expect(say("none", "")).toBe("No automation turned off");
    expect(say("customer", "22222222-2222-4222-8222-222222222222")).toBe('"A removed automation" turned off for the customer');
    // Ready without a pick; not with a comparison it does not have.
    expect(filterReady({ f: "automationOff", op: "either" }, field)).toBe(true);
    expect(filterReady({ f: "automationOff", op: "customer", v: A }, field)).toBe(true);
    expect(filterReady({ f: "automationOff", op: "yes" }, field)).toBe(false);
    expect([automationPick(A), automationPick([A]), automationPick("any"), automationPick(null), automationPick(7)]).toEqual([A, A, null, null, null]);
    // It comes through the address (a link from Resources → Automations).
    expect(parseCustomerFilters(JSON.stringify([{ f: "automationOff", op: "customer", v: A }]))).toEqual([{ f: "automationOff", op: "customer", v: A }]);
    expect(CUSTOMER_COLUMNS.find((c) => c.key === "automationsOff")).toMatchObject({ label: "Automations off", group: "Customer" });
  });

  it("invoice delivery with nothing on file: the choices read as whole phrases, and the column is there", () => {
    const f = filterField("deliveryGap")!;
    expect(f).toMatchObject({ label: "Invoice delivery with nothing on file", group: "Contact", kind: "enum" });
    expect(f.options).toEqual([["text", "Text ticked, no cell phone"], ["email", "Email ticked, no email address"], ["paper", "Paper (mail) ticked, no billing address"]]);
    expect(describeFilter({ f: "deliveryGap", op: "is", v: ["paper"] }, { field: f })).toBe("Paper (mail) ticked, no billing address");
    expect(describeFilter({ f: "deliveryGap", op: "is", v: ["paper", "email"] }, { field: f })).toBe("Paper (mail) ticked, no billing address; or Email ticked, no email address");
    expect(describeFilter({ f: "deliveryGap", op: "isnot", v: ["text"] }, { field: f })).toBe("Not: Text ticked, no cell phone");
    expect(filterReady({ f: "deliveryGap", op: "is", v: [] }, f)).toBe(false);
    expect(filterReady({ f: "deliveryGap", op: "is", v: ["paper"] }, f)).toBe(true);
    expect(CUSTOMER_COLUMNS.find((c) => c.key === "deliveryGap")).toMatchObject({ label: "Delivery missing", group: "Contact" });
    // The same rule as ticking the box on the customer's page.
    expect(deliveryGaps({ delivery: ["paper", "email", "text"], email: null, billingEmail: "ap@x.test", phone: null, altPhone: "(405) 555-0101", billingStreet: "" })).toEqual(["text", "paper"]);
    expect(deliveryGaps({ delivery: ["email"], email: "a@x.test" })).toEqual([]);
    expect(deliveryGaps({ delivery: null })).toEqual([]);
    expect(deliveryNeeds("paper", { billingStreet: null })).toMatch(/no billing address on file/);
  });

  it("has more columns than Homeworks, nine on by default, each key once", () => {
    expect(CUSTOMER_COLUMNS.length).toBeGreaterThan(20);
    expect(DEFAULT_CUSTOMER_COLUMNS).toHaveLength(9);
    expect(new Set(CUSTOMER_COLUMNS.map((c) => c.key)).size).toBe(CUSTOMER_COLUMNS.length);
    expect(new Set(CUSTOMER_FILTER_FIELDS.map((c) => c.key)).size).toBe(CUSTOMER_FILTER_FIELDS.length);
  });
});
