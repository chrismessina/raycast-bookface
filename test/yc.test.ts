import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Each yc call: what it prints to stdout (redirected into the temp file), what
// it prints to stderr, and whether it exits non-zero.
type Run = { stdout?: string; stderr?: string; exitCode?: number | string };
const runs: Run[] = [];
const tempFiles = new Map<string, string>();

vi.mock("node:child_process", () => ({
  execFile: vi.fn((_file: string, args: string[], _opts: unknown, cb: (err: unknown, out?: unknown) => void) => {
    const run = runs.shift() ?? { stdout: "{}" };
    tempFiles.set(args[args.length - 1], run.stdout ?? "");
    if (run.exitCode !== undefined) {
      cb(Object.assign(new Error("yc failed"), { code: run.exitCode, stderr: run.stderr ?? "", stdout: "" }));
    } else {
      cb(null, { stdout: "", stderr: run.stderr ?? "" });
    }
  }),
}));
vi.mock("node:fs", () => ({
  existsSync: () => true,
  statSync: () => ({ mtimeMs: 1, size: 1 }),
  realpathSync: (p: string) => p,
}));
vi.mock("node:fs/promises", () => ({
  readFile: async (path: string) => tempFiles.get(path) ?? "",
  unlink: async () => {},
}));

const { execFile } = await import("node:child_process");
const { debugLog, prefs } = await import("./setup");
const yc = await import("../src/lib/yc");
const typedSearch = await import("../src/lib/typed-search");

beforeEach(() => {
  prefs.ycPath = "/fake/yc";
  runs.length = 0;
  vi.mocked(execFile).mockClear();
});
afterEach(() => vi.useRealTimers());

describe("parseYcJson", () => {
  it("recovers a payload after a leading notice line", () => {
    expect(yc.parseYcJson("Token expired, refreshing…\n[notice]\n{\"items\":[]}")).toEqual({ items: [] });
  });

  it("refuses a truncated document instead of returning an inner fragment", () => {
    expect(() => yc.parseYcJson('{"items":[{"a":1},{"b":')).toThrow(/Failed to parse/);
  });

  it("classifies plain-text auth and version-gate messages", () => {
    expect(() => yc.parseYcJson("You are not logged in. Run yc login.")).toThrow(yc.NotAuthedError);
    try {
      yc.parseYcJson("This version of the YC CLI is no longer supported.\nCurrent version: 0.0.8\nMinimum required version: 0.0.14");
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(yc.UpdateRequiredError);
      expect((error as InstanceType<typeof yc.UpdateRequiredError>).gate).toEqual({ current: "0.0.8", minimum: "0.0.14" });
    }
  });

  it("never reads a data payload that mentions login as an auth error", () => {
    expect(yc.parseYcJson('{"body":"run yc login, 401"}')).toEqual({ body: "run yc login, 401" });
  });
});

describe("stripAnsi and truncate", () => {
  it("removes color, erase-line and OSC sequences but keeps tabs and newlines", () => {
    expect(yc.stripAnsi("\x1b[31mred\x1b[0m\x1b[K\t\n\x1b]0;title\x07ok")).toBe("red\t\nok");
  });

  it("truncates with an ellipsis inside the limit", () => {
    expect(yc.truncate("abcdef", 4)).toBe("abc…");
    expect(yc.truncate("abc", 4)).toBe("abc");
  });
});

describe("summarizePayload", () => {
  it("masks emails only under strict redaction", () => {
    const data = { body: "write alice@example.com" };
    expect(yc.summarizePayload(data, false)).toContain("alice@example.com");
    expect(yc.summarizePayload(data, true)).toContain("a***@example.com");
  });

  it("caps long payloads and says how long they were", () => {
    const out = yc.summarizePayload({ s: "x".repeat(5000) }, false);
    expect(out).toMatch(/… \(5,008 chars\)$/);
    expect(out.length).toBeLessThan(4100);
  });
});

describe("runYc", () => {
  it("classifies yc 0.0.32's structured errors", async () => {
    runs.push(
      { exitCode: 1, stderr: '{"error":"insufficient_scope","message":"Missing scope","status":403}' },
      { exitCode: 1, stderr: '{"message":"Unauthorized","status":401}' },
      { exitCode: 1, stderr: '{"message":"Unknown or unavailable action","status":422}' },
    );
    expect(await yc.runYc(["a"])).toMatchObject({ ok: false, kind: "not-authed" });
    expect(await yc.runYc(["b"])).toMatchObject({ ok: false, kind: "not-authed" });
    expect(await yc.runYc(["c"])).toMatchObject({ ok: false, kind: "error", message: "Unknown or unavailable action" });
  });

  it("reports a missing binary when the shell can't run it", async () => {
    runs.push({ exitCode: 127, stderr: "/fake/yc: /fake/yc: No such file or directory" });
    expect(await yc.runYc(["me"])).toMatchObject({ ok: false, kind: "missing-cli" });
  });

  it("surfaces a long rate-limit wait at once", async () => {
    runs.push({ exitCode: 1, stderr: '{"message":"Rate limit exceeded","status":429,"retry_after":30}' });
    expect(await yc.runYc(["search"])).toMatchObject({ ok: false, rateLimited: true, retryAfter: 30 });
    expect(execFile).toHaveBeenCalledTimes(1);
  });

  it("waits out a short rate limit once, unless the caller handles retries", async () => {
    vi.useFakeTimers();
    const limited = { exitCode: 1, stderr: '{"message":"Rate limit exceeded","status":429,"retry_after":2}' };

    runs.push(limited, { stdout: '{"items":[]}' });
    const retried = yc.runYc(["search", "one"]);
    await vi.advanceTimersByTimeAsync(2000);
    expect(await retried).toEqual({ ok: true, data: { items: [] } });
    expect(execFile).toHaveBeenCalledTimes(2);

    vi.mocked(execFile).mockClear();
    runs.push(limited);
    expect(await yc.runYc(["search", "two"], { retry: false })).toMatchObject({ ok: false, retryAfter: 2 });
    expect(execFile).toHaveBeenCalledTimes(1);
  });

  it("runs identical concurrent calls as one process", async () => {
    runs.push({ stdout: '{"id":1}' });
    const [a, b] = await Promise.all([yc.runYc(["me", "--json"]), yc.runYc(["me", "--json"])]);
    expect(a).toEqual(b);
    expect(execFile).toHaveBeenCalledTimes(1);
  });

  it("leaves an export page's rate limit to the export, with no quiet retry", async () => {
    const spec = typedSearch.csvSpecFor("yc_company");
    if (!spec) throw new Error("no CSV spec");
    runs.push({ exitCode: 1, stderr: '{"message":"Rate limit exceeded","status":429,"retry_after":2}' });
    expect(await typedSearch.runTypedCsvPage(spec, "fintech", 0)).toMatchObject({ ok: false, retryAfter: 2 });
    expect(execFile).toHaveBeenCalledTimes(1);
  });

  it("logs the payload only with Debug Logging on", async () => {
    const results = () => debugLog.filter((l) => l.message === "runYc result");
    debugLog.length = 0;
    prefs.verboseLogging = false;
    runs.push({ stdout: '{"id":1}' });
    await yc.runYc(["me", "quiet"]);
    expect(results()).toEqual([]);

    prefs.verboseLogging = true;
    runs.push({ stdout: '{"id":1}' });
    await yc.runYc(["me", "verbose"]);
    prefs.verboseLogging = false;
    expect(results()).toEqual([{ message: "runYc result", data: { args: ["me", "verbose"], bytes: 8, payload: '{"id":1}' } }]);
  });

});
