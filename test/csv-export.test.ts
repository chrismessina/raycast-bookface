import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CsvPage } from "../src/lib/typed-search";
import type { CliState, YcResult } from "../src/lib/yc";

const pages: YcResult<CsvPage>[] = [];
let state: CliState | undefined = { credentials: "c1", binary: "b1" };
let userId = 7;

vi.mock("../src/lib/typed-search", () => ({
  CSV_PAGE_SIZE: 200,
  runTypedCsvPage: vi.fn(async () => pages.shift() ?? { ok: true, data: { csv: "id\n", count: 0, total: 0 } }),
}));
vi.mock("../src/lib/yc", () => ({
  cliState: () => state,
  sameCliState: (a?: CliState, b?: CliState) => !!a && !!b && a.credentials === b.credentials && a.binary === b.binary,
  runYc: async () => ({ ok: true, data: { id: userId } }),
  sleep: vi.fn(async () => {}),
}));

const { runTypedCsvPage } = await import("../src/lib/typed-search");
const { sleep } = await import("../src/lib/yc");
const { CsvExportError, csvFileName, exportTypedSearchCsv, runStamp } = await import("../src/lib/csv-export");

const spec = { format: "csv" as const, tool: "search.companies", fileSlug: "yc-companies", toModel: () => ({}) as never };

// One page of `count` rows numbered from `start`, out of `total`.
function page(start: number, count: number, total: number): YcResult<CsvPage> {
  const rows = Array.from({ length: count }, (_, i) => `${start + i}`).join("\n");
  return { ok: true, data: { csv: `id\n${rows}`, count, total } };
}

function handlers(onChunk = vi.fn(async () => {})) {
  return { onProgress: vi.fn(), onRateLimited: vi.fn(), onChunk };
}

beforeEach(() => {
  pages.length = 0;
  state = { credentials: "c1", binary: "b1" };
  userId = 7;
  vi.mocked(runTypedCsvPage).mockClear();
  vi.mocked(sleep).mockClear();
});

describe("exportTypedSearchCsv", () => {
  it("neutralizes formula cells in every chunk it hands out", async () => {
    pages.push({ ok: true, data: { csv: "id,note\n1,=cmd|' /C calc'!A0", count: 1, total: 1 } });
    const onChunk = vi.fn(async () => {});
    await exportTypedSearchCsv("q", spec, handlers(onChunk));
    expect(onChunk).toHaveBeenCalledWith(expect.objectContaining({ csv: "id,note\n1,'=cmd|' /C calc'!A0\n" }));
  });

  it("splits 1,343 rows into a 1,000-row file and a 343-row file, each with a header", async () => {
    for (let p = 0; p < 6; p++) pages.push(page(p * 200, 200, 1343));
    pages.splice(6, 0); // the 7th page is short
    pages[6] = page(1200, 143, 1343);
    const h = handlers();
    const result = await exportTypedSearchCsv("fintech", spec, h);

    expect(result).toEqual({ rows: 1343, total: 1343, chunks: 2 });
    const chunks = h.onChunk.mock.calls.map(([c]) => c as { csv: string; rows: number; index: number });
    expect(chunks.map((c) => [c.index, c.rows])).toEqual([
      [1, 1000],
      [2, 343],
    ]);
    for (const c of chunks) expect(c.csv.split("\n")[0]).toBe("id");
    expect(chunks[1].csv.split("\n")[1]).toBe("1000");
    expect(runTypedCsvPage).toHaveBeenCalledTimes(7);
  });

  it("stops after the first chunk when the handler returns false", async () => {
    for (let p = 0; p < 10; p++) pages.push(page(p * 200, 200, 5000));
    const h = handlers(vi.fn(async () => false as const));
    const result = await exportTypedSearchCsv("q", spec, h);
    expect(result.chunks).toBe(1);
    expect(runTypedCsvPage).toHaveBeenCalledTimes(5);
  });

  it("reports no rows without calling onChunk", async () => {
    pages.push({ ok: true, data: { csv: "id\n", count: 0, total: 0 } });
    const h = handlers();
    expect(await exportTypedSearchCsv("q", spec, h)).toEqual({ rows: 0, total: 0, chunks: 0 });
    expect(h.onChunk).not.toHaveBeenCalled();
  });

  it("waits out a 429 (capped at 120s) and gives up after three retries", async () => {
    const limited: YcResult<CsvPage> = { ok: false, kind: "error", message: "Rate limited", rateLimited: true, retryAfter: 300 };
    pages.push(limited, limited, limited, limited);
    const h = handlers();
    const error = await exportTypedSearchCsv("q", spec, h).catch((e) => e);
    expect(error).toBeInstanceOf(CsvExportError);
    expect(error.message).toBe("Rate limited");
    expect(h.onRateLimited).toHaveBeenCalledWith(120);
    expect(sleep).toHaveBeenCalledTimes(3);
  });

  it("continues after a token refresh by the same user, and stops for a different one", async () => {
    pages.push(page(0, 200, 400), page(200, 200, 400));
    vi.mocked(runTypedCsvPage).mockImplementationOnce(async () => {
      state = { credentials: "c2", binary: "b1" }; // refreshed mid-page
      return pages.shift()!;
    });
    expect((await exportTypedSearchCsv("q", spec, handlers())).rows).toBe(400);

    pages.push(page(0, 200, 400), page(200, 200, 400));
    vi.mocked(runTypedCsvPage).mockImplementationOnce(async () => {
      state = { credentials: "c3", binary: "b1" };
      userId = 8;
      return pages.shift()!;
    });
    await expect(exportTypedSearchCsv("q", spec, handlers())).rejects.toThrow(/login or CLI changed/);
  });

  it("stops when the yc binary changes", async () => {
    pages.push(page(0, 200, 400));
    vi.mocked(runTypedCsvPage).mockImplementationOnce(async () => {
      state = { credentials: "c1", binary: "b2" };
      return pages.shift()!;
    });
    await expect(exportTypedSearchCsv("q", spec, handlers())).rejects.toThrow(/login or CLI changed/);
  });
});

describe("export file names", () => {
  it("slugs the query, stamps the run and numbers parts", () => {
    expect(csvFileName("Fin Tech / AI!", "yc-companies", "2026-12-08-143205")).toBe(
      "yc-fin-tech-ai-yc-companies-2026-12-08-143205.csv",
    );
    expect(csvFileName("***", "posts", "s", 2)).toBe("yc-search-posts-s-part-2.csv");
  });

  it("stamps local time to the second", () => {
    expect(runStamp(new Date(2026, 11, 8, 14, 32, 5))).toBe("2026-12-08-143205");
  });
});
