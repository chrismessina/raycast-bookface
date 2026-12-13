import { describe, expect, it } from "vitest";
import { bookfaceRecordId, cleanCell, guardCsvFormulas, markdownLinks, parseCsv, parseCsvRecords } from "../src/lib/csv";

describe("parseCsv", () => {
  it("reads quoted fields with doubled quotes, commas and newlines", () => {
    expect(parseCsv('a,b\n"x, ""y""","line1\nline2"\n')).toEqual([
      ["a", "b"],
      ['x, "y"', "line1\nline2"],
    ]);
  });

  it("treats CRLF as one line break and keeps a last row without a newline", () => {
    expect(parseCsv("a,b\r\n1,2\r\n3,4")).toEqual([
      ["a", "b"],
      ["1", "2"],
      ["3", "4"],
    ]);
  });
});

describe("parseCsvRecords", () => {
  it("keys rows by header, fills missing cells and skips blank rows", () => {
    expect(parseCsvRecords("id,name,status\n1,Acme\n,,\n2,Beta,Unspecified\n")).toEqual([
      { id: "1", name: "Acme", status: "" },
      { id: "2", name: "Beta", status: "" },
    ]);
  });

  it("returns nothing for empty text", () => {
    expect(parseCsvRecords("")).toEqual([]);
  });
});

describe("cleanCell", () => {
  it("drops the formula-injection guard only before a URL, link or JSON cell", () => {
    expect(cleanCell("'https://example.com/a.png")).toBe("https://example.com/a.png");
    expect(cleanCell("'[Acme](https://example.com)")).toBe("[Acme](https://example.com)");
    expect(cleanCell(`'[{"link":"x"}]`)).toBe(`[{"link":"x"}]`);
    expect(cleanCell("'quoted")).toBe("'quoted");
  });

  it("reads yc's Unspecified placeholder as empty", () => {
    expect(cleanCell(" Unspecified ")).toBe("");
  });
});

describe("markdownLinks", () => {
  it("finds every link in a multi-value cell and unescapes bracketed names", () => {
    const cell = `"[Ada Example](https://bookface.ycombinator.com/user/101)", "[Bo \\[ops\\]](https://bookface.ycombinator.com/user/102)"`;
    expect(markdownLinks(cell)).toEqual([
      { text: "Ada Example", url: "https://bookface.ycombinator.com/user/101" },
      { text: "Bo [ops]", url: "https://bookface.ycombinator.com/user/102" },
    ]);
  });

  it("ignores non-http targets", () => {
    expect(markdownLinks("[x](javascript:alert(1))")).toEqual([]);
  });
});

describe("bookfaceRecordId", () => {
  it("reads the id from a Bookface person or company URL of the right kind", () => {
    expect(bookfaceRecordId("https://bookface.ycombinator.com/user/9191", "user")).toBe(9191);
    expect(bookfaceRecordId("https://bookface.ycombinator.com/company/697/", "company")).toBe(697);
  });

  it("rejects other kinds, hosts, protocols and paths", () => {
    expect(bookfaceRecordId("https://bookface.ycombinator.com/company/697", "user")).toBeUndefined();
    expect(bookfaceRecordId("https://evil.example.com/user/1", "user")).toBeUndefined();
    expect(bookfaceRecordId("http://bookface.ycombinator.com/user/1", "user")).toBeUndefined();
    expect(bookfaceRecordId("https://bookface.ycombinator.com/user/1/edit", "user")).toBeUndefined();
    expect(bookfaceRecordId("not a url", "user")).toBeUndefined();
  });
});

describe("guardCsvFormulas", () => {
  it("prefixes a quote to every cell a spreadsheet would run as a formula", () => {
    expect(guardCsvFormulas("name,note\n=1+1,+2\n-3,@SUM(A1)\n")).toBe("name,note\n'=1+1,'+2\n'-3,'@SUM(A1)\n");
  });

  it("guards tab- and carriage-return-led cells, quoting them as CSV requires", () => {
    expect(guardCsvFormulas('a\n"\t=x"\n')).toBe("a\n'\t=x\n");
    expect(guardCsvFormulas('a\n"\r=x"\n')).toBe('a\n"\'\r=x"\n');
  });

  it("keeps quoting, embedded quotes, commas and newlines intact", () => {
    const text = 'a,b\n"=HYPERLINK(""http://x"",""y"")","one, two\nthree"\n';
    expect(parseCsv(guardCsvFormulas(text))).toEqual([
      ["a", "b"],
      ['\'=HYPERLINK("http://x","y")', "one, two\nthree"],
    ]);
  });

  it("leaves ordinary cells and yc's own quote-guarded cells alone", () => {
    const text = "id,url\n1,'https://example.com/a.png\n";
    expect(guardCsvFormulas(text)).toBe(text);
  });
});
