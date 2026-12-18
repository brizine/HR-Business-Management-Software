import { describe, expect, it } from "vitest";
import { treatWords } from "../src/lawnArea";

describe("treatWords (what to treat, in the app's Open stop)", () => {
  it("says the whole lawn plainly and flags every part of it", () => {
    expect(treatWords({ lawnArea: "whole" })).toEqual({ words: "Entire lawn", only: false });
    expect(treatWords(null)).toEqual({ words: "Entire lawn", only: false });
    expect(treatWords({ lawnArea: "front" })).toEqual({ words: "Front lawn only", only: true });
    expect(treatWords({ lawnArea: "back" })).toEqual({ words: "Back lawn only", only: true });
    expect(treatWords({ lawnArea: "other" })).toEqual({ words: "Other lawn area only", only: true });
  });
  it("names a company size and a typed size", () => {
    const id = "0b8f3f7e-1111-4222-8333-944455556666";
    expect(treatWords({ lawnArea: `cf:${id}` }, { [id]: "Side Yard" })).toEqual({ words: "Side Yard only", only: true });
    expect(treatWords({ lawnArea: `cf:${id}` })).toEqual({ words: "A part of the lawn only (see notes)", only: true });
    expect(treatWords({ lawnArea: "custom", lawnAreaSqFt: 2400 })).toEqual({ words: "2,400 sq ft only", only: true });
  });
});
