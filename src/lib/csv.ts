// Parsing for the CSV that `yc tools run search.<type>` returns in
// `csv_results`. Shapes measured on yc 0.0.32:
// - RFC 4180: fields quoted with ", quotes doubled, newlines allowed in quotes.
// - Cells that start with "http", "[" or "{" may carry a leading "'" (a
//   spreadsheet formula-injection guard), e.g. 'https://…/avatar.jpg.
// - Link cells are markdown: [Product Hunt](https://bookface…/company/697).
//   Multi-value link cells hold several, each wrapped in quotes and joined by
//   ", ":  "[Ryan Hoover](…/user/9191)", "[Cristina Bunea](…/user/332398)".
// - Experience cells hold a JSON array: '[{"link":"[Product Hunt](…)"}, …].

export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else {
      field += ch;
    }
  }
  if (field !== "" || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

// Rows as objects keyed by the header line. Missing trailing cells are "".
export function parseCsvRecords(text: string): Record<string, string>[] {
  const [header, ...rows] = parseCsv(text);
  if (!header) return [];
  return rows
    .filter((r) => r.some((c) => c !== ""))
    .map((r) => Object.fromEntries(header.map((h, i) => [h, cleanCell(r[i] ?? "")])));
}

// Drop the formula-injection "'" guard and treat yc's placeholders as empty.
export function cleanCell(s: string): string {
  const t = s.trim();
  const unguarded = /^'[[{h]/.test(t) ? t.slice(1) : t;
  return unguarded === "Unspecified" ? "" : unguarded;
}

export type MarkdownLink = { text: string; url: string };

const MD_LINK = /\[((?:\\.|[^\]\\])*)\]\((https?:\/\/[^)\s]+)\)/g;

// Every [text](url) in a cell, with "\[" / "\]" escapes in the text undone.
export function markdownLinks(s: string): MarkdownLink[] {
  return [...s.matchAll(MD_LINK)].map((m) => ({ text: m[1].replace(/\\(.)/g, "$1"), url: m[2] }));
}

// The numeric id at the end of a Bookface URL: …/user/9191 → 9191.
export function idFromUrl(url: string): number | undefined {
  const m = url.match(/\/(\d+)(?:[/?#]|$)/);
  return m ? Number(m[1]) : undefined;
}
