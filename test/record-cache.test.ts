import { describe, expect, it, vi } from "vitest";
import type { RecordModel } from "../src/lib/model";
// The login the cache checks on every read and write; a test changes it to
// stand in for `yc login` / `yc logout` in a terminal.
const login = vi.hoisted(() => ({ current: "credentials-a" as string | undefined }));
vi.mock("../src/lib/yc", () => ({ loginFingerprint: () => login.current }));

import { cachedProfile, cachedRecord, heldRecord, mergeModels, rememberRecords } from "../src/lib/record-cache";

// The cache is module state for the whole command, so each test uses its own ids.
function model(over: Partial<RecordModel> & Pick<RecordModel, "kind" | "id">): RecordModel {
  return {
    title: "T",
    url: "https://bookface.ycombinator.com/x",
    icon: "icon",
    viewTitle: "View",
    markdown: "# T",
    metadata: [],
    related: [],
    copies: [],
    accessories: [],
    ...over,
  };
}
const ref = (kind: "user" | "company", id: number) => ({ kind, id, name: "N", url: "u" });

describe("mergeModels", () => {
  it("keeps the base's prose and adds only facts the base lacks", () => {
    const base = model({
      kind: "company",
      id: 1,
      markdown: "# Rich",
      metadata: [{ type: "label", title: "Location", text: "A" }],
      related: [ref("user", 10)],
      copies: [{ title: "Copy Name", content: "x" }],
    });
    const extra = model({
      kind: "company",
      id: 1,
      markdown: "# Typed",
      metadata: [
        { type: "label", title: "Location", text: "B" },
        { type: "label", title: "Team Size", text: "5" },
      ],
      related: [ref("user", 10), ref("user", 11)],
      partners: ["Gustaf"],
      copies: [
        { title: "Copy Name", content: "y" },
        { title: "Copy One-Liner", content: "z" },
      ],
    });
    const merged = mergeModels(base, extra);
    expect(merged.markdown).toBe("# Rich");
    expect(merged.metadata).toEqual([
      { type: "label", title: "Location", text: "A" },
      { type: "label", title: "Team Size", text: "5" },
    ]);
    expect(merged.related.map((r) => r.id)).toEqual([10, 11]);
    expect(merged.partners).toEqual(["Gustaf"]);
    expect(merged.copies.map((c) => c.content)).toEqual(["x", "z"]);
  });
});

describe("the session cache", () => {
  it("merges a typed row into a rich result of the same company, whichever came first", () => {
    const typed = model({ kind: "company", id: 1001, ref: ref("company", 1001), metadata: [{ type: "label", title: "Team Size", text: "5" }] });
    const rich = model({ kind: "company", id: 1001, ref: ref("company", 1001), markdown: "# Rich" });
    rememberRecords([typed], "typed");
    rememberRecords([rich], "rich");
    const held = heldRecord(typed);
    expect(held.markdown).toBe("# Rich");
    expect(held.metadata.map((m) => m.title)).toEqual(["Team Size"]);
  });

  it("does not count a staff row alone as a downloaded profile", () => {
    const staff = model({ kind: "staff", id: 5, ref: ref("user", 1002), metadata: [{ type: "label", title: "Email", text: "e" }] });
    rememberRecords([staff], "typed");
    expect(cachedProfile(ref("user", 1002))).toBeUndefined();
    expect(cachedRecord(ref("user", 1002))?.metadata[0].title).toBe("Email");

    rememberRecords([model({ kind: "user", id: 1002, ref: ref("user", 1002), markdown: "# Profile" })], "rich");
    const profile = cachedProfile(ref("user", 1002));
    expect(profile?.markdown).toBe("# Profile");
    expect(profile?.metadata.map((m) => m.title)).toEqual(["Email"]);
  });

  it("merges a rich result into a typed row that arrived later", () => {
    rememberRecords([model({ kind: "user", id: 1006, ref: ref("user", 1006), markdown: "# Rich" })], "rich");
    const typed = model({ kind: "user", id: 1006, ref: ref("user", 1006), partners: ["Gustaf"] });
    rememberRecords([typed], "typed");
    const held = heldRecord(typed);
    expect(held.markdown).toBe("# Rich");
    expect(held.partners).toEqual(["Gustaf"]);
  });

  it("caches posts, deals and both article kinds by kind and id, but not comments", () => {
    for (const kind of ["post", "deal", "startup_library", "knowledge_base"] as const) {
      rememberRecords([model({ kind, id: 1003, markdown: `# Held ${kind}` })], "rich");
      expect(heldRecord(model({ kind, id: 1003 })).markdown).toBe(`# Held ${kind}`);
    }

    rememberRecords([model({ kind: "comment", id: 1004, markdown: "# Comment" })], "typed");
    expect(heldRecord(model({ kind: "post", id: 1004 })).markdown).toBe("# T");
    expect(heldRecord(model({ kind: "comment", id: 1004 })).markdown).toBe("# T");
  });

  it("keeps Startup Library and Knowledge Base articles with the same id apart", () => {
    rememberRecords([model({ kind: "knowledge_base", id: 1005, markdown: "# KB" })], "rich");
    rememberRecords([model({ kind: "startup_library", id: 1005, markdown: "# Library" })], "rich");
    expect(heldRecord(model({ kind: "knowledge_base", id: 1005 })).markdown).toBe("# KB");
    expect(heldRecord(model({ kind: "startup_library", id: 1005 })).markdown).toBe("# Library");
  });

  it("skips a content row without a usable id", () => {
    rememberRecords([model({ kind: "deal", id: Number("x"), markdown: "# NaN" })], "typed");
    expect(heldRecord(model({ kind: "deal", id: Number("x") })).markdown).toBe("# T");
  });
});

describe("the session cache across logins", () => {
  it("serves nothing downloaded under a previous login", () => {
    login.current = "credentials-a";
    rememberRecords([model({ kind: "company", id: 9001, ref: ref("company", 9001) })], "rich");
    expect(cachedProfile({ kind: "company", id: 9001 })).toBeDefined();

    login.current = "credentials-b";
    expect(cachedProfile({ kind: "company", id: 9001 })).toBeUndefined();
    expect(cachedRecord({ kind: "company", id: 9001 })).toBeUndefined();

    login.current = "credentials-a";
    expect(cachedProfile({ kind: "company", id: 9001 })).toBeUndefined();
  });

  it("neither serves nor keeps records while the login can't be read", () => {
    login.current = "credentials-a";
    const row = model({ kind: "post", id: 9002 });
    rememberRecords([row], "rich");
    login.current = undefined;
    expect(heldRecord(model({ kind: "post", id: 9002, markdown: "# Row" })).markdown).toBe("# Row");
    rememberRecords([model({ kind: "company", id: 9003, ref: ref("company", 9003) })], "rich");
    login.current = "credentials-a";
    expect(cachedProfile({ kind: "company", id: 9003 })).toBeUndefined();
  });
});
