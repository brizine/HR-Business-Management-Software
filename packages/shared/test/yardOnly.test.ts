/** A line priced from one part of the yard says so to the customer, without the square feet. */
import { describe, expect, it } from "vitest";
import { estimatePrices, yardNoteFor, yardOnlyWords } from "../src";

describe("the yard note on estimate lines", () => {
  it("says back yard only or front yard only, and nothing for the whole lawn or other sizes", () => {
    expect(yardOnlyWords("back")).toBe("back yard only");
    expect(yardOnlyWords("front")).toBe("front yard only");
    for (const a of ["whole", "other", "custom", "cf:00000000-0000-4000-8000-000000000001", null, undefined]) expect(yardOnlyWords(a)).toBeNull();
  });

  it("isn't added again when the line's wording already says it", () => {
    expect(yardNoteFor({ description: "Flea and tick", lawnArea: "back" })).toBe("back yard only");
    expect(yardNoteFor({ description: "Flea & tick (back yard only)", lawnArea: "back" })).toBeNull();
    expect(yardNoteFor({ description: "Flea & tick (back lawn only)", lawnArea: "back" })).toBeNull();
    expect(yardNoteFor({ description: "Flea & tick (back yard only)", lawnArea: "front" })).toBe("front yard only");
    expect(yardNoteFor({ description: "Flea and tick", lawnArea: "whole" })).toBeNull();
  });

  it("goes with the service's name in the price list a text carries", () => {
    expect(estimatePrices([
      { serviceTypeId: "f", description: "Flea and tick", quantity: 1, unitPriceCents: 2500, optional: true, lawnArea: "back" },
      { serviceTypeId: "w", description: "Weed control", quantity: 1, unitPriceCents: 4500, lawnArea: "whole" },
    ])).toBe("Flea and tick (back yard only) $25.00 (optional); Weed control $45.00");
    // The same service for the whole yard and for the back yard alone are two lines, even at the same price.
    expect(estimatePrices([
      { serviceTypeId: "f", description: "Flea and tick", quantity: 1, unitPriceCents: 2500, lawnArea: "back" },
      { serviceTypeId: "f", description: "Flea and tick", quantity: 1, unitPriceCents: 2500 },
    ])).toBe("Flea and tick (back yard only) $25.00; Flea and tick $25.00");
  });
});
