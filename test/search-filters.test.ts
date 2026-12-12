import { describe, expect, it } from "vitest";
import { exclusionLabel, filterLabel, parseFilterArgument } from "../src/lib/search-filters";
import { SEARCH_TYPE_ORDER } from "../src/lib/types";

describe("exclusionLabel", () => {
  it("names a query made only of exclusions", () => {
    expect(exclusionLabel("-stripe")).toBe("Excluding “stripe”");
    expect(exclusionLabel(" -stripe   -brex ")).toBe("Excluding “stripe”, “brex”");
  });

  it("stays quiet for mixed queries, a bare dash, and plain terms", () => {
    expect(exclusionLabel("payments -stripe")).toBeUndefined();
    expect(exclusionLabel("-")).toBeUndefined();
    expect(exclusionLabel("stripe")).toBeUndefined();
    expect(exclusionLabel("")).toBeUndefined();
  });
});

describe("parseFilterArgument", () => {
  it("accepts every dropdown value and falls back to All", () => {
    for (const value of [...SEARCH_TYPE_ORDER, "staff"]) expect(parseFilterArgument(value)).toBe(value);
    expect(parseFilterArgument("all")).toBe("all");
    expect(parseFilterArgument("nonsense")).toBe("all");
    expect(parseFilterArgument(undefined)).toBe("all");
  });
});

describe("filterLabel", () => {
  it("labels staff and result types", () => {
    expect(filterLabel("staff")).toBe("YC Staff");
    expect(filterLabel("user")).toBe("People");
  });
});
