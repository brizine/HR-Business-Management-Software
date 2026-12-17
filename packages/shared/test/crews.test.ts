import { describe, expect, it } from "vitest";
import { assignTruckSchema, crewPeople, crewSchema, dayRosters, emptyTruckChange, packageSchema, packageToLines, packageTotal, propertyPackageSchema, roundMissed, samePeople, truckDaySchema, withTruckChange } from "../src";

const sid = "7f9d1c0e-5b6a-4e8f-9a1b-2c3d4e5f6a7b";
describe("crews", () => {
  it("needs a name; the lead counts as a member", () => {
    expect(crewSchema.safeParse({ name: " " }).success).toBe(false);
    const c = crewSchema.parse({ name: "Crew 1 – Spray", leadId: "a1b2c3d4-0000-4000-8000-000000000001", memberIds: ["a1b2c3d4-0000-4000-8000-000000000002", "a1b2c3d4-0000-4000-8000-000000000001"], assetId: "" });
    expect(c).toMatchObject({ color: "#2563eb", assetId: null, active: true, updateOpenWorkOrders: false });
    expect(crewPeople(c)).toEqual(["a1b2c3d4-0000-4000-8000-000000000001", "a1b2c3d4-0000-4000-8000-000000000002"]);
  });
});

describe("packages", () => {
  it("a round is a service with a window; the rate can be left to the lawn", () => {
    const round = { name: "Early Spring", serviceTypeId: sid, startDate: "2026-01-01", endDate: "2026-03-01", minDays: "35", unitPriceCents: "", budgetedHours: "" };
    const ok = packageSchema.parse({ name: "Eco Lawn Service", renewalDate: "2026-12-25", rounds: [round] });
    expect(ok.rounds[0]).toMatchObject({ minDays: 35, unitPriceCents: null, budgetedHours: null });
    expect(ok).toMatchObject({ active: true, renewalDate: "2026-12-25" });
    expect(packageSchema.safeParse({ name: "Eco Lawn Service", rounds: [] }).success).toBe(false);
    const issues = (rounds: unknown[]) => { const r = packageSchema.safeParse({ name: "X", rounds }); return r.success ? [] : r.error.issues.map((i) => i.message); };
    expect(issues([{ ...round, serviceTypeId: "" }])).toEqual(["Pick the round's service"]);
    expect(issues([{ ...round, startDate: "" }])).toEqual(["Give the round a start date"]);
    expect(issues([{ ...round, endDate: "2025-12-01" }])).toEqual(["Early Spring ends before it starts"]);
  });

  it("putting it on a property: every included round needs a rate; a missed round is one whose window ended", () => {
    const base = { propertyId: sid, packageId: sid };
    const none = propertyPackageSchema.safeParse({ ...base, rounds: [{ roundId: sid, include: false }] });
    expect(none.success ? [] : none.error.issues.map((i) => i.message)).toEqual(["Include at least one round"]);
    const unpriced = propertyPackageSchema.safeParse({ ...base, rounds: [{ roundId: sid, include: true, unitPriceCents: "" }] });
    expect(unpriced.success ? [] : unpriced.error.issues.map((i) => i.message)).toEqual(["Give every included round a rate"]);
    expect(propertyPackageSchema.parse({ ...base, crewId: "", rounds: [{ roundId: sid, unitPriceCents: 14500 }] })).toMatchObject({ renewal: "auto", crewId: null, rounds: [{ include: true, quantity: 1, scheduleMissed: false }] });
    expect(roundMissed({ endDate: "2026-03-01" }, "2026-03-01")).toBe(false);
    expect(roundMissed({ endDate: "2026-03-01" }, "2026-03-02")).toBe(true);
  });

  it("turns into line items priced for the lawn", () => {
    const services = [{ id: sid, pricing: "per_thousand", priceCents: 425, minimumCents: 4000, brackets: [] }];
    const pkg = [{ serviceTypeId: sid, description: "Fertilizer", quantity: 1, unitPriceCents: null }, { serviceTypeId: null, description: "Edging", quantity: 2, budgetedHours: 0.25, unitPriceCents: 1500 }];
    const lines = packageToLines(pkg, services, 11000);
    expect(lines.map((l) => l.unitPriceCents)).toEqual([4675, 1500]);
    expect(packageTotal(lines)).toBe(4675 + 3000);
    // No lawn size yet: the per-lawn service can't be priced.
    const unknown = packageToLines(pkg, services, null);
    expect(unknown[0].unitPriceCents).toBeNull();
    expect(packageTotal(unknown)).toBeNull();
  });
});

describe("trucks: who rides each truck on a day", () => {
  const [jose, luis, carlos, mike] = ["00000000-0000-4000-8000-00000000000a", "00000000-0000-4000-8000-00000000000b", "00000000-0000-4000-8000-00000000000c", "00000000-0000-4000-8000-00000000000d"];
  const trucks = [
    { id: "t1", people: [mike], assetId: "v1" },
    { id: "t2", people: [jose], assetId: "v2" },
    { id: "t3", people: [carlos, luis], assetId: "v3" },
  ];
  it("with no change, everyone rides their usual truck", () => {
    const r = dayRosters(trucks, []);
    expect(r.get("t3")).toMatchObject({ people: [carlos, luis], peopleChanged: false, vehicleChanged: false, lent: [] });
  });
  it("someone put on another truck for the day comes off their usual one; the vehicle can change too", () => {
    const r = dayRosters(trucks, [{ crewId: "t2", vehicleSet: true, assetId: "spare", peopleSet: true, employeeIds: [jose, luis] }]);
    expect(r.get("t2")).toMatchObject({ people: [jose, luis], vehicleId: "spare", peopleChanged: true, vehicleChanged: true });
    expect(r.get("t3")).toMatchObject({ people: [carlos], peopleChanged: true, lent: [{ employeeId: luis, crewId: "t2" }] });
    expect(r.get("t1")).toMatchObject({ people: [mike], peopleChanged: false });
  });
  it("a new lead for the day counts as a change; the same people in another order with the same lead don't", () => {
    expect(dayRosters(trucks, [{ crewId: "t3", vehicleSet: false, assetId: null, peopleSet: true, employeeIds: [luis, carlos] }]).get("t3")!.peopleChanged).toBe(true);
    expect(samePeople([carlos, luis], [luis, carlos])).toBe(true);
  });
  it("saving a change takes its people off any other truck's change that day; a change of nothing is no row", () => {
    const rows = [{ crewId: "t3", vehicleSet: false, assetId: null, peopleSet: true, employeeIds: [carlos, luis] }];
    const after = withTruckChange(rows, { crewId: "t2", vehicleSet: false, assetId: null, peopleSet: true, employeeIds: [jose, luis] }, "t2");
    expect(after.find((r) => r.crewId === "t3")!.employeeIds).toEqual([carlos]);
    expect(withTruckChange(after, null, "t2").some((r) => r.crewId === "t2")).toBe(false);
    expect(emptyTruckChange({ vehicleSet: false, peopleSet: false, note: null })).toBe(true);
    expect(emptyTruckChange({ vehicleSet: false, peopleSet: false, note: "At Ford" })).toBe(false);
  });
  it("a change covers one to 31 days; the assigned truck can be cleared", () => {
    expect(truckDaySchema.safeParse({ crewId: jose, dates: [] }).success).toBe(false);
    expect(truckDaySchema.parse({ crewId: jose, dates: ["2027-04-13"], note: "" })).toMatchObject({ note: null, vehicle: { set: false }, people: { set: false }, alsoVisitIds: [] });
    expect(assignTruckSchema.parse({ crewId: "", propertyIds: [jose] })).toMatchObject({ crewId: null, packages: true, series: true, waiting: true });
  });
});
