import { describe, expect, it } from "vitest";
import { changedPrice, defaultPriceNotice, packageBulkPricesSchema } from "../src/packages";

describe("changedPrice", () => {
  it("changes a price by a percentage, to the cent", () => {
    expect(changedPrice(4500, { by: "percent", value: 5 })).toBe(4725);
    expect(changedPrice(4500, { by: "percent", value: -10 })).toBe(4050);
    expect(changedPrice(4735, { by: "percent", value: 5 })).toBe(4972); // $49.7175
    expect(changedPrice(4250, { by: "percent", value: 3 })).toBe(4378); // $43.775 goes up, every time
    expect(changedPrice(4000, { by: "percent", value: 3.5 })).toBe(4140);
  });
  it("changes a price by an amount a round", () => {
    expect(changedPrice(4500, { by: "amount", value: 200 })).toBe(4700);
    expect(changedPrice(4500, { by: "amount", value: -500 })).toBe(4000);
    expect(changedPrice(300, { by: "amount", value: -500 })).toBe(0);
  });
  it("rounds to 25¢, 50¢ or the dollar", () => {
    expect(changedPrice(4735, { by: "percent", value: 5 }, 25)).toBe(4975);
    expect(changedPrice(4735, { by: "percent", value: 5 }, 50)).toBe(4950);
    expect(changedPrice(4735, { by: "percent", value: 5 }, 100)).toBe(5000);
    expect(changedPrice(4500, { by: "percent", value: 5 }, 100)).toBe(4700); // $47.25
    expect(changedPrice(4500, { by: "amount", value: 150 }, 100)).toBe(4700); // $46.50 goes up
    expect(changedPrice(4500, { by: "percent", value: 5 }, 7)).toBe(4725); // not a rounding we offer: to the cent
  });
  it("leaves a round priced at nothing alone", () => {
    expect(changedPrice(0, { by: "percent", value: 10 })).toBe(0);
    expect(changedPrice(0, { by: "amount", value: 200 })).toBe(0);
  });
});

describe("the change for everyone on a package", () => {
  const ok = (v: unknown) => packageBulkPricesSchema.safeParse(v).success;
  it("needs when it starts, how, and how much", () => {
    expect(ok({ kind: "renewal", by: "percent", value: 5 })).toBe(true);
    expect(packageBulkPricesSchema.parse({ kind: "renewal", by: "percent", value: "5" })).toMatchObject({ value: 5, roundTo: 1 });
    expect(ok({ kind: "permanent", by: "amount", value: 200, roundTo: 100 })).toBe(true);
    expect(ok({ kind: "temporary", by: "percent", value: -10, roundTo: 25 })).toBe(true);
    expect(ok({ by: "percent", value: 5 })).toBe(false);
    expect(ok({ kind: "someday", by: "percent", value: 5 })).toBe(false);
    expect(ok({ kind: "renewal", by: "percent", value: 0 })).toBe(false);
    expect(ok({ kind: "renewal", by: "percent", value: 900 })).toBe(false);
    expect(ok({ kind: "renewal", by: "percent", value: 2.125 })).toBe(false);
    expect(ok({ kind: "renewal", by: "amount", value: 1.5 })).toBe(false);
    expect(ok({ kind: "renewal", by: "percent", value: 5, roundTo: 10 })).toBe(false);
  });
  it("the notice is optional, and has wording to start from", () => {
    const n = defaultPriceNotice("renewal");
    expect(ok({ kind: "renewal", by: "percent", value: 5, notify: n })).toBe(true);
    expect(ok({ kind: "renewal", by: "percent", value: 5, notify: null })).toBe(true);
    expect(ok({ kind: "renewal", by: "percent", value: 5, notify: { ...n, subject: " " } })).toBe(false);
    expect(n.intro).toContain("{{PRICE_STARTS}}");
    expect(defaultPriceNotice("temporary").subject).toContain("this season");
  });
});
