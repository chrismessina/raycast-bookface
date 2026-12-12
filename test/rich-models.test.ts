import { describe, expect, it } from "vitest";
import { modelFromItem } from "../src/lib/rich-models";
import { companyItem, postItem, userItem } from "./fixtures";

describe("modelFromItem: user", () => {
  const m = modelFromItem(userItem);

  it("keys the person by kind and user id", () => {
    expect([m.kind, m.id, m.ref?.kind, m.ref?.id]).toEqual(["user", 101, "user", 101]);
  });

  it("lists each company with an id once, YC companies first", () => {
    expect(m.related.map((r) => [r.kind, r.id, r.name])).toEqual([
      ["company", 201, "Acme"],
      ["company", 202, "Globex"],
    ]);
  });

  it("links companies with an id in the profile, and keeps others as text", () => {
    expect(m.markdown).toContain("## YC Companies\n- **[Acme](https://bookface.ycombinator.com/company/201)** — CEO");
    expect(m.markdown).toContain("- **Side Project**");
  });

  it("shows the batch and drops Unspecified industries", () => {
    expect(m.metadata.map((x) => x.title)).toEqual(["Batch", "Location"]);
    expect(m.subtitle).toBe("CEO · Acme");
  });
});

describe("modelFromItem: company", () => {
  const m = modelFromItem(companyItem);

  it("is a company, with founders who have an account as related people", () => {
    expect([m.kind, m.id]).toEqual(["company", 201]);
    expect(m.related).toEqual([
      { kind: "user", id: 101, name: "Ada Example", url: "https://bookface.ycombinator.com/user/101" },
    ]);
    expect(m.markdown).toContain("- **No Account**");
  });

  it("falls back to the type icon for Bookface's missing-logo placeholder", () => {
    expect(m.icon).toBe("icon:Building");
  });
});

describe("modelFromItem: post", () => {
  const m = modelFromItem(postItem);

  it("relates the author, their company and a different top commenter", () => {
    expect(m.related.map((r) => `${r.kind}-${r.id}`)).toEqual(["user-101", "company-201", "user-102"]);
  });

  it("links the author row back into the extension", () => {
    const author = m.metadata.find((x) => x.title === "Author");
    expect(author?.type === "link" && author.url).toMatch(/^raycast:\/\/.*search\?context=/);
  });

  it("includes the top comment in the body", () => {
    expect(m.markdown).toContain("**Top comment** — Bo Sample\n\nNice anvils.");
  });
});
