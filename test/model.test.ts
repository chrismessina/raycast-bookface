import { describe, expect, it } from "vitest";
import { codeBlock, escapeMarkdown, markdownLink, relativeDate, specified, statusTag } from "../src/lib/format";
import { detailsGroup, parseLaunchContext, partnerMeta } from "../src/lib/model";

describe("markdownLink", () => {
  it("escapes brackets and backslashes in the title, backslashes first", () => {
    expect(markdownLink("A [b] \\", "https://x.test")).toBe("[A \\[b\\] \\\\](https://x.test)");
  });
});

describe("escapeMarkdown", () => {
  it("escapes every markdown syntax character", () => {
    const syntax = "\\`*_{}[]()<>#+!|~-";
    expect(escapeMarkdown(syntax)).toBe([...syntax].map((c) => `\\${c}`).join(""));
    expect(escapeMarkdown("plain text 1.")).toBe("plain text 1.");
  });
});

describe("relativeDate", () => {
  const now = Date.parse("2026-12-12T12:00:00Z");
  it("picks the largest whole unit", () => {
    expect(relativeDate("2026-12-12T11:30:00Z", now)).toBe("30m ago");
    expect(relativeDate("2026-12-12T07:00:00Z", now)).toBe("5h ago");
    expect(relativeDate("2026-12-02T12:00:00Z", now)).toBe("10d ago");
    expect(relativeDate("2026-09-12T12:00:00Z", now)).toBe("3mo ago");
    expect(relativeDate("2024-12-12T12:00:00Z", now)).toBe("2y ago");
  });
  it("returns empty text for an unreadable date", () => {
    expect(relativeDate("soon", now)).toBe("");
  });
});

describe("specified", () => {
  it("drops yc's Unspecified placeholder and blanks", () => {
    expect(specified(["B2B", "Unspecified", " ", null, "Fintech"])).toEqual(["B2B", "Fintech"]);
    expect(specified(undefined)).toEqual([]);
  });
});

describe("statusTag", () => {
  it("raises only the first letter and colors known statuses", () => {
    expect(statusTag("acquired")).toEqual({ text: "Acquired", color: "color:Blue" });
    expect(statusTag("Not YC")).toEqual({ text: "Not YC", color: undefined });
  });
});

describe("parseLaunchContext", () => {
  it("rebuilds a record's URL from its id, never from the link", () => {
    expect(
      parseLaunchContext({ recordRef: { kind: "user", id: 42, name: " Ada ", url: "https://evil.example.com" } }),
    ).toEqual({ recordRef: { kind: "user", id: 42, name: "Ada", url: "https://bookface.ycombinator.com/user/42" } });
  });

  it("rejects unknown kinds, bad ids and empty or long names", () => {
    expect(parseLaunchContext({ recordRef: { kind: "post", id: 1, name: "x" } })).toBeUndefined();
    expect(parseLaunchContext({ recordRef: { kind: "user", id: -1, name: "x" } })).toBeUndefined();
    expect(parseLaunchContext({ recordRef: { kind: "user", id: 1.5, name: "x" } })).toBeUndefined();
    expect(parseLaunchContext({ recordRef: { kind: "user", id: 1, name: "  " } })).toBeUndefined();
    expect(parseLaunchContext({ recordRef: { kind: "user", id: 1, name: "x".repeat(201) } })).toBeUndefined();
    expect(parseLaunchContext("nope")).toBeUndefined();
  });

  it("accepts a partner name", () => {
    expect(parseLaunchContext({ partner: "Gustaf" })).toEqual({ partner: "Gustaf" });
  });
});

describe("partnerMeta", () => {
  it("makes one deeplink row per partner", () => {
    const rows = partnerMeta(["Gustaf", "Jared"]);
    expect(rows.map((r) => r.type === "link" && r.text)).toEqual(["Gustaf", "Jared"]);
    expect(rows[0].type === "link" && rows[0].url).toContain(encodeURIComponent('"partner":"Gustaf"'));
  });
});

describe("detailsGroup", () => {
  it("shares one Details choice between comments and posts, and between article kinds", () => {
    expect(detailsGroup("comment")).toBe("post");
    expect(detailsGroup("knowledge_base")).toBe("startup_library");
    expect(detailsGroup("company")).toBe("company");
    expect(detailsGroup("staff")).toBe("staff");
  });
});

describe("codeBlock", () => {
  it("fences plain text with three backticks and an optional language", () => {
    expect(codeBlock("exit 1")).toBe("```\nexit 1\n```");
    expect(codeBlock("{}", "json")).toBe("```json\n{}\n```");
  });

  it("outgrows the longest backtick run so the body cannot close the fence", () => {
    expect(codeBlock("before ``` after")).toBe("````\nbefore ``` after\n````");
  });
});
