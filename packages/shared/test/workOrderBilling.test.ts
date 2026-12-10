import { describe, expect, it } from "vitest";
import { prepaymentFor, upcomingBilling, workOrderBilling } from "../src/workOrderBilling";

const done = { status: "completed", billing: "invoice", invoiced: false, invoice: null, lines: [] };

describe("workOrderBilling", () => {
  it("says nothing for work orders not done", () => {
    expect(workOrderBilling({ ...done, status: "skipped" })).toBeNull();
    expect(workOrderBilling({ ...done, status: "open" })).toBeNull();
  });
  it("names the invoice and where it stands", () => {
    expect(workOrderBilling({ ...done, invoiced: true, invoice: { id: "i1", number: 1042, status: "paid", balanceCents: 0 } })).toEqual({ text: "Invoice 1042 · Paid", tone: "ok", invoiceId: "i1" });
    expect(workOrderBilling({ ...done, invoiced: true, invoice: { id: "i1", number: 1042, status: "paid", balanceCents: 0, prepaid: true } })?.text).toBe("Invoice 1042 · Prepaid");
    expect(workOrderBilling({ ...done, invoiced: true, invoice: { id: "i1", number: 1042, status: "partial", balanceCents: 4500 } })).toEqual({ text: "Invoice 1042 · $45.00 owed", tone: "bad", invoiceId: "i1" });
    expect(workOrderBilling({ ...done, invoiced: true, invoice: { id: "i2", number: null, status: "draft", balanceCents: 4500 } })).toEqual({ text: "Draft invoice · not sent yet", tone: "warn", invoiceId: "i2" });
  });
  it("is not invoiced yet with no invoice, or a voided one", () => {
    expect(workOrderBilling(done)).toEqual({ text: "Not invoiced yet", tone: "warn" });
    expect(workOrderBilling({ ...done, invoice: { id: "i3", number: 9, status: "void" } })).toEqual({ text: "Not invoiced yet", tone: "warn" });
  });
  it("covers don't-invoice and level billing", () => {
    expect(workOrderBilling({ ...done, billing: "none", invoiced: null })?.text).toBe("Not billed");
    expect(workOrderBilling({ ...done, billing: "level", invoiced: null, levelAgreement: { label: "LB-2" } })?.text).toBe("Level billing LB-2");
    // Level billing with extra services it doesn't cover: those are invoiced from the work order.
    expect(workOrderBilling({ ...done, billing: "level", invoiced: false, levelAgreement: { label: "LB-2" } })?.text).toBe("Not invoiced yet");
  });
});

describe("prepaymentFor and upcomingBilling", () => {
  const pp = (o: object) => ({ number: 3, status: "open", cashLeftCents: 10000, propertyIds: [], serviceTypeIds: [], ...o });
  const v = { status: "open", billing: "invoice", propertyId: "p1", lines: [{ serviceTypeId: "s1" }] };
  it("finds an open prepayment with money left for the property and a service on it", () => {
    expect(prepaymentFor(v, [pp({})])?.number).toBe(3);
    expect(prepaymentFor(v, [pp({ propertyIds: ["p1"], serviceTypeIds: ["s1", "s2"] })])?.number).toBe(3);
    expect(prepaymentFor(v, [pp({ propertyId: "p1" })])?.number).toBe(3);
  });
  it("skips used-up, unpaid, other-property and other-service prepayments", () => {
    expect(prepaymentFor(v, [pp({ cashLeftCents: 0 })])).toBeNull();
    expect(prepaymentFor(v, [pp({ status: "requested" })])).toBeNull();
    expect(prepaymentFor(v, [pp({ propertyIds: ["p2"] })])).toBeNull();
    expect(prepaymentFor(v, [pp({ serviceTypeIds: ["s9"] })])).toBeNull();
    expect(prepaymentFor({ ...v, billing: "none" }, [pp({})])).toBeNull();
  });
  it("badges level billing first, then a prepayment", () => {
    expect(upcomingBilling({ ...v, billing: "level", levelAgreement: { label: "LB-1" } }, [pp({})])?.text).toBe("Level billing LB-1");
    expect(upcomingBilling(v, [pp({})])?.text).toBe("Prepaid (PP-3)");
    expect(upcomingBilling(v, [])).toBeNull();
  });
});
