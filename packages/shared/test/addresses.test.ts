import { describe, expect, it } from "vitest";
import { OK_COUNTIES, addressKey, countyLabel, titleCaseAddress, typedAddressKeys, typedStreetForms, typedStreetWords } from "../src/addresses";

describe("address keys", () => {
  it("builds keys from 911 records", () => {
    expect(addressKey({ number: 1601, street: "DESKIN", streetType: "DRIVE" })).toBe("1601 DESKIN DR");
    expect(addressKey({ number: 12488, street: "160TH", streetType: "STREET", sufDir: null })).toBe("12488 160TH ST");
    expect(addressKey({ number: 933, street: "AMBIVI", streetType: "CIRCLE", sufDir: " " })).toBe("933 AMBIVI CIR");
  });

  it("matches what people type, with or without direction, type spelled out, city and ZIP", () => {
    expect(typedAddressKeys("1601 Deskin Dr Norman, OK 73069")!.keys[0]).toBe("1601 DESKIN DR NORMAN");
    expect(typedAddressKeys("1601 Deskin Dr Norman, OK 73069")!.keys).toContain("1601 DESKIN DR");
    expect(typedAddressKeys("1601 Deskin Drive")!.keys[0]).toBe("1601 DESKIN DR");
    expect(typedAddressKeys("201 W. Gray St")!.keys[0]).toBe("201 GRAY ST");
    expect(typedAddressKeys("201 West Gray")!.keys[0]).toBe("201 GRAY");
    expect(typedAddressKeys("1601 Desk")!.keys[0]).toBe("1601 DESK");
    expect(typedAddressKeys("1601 Deskin Dr Norman OK 73069")!.extra).toEqual(expect.arrayContaining(["NORMAN", "OK", "73069"]));
    expect(typedAddressKeys("Deskin Dr")).toBeNull();
  });

  it("keeps the words of a street's name whole, and a court is not Connecticut (3924 Knob Hill Ct)", () => {
    const key = addressKey({ number: 3924, street: "KNOB HILL", streetType: "CT" });
    expect(key).toBe("3924 KNOB HILL CT");
    for (const typed of ["3924 Knob Hill Ct", "3924 knob hill court", "3924 Knob Hill Ct, Norman, OK 73072", "3924 Knob Hill Court Norman OK 73072"]) {
      const t = typedAddressKeys(typed)!;
      expect(t.otherState).toBe(false);
      expect(t.keys).toContain(key);
    }
    expect(typedAddressKeys("3924 Knob Hill Ct")!.keys[0]).toBe(key);
    // Without the type: the whole name is a prefix of the key.
    expect(typedAddressKeys("3924 Knob Hill")!.keys).toContain("3924 KNOB HILL");
    // Other name words that are also street types stay whole too.
    expect(typedAddressKeys("100 Park View Lane")!.keys[0]).toBe("100 PARK VIEW LN");
    expect(typedAddressKeys("2201 Creek Ridge Dr")!.keys[0]).toBe("2201 CREEK RIDGE DR");
  });

  it("only takes a state where a state goes", () => {
    expect(typedAddressKeys("100 Main St NE")!.otherState).toBe(false);
    expect(typedAddressKeys("100 Main St NE")!.keys[0]).toBe("100 MAIN ST NE");
    expect(typedAddressKeys("100 Main Street Northeast")!.keys[0]).toBe("100 MAIN ST NE");
    expect(typedAddressKeys("123 Main St, Dallas, TX 75201")!.otherState).toBe(true);
    expect(typedAddressKeys("123 Main St Dallas TX")!.otherState).toBe(true);
    expect(typedAddressKeys("1601 Deskin Dr, Norman, OK 73069")!.otherState).toBe(false);
  });

  it("formats for display", () => {
    expect(titleCaseAddress("1601 DESKIN DR")).toBe("1601 Deskin Dr");
    expect(titleCaseAddress("201 W GRAY ST")).toBe("201 W Gray St");
    expect(titleCaseAddress("12488 160TH ST")).toBe("12488 160th St");
    expect(countyLabel("MCCLAIN")).toBe("McClain County");
    expect(countyLabel("LE FLORE")).toBe("Le Flore County");
    expect(OK_COUNTIES).toHaveLength(77);
  });
});

describe("street names typed without a number", () => {
  it("turns them into words to look for", () => {
    expect(typedStreetWords("Deskin")).toEqual(["DESKIN"]);
    expect(typedStreetWords("deskin drive")).toEqual(["DESKIN", "DR"]);
    expect(typedStreetWords("W Gray St")).toEqual(["GRAY", "ST"]);
    expect(typedStreetWords("Deskin Dr, Norman OK")).toEqual(["DESKIN", "DR"]);
    expect(typedStreetWords("1601 Deskin")).toBeNull();
    expect(typedStreetWords("ab")).toBeNull();
  });

  it("keeps a street's name whole and tries both forms of a last word that could be a type", () => {
    expect(typedStreetWords("Knob Hill Court")).toEqual(["KNOB", "HILL", "CT"]);
    expect(typedStreetWords("knob hill ct")).toEqual(["KNOB", "HILL", "CT"]);
    expect(typedStreetForms("Knob Hill")).toEqual([["KNOB", "HL"], ["KNOB", "HILL"]]);
    expect(typedStreetForms("Deskin")).toEqual([["DESKIN"]]);
  });
});
