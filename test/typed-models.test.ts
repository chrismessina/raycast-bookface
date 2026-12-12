import { describe, expect, it } from "vitest";
import { TYPED_SEARCH, type StaffMember } from "../src/lib/typed-search";

const csvSpec = (key: "yc_company" | "user" | "post") => {
  const spec = TYPED_SEARCH[key];
  if (spec?.format !== "csv") throw new Error(`${key} is not a CSV spec`);
  return spec;
};

describe("typed company rows", () => {
  const m = csvSpec("yc_company").toModel({
    id: "201",
    name: "Acme",
    link: "[Acme](https://bookface.ycombinator.com/company/201)",
    batch: "W20",
    status: "Acquired",
    partners: "Gustaf, Jared",
    team_size: "0",
    website: "javascript:alert(1)",
    "active_founders.link": `"[Ada Example](https://bookface.ycombinator.com/user/101)", "[Elsewhere](https://evil.example.com/user/9)"`,
  });

  it("shares kind and id with the untyped company result", () => {
    expect([m.kind, m.id, m.ref?.id]).toEqual(["company", 201, 201]);
  });

  it("hides yc's 0 team size and a non-http website", () => {
    const titles = m.metadata.map((x) => x.title);
    expect(titles).not.toContain("Team Size");
    expect(titles).not.toContain("Website");
    expect(titles.filter((t) => t === "Partner")).toHaveLength(2);
    expect(m.partners).toEqual(["Gustaf", "Jared"]);
  });

  it("only counts Bookface user links as founders", () => {
    expect(m.related.map((r) => r.id)).toEqual([101]);
  });
});

describe("typed founder rows", () => {
  it("links companies from experiences and dedupes them", () => {
    const m = csvSpec("user").toModel({
      id: "101",
      first_name: "Ada",
      last_name: "Example",
      batches: "W20",
      current_experiences: `[{"link":"[Acme](https://bookface.ycombinator.com/company/201)"},{"link":"Weekend Fund"}]`,
      past_experiences: `[{"link":"[Acme](https://bookface.ycombinator.com/company/201)"},{"link":"[Globex](https://bookface.ycombinator.com/company/202)"}]`,
    });
    expect(m.related.map((r) => r.id)).toEqual([201, 202]);
    expect(m.markdown).toContain("## Current\n- [Acme](https://bookface.ycombinator.com/company/201)\n- Weekend Fund");
  });
});

describe("typed forum rows", () => {
  it("keys a comment apart from posts", () => {
    const comment = csvSpec("post").toModel({ id: "301", item_type: "Comment", link: "[Re: Anvils](https://bookface.ycombinator.com/posts/301)" });
    const post = csvSpec("post").toModel({ id: "301", item_type: "Post", link: "[Anvils](https://bookface.ycombinator.com/posts/301)" });
    expect([comment.kind, post.kind]).toEqual(["comment", "post"]);
    expect(comment.viewTitle).toBe("View Comment");
  });
});

describe("staff rows", () => {
  const staff = TYPED_SEARCH.staff;
  if (staff?.format !== "staff") throw new Error("staff spec missing");

  it("takes the person ref from the /user link, not the staff id", () => {
    const member: StaffMember = {
      id: 5,
      name: "Gus Partner",
      title: "Partner",
      email: "gus@example.com",
      link: "[Gus Partner](https://bookface.ycombinator.com/user/678)",
      executive_assistants: [{ id: 6, name: "Eve Assistant", link: "[Eve](https://bookface.ycombinator.com/user/679)" }],
    };
    const m = staff.toModel(member);
    expect([m.kind, m.id, m.ref?.id]).toEqual(["staff", 5, 678]);
    expect(m.related).toEqual([
      { kind: "user", id: 679, name: "Eve Assistant", url: "https://bookface.ycombinator.com/user/679" },
    ]);
    expect(m.metadata.find((x) => x.title === "Email")).toMatchObject({ type: "link", url: "mailto:gus@example.com" });
  });

  it("has no ref without a Bookface user link", () => {
    expect(staff.toModel({ id: 7, name: "No Link" }).ref).toBeUndefined();
  });
});
