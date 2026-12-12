import { type ReactElement } from "react";
import { Action, ActionPanel, Color, Detail, Icon, Image, List } from "@raycast/api";
import { createDeeplink, usePromise } from "@raycast/utils";
import { PartnerScreen } from "../views/partner";
import { UpdateYcCli } from "../views/updater";
import { ErrorDetail, MissingCliDetail, NotAuthedDetail } from "./empty-states";
import type { Position, SearchItem, SearchResponse } from "./types";
import { SEARCH_TYPE_ICONS } from "./types";
import { runYc, truncate } from "./yc";

// ── Shared formatting ────────────────────────────────────────────────────────

export function avatarIcon(url: string | null | undefined, fallback: Image.ImageLike): Image.ImageLike {
  return url ? { source: url, mask: Image.Mask.Circle } : fallback;
}

// Bookface uses "/company/thumb/missing.png" (relative) for "no logo".
export function logoIcon(url: string | null | undefined, fallback: Image.ImageLike): Image.ImageLike {
  if (!url || !/^https?:/.test(url) || url.includes("missing.png")) return fallback;
  return { source: url };
}

// Plain text inside markdown: every character markdown could read as syntax
// is backslash-escaped, the backslash itself first.
export function escapeMarkdown(text: string): string {
  return text.replace(/[\\`*_{}[\]()<>#+!|~-]/g, "\\$&");
}

export function markdownLink(title: string, url: string): string {
  // Backslashes first, or an existing "\" would cancel the escape added to a bracket.
  const safeTitle = title.replace(/\\/g, "\\\\").replace(/\]/g, "\\]").replace(/\[/g, "\\[");
  return `[${safeTitle}](${url})`;
}

export function relativeDate(iso: string): string {
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return "";
  const minutes = Math.round((Date.now() - then) / 60_000);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.round(hours / 24);
  if (days < 30) return `${days}d ago`;
  const months = Math.round(days / 30);
  if (months < 12) return `${months}mo ago`;
  return `${Math.round(months / 12)}y ago`;
}

// yc fills empty fields with "Unspecified" (e.g. industries: ["Unspecified"]).
export function specified(values: (string | null | undefined)[] | null | undefined): string[] {
  return (values ?? []).filter((v): v is string => !!v && v.trim() !== "" && v !== "Unspecified");
}

export const companyUrl = (id: number) => `https://bookface.ycombinator.com/company/${id}`;
export const userUrl = (id: number) => `https://bookface.ycombinator.com/user/${id}`;

// Status tags for companies, colored by meaning. Values measured from
// search.companies' `status` filter on yc 0.0.32.
const STATUS_COLORS: Record<string, Color> = {
  active: Color.Green,
  inactive: Color.SecondaryText,
  acquired: Color.Blue,
  public: Color.Purple,
};
// `yc me` sends "acquired", the company search "Acquired" or "Not YC": only the
// first letter is raised, so "Not YC" keeps its capitals.
export function statusTag(status: string): { text: string; color?: Color } {
  return { text: status.charAt(0).toUpperCase() + status.slice(1), color: STATUS_COLORS[status.toLowerCase()] };
}
export function statusMeta(status: string | undefined): Meta[] {
  return status ? [{ type: "tags", title: "Status", tags: [statusTag(status)] }] : [];
}

// Links that open a record inside this extension rather than on Bookface. A
// metadata link can only open a URL, so it goes through a deeplink back into
// Search YC, which renders the record named in its launch context.
export type SearchLaunchContext = { recordRef?: RecordRef; partner?: string };
export function recordDeeplink(ref: RecordRef): string {
  return createDeeplink({ command: "search", context: { recordRef: ref } satisfies SearchLaunchContext });
}
export function partnerDeeplink(name: string): string {
  return createDeeplink({ command: "search", context: { partner: name } satisfies SearchLaunchContext });
}

const MAX_NAME_LENGTH = 200;
const cleanName = (value: unknown) =>
  typeof value === "string" && value.trim() && value.length <= MAX_NAME_LENGTH ? value.trim() : undefined;

// A deeplink can come from anywhere, not only our own metadata links, so its
// context is checked before use: a known kind, a positive integer id, a short
// name. The URL is rebuilt from the id, never taken from the link.
export function parseLaunchContext(value: unknown): SearchLaunchContext | undefined {
  if (!value || typeof value !== "object") return undefined;
  const { recordRef, partner } = value as Record<string, unknown>;
  if (recordRef && typeof recordRef === "object") {
    const { kind, id, name } = recordRef as Record<string, unknown>;
    const cleaned = cleanName(name);
    if ((kind === "user" || kind === "company") && Number.isSafeInteger(id) && (id as number) > 0 && cleaned) {
      const url = kind === "user" ? userUrl(id as number) : companyUrl(id as number);
      return { recordRef: { kind, id: id as number, name: cleaned, url } };
    }
    return undefined;
  }
  const partnerName = cleanName(partner);
  return partnerName ? { partner: partnerName } : undefined;
}

// A markdown link to a record on Bookface. Raycast's markdown doesn't open
// raycast:// deeplinks (tested 2026-12-09: clicking one in a pushed Detail did
// nothing), so names in prose link to Bookface; the "View …" actions and the
// metadata rows are the in-extension routes.
export function recordMarkdownLink(ref: RecordRef): string {
  return markdownLink(ref.name, ref.url);
}

// yc names a company's or founder's YC partner by first name ("Gustaf"),
// sometimes several joined by ", ". One link row per partner.
export function partnerMeta(partners: string[]): Meta[] {
  return partners.map((name) => ({ type: "link", title: "Partner", text: name, url: partnerDeeplink(name) }));
}

// ── The record model ─────────────────────────────────────────────────────────

// A pointer to another record, followed with a "View <name>" action.
export type RecordRef = { kind: "user" | "company"; id: number; name: string; url: string };

export type Meta =
  | { type: "label"; title: string; text: string }
  | { type: "link"; title: string; text: string; url: string }
  | { type: "tags"; title: string; tags: { text: string; color?: Color }[] };

// Everything a view needs to show one record. The markdown carries the title
// and prose; `metadata` carries the facts. Nothing appears in both.
export type RecordModel = {
  key: string;
  title: string;
  url: string;
  icon: Image.ImageLike;
  viewTitle: string; // "View Company", "View Profile", …
  markdown: string;
  metadata: Meta[];
  related: RecordRef[];
  // YC partners by first name; "View Gustaf" resolves them via the staff search.
  partners?: string[];
  copies: { title: string; content: string }[];
  // List-row extras.
  subtitle?: string;
  accessories: List.Item.Accessory[];
  // The person or company this record is, for the session cache and links.
  ref?: RecordRef;
  // Set when this model is too thin to show on its own (a YC staff row has a
  // name and title): opening it fetches the full profile by `ref`, falling
  // back to this model if the profile search misses.
  enrich?: boolean;
};

function label(title: string, text: string | null | undefined): Meta[] {
  return text && text.trim() ? [{ type: "label", title, text }] : [];
}

function batchTag(batch: string | undefined): List.Item.Accessory[] {
  return batch ? [{ tag: { value: batch, color: Color.Orange } }] : [];
}

function fullName(first?: string | null, last?: string | null): string {
  return `${first ?? ""} ${last ?? ""}`.trim();
}

function currentPosition(positions: Position[]): Position | undefined {
  return positions.find((p) => !p.end_date) ?? positions[0];
}

// ── Rich `yc search` items → model ───────────────────────────────────────────

export function modelFromItem(item: SearchItem): RecordModel {
  switch (item.type) {
    case "user": {
      const a = item.displayed_attributes;
      const name = fullName(a.first_name, a.last_name);
      const positions = a.all_positions ?? [];
      const current = currentPosition(positions);
      const batch = positions.find((p) => p.company_yc && p.company_batches?.length)?.company_batches?.[0];
      const yc = positions.filter((p) => p.company_yc);
      const other = positions.filter((p) => !p.company_yc).slice(0, 6);
      const lines = [`# ${name}`];
      // The batch lives in the metadata, so role lines carry only company and role.
      // Companies with an id link to their record inside the extension.
      const roleLine = (p: Position) => {
        const role = p.title || p.role;
        const company =
          p.company_id && p.company_name
            ? recordMarkdownLink({
                kind: "company",
                id: p.company_id,
                name: p.company_name,
                url: companyUrl(p.company_id),
              })
            : (p.company_name ?? "Unknown");
        return `- **${company}**${role ? ` — ${role}` : ""}`;
      };
      if (yc.length) lines.push("", "## YC Companies", ...yc.map(roleLine));
      if (other.length) lines.push("", "## Other Roles", ...other.map(roleLine));
      const seen = new Set<number>();
      const related: RecordRef[] = [];
      for (const p of [...yc, ...positions.filter((p) => !p.company_yc)]) {
        if (!p.company_id || !p.company_name || seen.has(p.company_id)) continue;
        seen.add(p.company_id);
        related.push({ kind: "company", id: p.company_id, name: p.company_name, url: companyUrl(p.company_id) });
      }
      return {
        key: `user-${a.id}`,
        title: name,
        url: item.path,
        icon: avatarIcon(a.avatar_thumb, SEARCH_TYPE_ICONS.user),
        viewTitle: "View Profile",
        markdown: lines.join("\n"),
        metadata: [
          ...(batch ? [{ type: "tags", title: "Batch", tags: [{ text: batch, color: Color.Orange }] } as Meta] : []),
          ...label("Location", a.current_location),
          ...label("Industries", specified(a.current_industry).join(", ")),
        ],
        related,
        copies: [{ title: "Copy Name", content: name }],
        subtitle: current
          ? [current.title, current.company_name].filter(Boolean).join(" · ")
          : (a.current_location ?? ""),
        accessories: batchTag(batch),
        ref: { kind: "user", id: a.id, name, url: item.path },
      };
    }
    case "yc_company":
    case "non_yc_company": {
      const a = item.displayed_attributes;
      const industries = specified(a.industries);
      const batches = specified(a.batches);
      const founders = a.active_founders ?? [];
      const lines = [`# ${a.name}`];
      if (a.one_liner) lines.push("", `*${a.one_liner}*`);
      if (a.long_description) lines.push("", a.long_description);
      if (founders.length) {
        lines.push("", "## Founders");
        for (const f of founders) {
          const role = f.title || f.role;
          const fname = fullName(f.first_name, f.last_name);
          const who = f.user_id
            ? recordMarkdownLink({ kind: "user", id: f.user_id, name: fname, url: f.search_path || userUrl(f.user_id) })
            : fname;
          lines.push(`- **${who}**${role ? ` — ${role}` : ""}`);
        }
      }
      return {
        key: `${item.type}-${a.id}`,
        title: a.name,
        url: item.path,
        icon: logoIcon(a.small_logo_thumb_url, SEARCH_TYPE_ICONS.yc_company),
        viewTitle: "View Company",
        markdown: lines.join("\n"),
        metadata: [
          ...(batches.length
            ? [{ type: "tags", title: "Batch", tags: batches.map((b) => ({ text: b, color: Color.Orange })) } as Meta]
            : []),
          ...label("Location", a.all_locations),
          ...label("Industries", industries.join(", ")),
          ...label("Former Names", specified(a.former_names).join(", ")),
        ],
        related: founders
          .filter((f) => f.user_id)
          .map((f) => ({
            kind: "user" as const,
            id: f.user_id as number,
            name: fullName(f.first_name, f.last_name),
            url: f.search_path || userUrl(f.user_id as number),
          })),
        copies: [
          { title: "Copy Company Name", content: a.name },
          ...(a.one_liner ? [{ title: "Copy One-Liner", content: a.one_liner }] : []),
        ],
        subtitle: a.one_liner || industries[0] || "",
        accessories: batchTag(batches[0]),
        ref: { kind: "company", id: a.id, name: a.name, url: item.path },
      };
    }
    case "school": {
      const a = item.displayed_attributes;
      const alumni = a.alumni ?? [];
      return {
        key: `school-${a.id}`,
        title: a.name,
        url: item.path,
        icon: SEARCH_TYPE_ICONS.school,
        viewTitle: "View School",
        markdown: `# ${a.name}`,
        metadata: label("Alumni on Bookface", alumni.length ? alumni.length.toLocaleString() : ""),
        related: alumni
          .filter((p) => p.user_id)
          .slice(0, 20)
          .map((p) => ({
            kind: "user" as const,
            id: p.user_id as number,
            name: fullName(p.first_name, p.last_name),
            url: p.search_path || userUrl(p.user_id as number),
          })),
        copies: [{ title: "Copy School Name", content: a.name }],
        accessories: alumni.length ? [{ text: `${alumni.length.toLocaleString()} alumni` }] : [],
      };
    }
    case "post": {
      const a = item.displayed_attributes;
      const author = a.searchable_user;
      const lines = [`# ${a.title}`];
      if (a.body) lines.push("", a.body);
      if (a.top_comment?.body) {
        lines.push("", "---", "", `**Top comment** — ${a.top_comment.user?.name ?? "Unknown"}`, "", a.top_comment.body);
      }
      const related: RecordRef[] = [];
      if (author?.id) related.push({ kind: "user", id: author.id, name: author.name, url: author.search_path });
      if (author?.company) {
        const c = author.company;
        related.push({ kind: "company", id: c.id, name: c.name, url: c.search_path || companyUrl(c.id) });
      }
      const commenter = a.top_comment?.user;
      if (commenter?.id && commenter.id !== author?.id) {
        related.push({ kind: "user", id: commenter.id, name: commenter.name, url: commenter.search_path });
      }
      const accessories: List.Item.Accessory[] = [{ text: `${a.views_count.toLocaleString()} views` }];
      if (a.created_at) accessories.push({ text: relativeDate(a.created_at) });
      return {
        key: `post-${a.id}`,
        title: a.title,
        url: item.path,
        icon: avatarIcon(author?.avatar_thumb, SEARCH_TYPE_ICONS.post),
        viewTitle: "View Post",
        markdown: lines.join("\n"),
        metadata: [
          ...(author?.name && author.id
            ? [
                {
                  type: "link",
                  title: "Author",
                  text: author.name,
                  url: recordDeeplink({ kind: "user", id: author.id, name: author.name, url: author.search_path }),
                } as Meta,
              ]
            : []),
          ...label("Posted", a.created_at ? relativeDate(a.created_at) : ""),
          ...label("Views", a.views_count.toLocaleString()),
          ...label("Comments", a.comment_count.toLocaleString()),
        ],
        related,
        copies: [
          { title: "Copy Post Title", content: a.title },
          ...(a.body ? [{ title: "Copy Post Body", content: a.body }] : []),
        ],
        subtitle: author?.name ?? "",
        accessories,
      };
    }
    case "deal": {
      const a = item.displayed_attributes;
      const lines = [`# ${a.title}`];
      if (a.details) lines.push("", a.details);
      return {
        key: `deal-${a.id}`,
        title: a.title,
        url: item.path,
        icon: SEARCH_TYPE_ICONS.deal,
        viewTitle: "View Deal",
        markdown: lines.join("\n"),
        metadata: [
          ...label("Company", a.company_name),
          ...label("Collection", specified(a.collection).join(" · ")),
          ...(a.high_value
            ? [{ type: "tags", title: "Value", tags: [{ text: "High Value", color: Color.Green }] } as Meta]
            : []),
        ],
        related: [],
        copies: [
          ...(a.details ? [{ title: "Copy Deal Details", content: a.details }] : []),
          { title: "Copy Company Name", content: a.company_name },
        ],
        subtitle: a.company_name,
        accessories: [
          ...(a.high_value ? [{ tag: { value: "High Value", color: Color.Green } }] : []),
          ...(a.collection?.[0] ? [{ text: a.collection[0] }] : []),
        ],
      };
    }
    case "employer": {
      const a = item.displayed_attributes;
      // logo_url points at an authenticated Bookface route, which renders as a
      // broken image, so employers keep the type icon.
      return {
        key: `employer-${a.id}`,
        title: a.name,
        url: item.path,
        icon: SEARCH_TYPE_ICONS.employer,
        viewTitle: "View Employer",
        markdown: `# ${a.name}`,
        metadata: [],
        related: [],
        copies: [{ title: "Copy Employer Name", content: a.name }],
        accessories: [],
      };
    }
    case "startup_library":
    case "knowledge_base": {
      const a = item.displayed_attributes;
      const category = a.categories?.[0] ?? a.parents?.[0]?.title;
      const lines = [`# ${a.title}`];
      if (a.description) lines.push("", `*${a.description}*`);
      if (a.body) lines.push("", a.body);
      return {
        key: `${item.type}-${a.id}`,
        title: a.title,
        url: item.path,
        icon: SEARCH_TYPE_ICONS[item.type],
        viewTitle: "View Article",
        markdown: lines.join("\n"),
        metadata: label("Category", category),
        related: [],
        copies: [
          { title: "Copy Article Title", content: a.title },
          ...(a.description ? [{ title: "Copy Description", content: a.description }] : []),
        ],
        subtitle: a.description ? truncate(a.description, 120) : "",
        accessories: category ? [{ text: category }] : [],
      };
    }
  }
}

// ── Rendering ────────────────────────────────────────────────────────────────

export function ListMetadata({ metadata, url }: { metadata: Meta[]; url: string }) {
  return (
    <List.Item.Detail.Metadata>
      {metadata.map((m) =>
        m.type === "label" ? (
          <List.Item.Detail.Metadata.Label key={m.title} title={m.title} text={m.text} />
        ) : m.type === "link" ? (
          <List.Item.Detail.Metadata.Link key={m.title} title={m.title} text={m.text} target={m.url} />
        ) : (
          <List.Item.Detail.Metadata.TagList key={m.title} title={m.title}>
            {m.tags.map((t) => (
              <List.Item.Detail.Metadata.TagList.Item key={t.text} text={t.text} color={t.color} />
            ))}
          </List.Item.Detail.Metadata.TagList>
        ),
      )}
      {metadata.length > 0 ? <List.Item.Detail.Metadata.Separator /> : null}
      <List.Item.Detail.Metadata.Link title="Bookface" text="Open on Bookface" target={url} />
    </List.Item.Detail.Metadata>
  );
}

function DetailMetadata({ metadata, url }: { metadata: Meta[]; url: string }) {
  return (
    <Detail.Metadata>
      {metadata.map((m) =>
        m.type === "label" ? (
          <Detail.Metadata.Label key={m.title} title={m.title} text={m.text} />
        ) : m.type === "link" ? (
          <Detail.Metadata.Link key={m.title} title={m.title} text={m.text} target={m.url} />
        ) : (
          <Detail.Metadata.TagList key={m.title} title={m.title}>
            {m.tags.map((t) => (
              <Detail.Metadata.TagList.Item key={t.text} text={t.text} color={t.color} />
            ))}
          </Detail.Metadata.TagList>
        ),
      )}
      {metadata.length > 0 ? <Detail.Metadata.Separator /> : null}
      <Detail.Metadata.Link title="Bookface" text="Open on Bookface" target={url} />
    </Detail.Metadata>
  );
}

// More than this many related records collapse into a submenu.
const RELATED_INLINE_MAX = 6;

// "View Ryan Hoover", "View Product Hunt": push the related record inside
// Raycast. Partners ("View Gustaf") resolve through the YC staff search.
export function RelatedActions({
  related,
  partners = [],
}: {
  related: RecordRef[];
  partners?: string[];
}): ReactElement | null {
  if (related.length === 0 && partners.length === 0) return null;
  const actions = [
    ...partners.map((name) => (
      <Action.Push
        key={`partner-${name}`}
        title={`View ${name}`}
        icon={Icon.PersonCircle}
        target={<PartnerScreen name={name} />}
      />
    )),
    ...related.map((r) => (
      <Action.Push
        key={`${r.kind}-${r.id}`}
        title={`View ${r.name}`}
        icon={r.kind === "user" ? Icon.Person : Icon.Building}
        target={<RecordScreen recordRef={r} />}
      />
    )),
  ];
  if (actions.length <= RELATED_INLINE_MAX) return <ActionPanel.Section title="Related">{actions}</ActionPanel.Section>;
  const people = partners.length > 0 || related.every((r) => r.kind === "user");
  return (
    <ActionPanel.Section title="Related">
      <ActionPanel.Submenu title={people ? "View Person…" : "View Related…"} icon={Icon.TwoPeople}>
        {actions}
      </ActionPanel.Submenu>
    </ActionPanel.Section>
  );
}

export function CopyActions({ model }: { model: RecordModel }) {
  return (
    <>
      <Action.CopyToClipboard
        title="Copy URL"
        content={model.url}
        shortcut={{ modifiers: ["cmd", "shift"], key: "." }}
      />
      <Action.CopyToClipboard
        title="Copy as Markdown"
        content={markdownLink(model.title, model.url)}
        shortcut={{ modifiers: ["cmd", "shift"], key: "m" }}
      />
      {model.copies.map((c) => (
        <Action.CopyToClipboard key={c.title} title={c.title} content={c.content} />
      ))}
    </>
  );
}

// One record, full width, with its facts in the metadata panel.
export function RecordDetail({ model, isLoading }: { model: RecordModel; isLoading?: boolean }) {
  return (
    <Detail
      isLoading={isLoading}
      navigationTitle={model.title}
      markdown={model.markdown}
      metadata={<DetailMetadata metadata={model.metadata} url={model.url} />}
      actions={
        <ActionPanel>
          <ActionPanel.Section>
            <Action.OpenInBrowser title="Open on Bookface" url={model.url} />
          </ActionPanel.Section>
          <RelatedActions related={model.related} partners={model.partners} />
          <ActionPanel.Section>
            <CopyActions model={model} />
          </ActionPanel.Section>
        </ActionPanel>
      }
    />
  );
}

// Records already downloaded this session, by person or company id, or by
// post, deal or article id (the same ids in untyped and typed results). Opening
// one again, or following a "View …" action to a record a search already
// returned, renders from here with no CLI call. In memory only, so nothing
// outlives the command (and nothing private survives a logout).
//
// Each source is kept separately and merged on read, so whichever arrived
// first, nothing is lost:
// - rich: an untyped search result (prose, founders, roles, a post's top
//   comment, a deal's details, an article's body);
// - typed: a typed search row (Status, Team Size, Website, partners);
// - staff: a YC staff row (Title, Email, Teams, assistant). It is not a
//   profile, so an entry holding only staff facts still counts as not yet
//   downloaded, and RecordScreen fetches the profile.
type CacheSource = "rich" | "typed" | "staff";
type CachedSources = Partial<Record<CacheSource, RecordModel>>;
const recordCache = new Map<string, CachedSources>();
const cacheKey = (ref: Pick<RecordRef, "kind" | "id">) => `${ref.kind}-${ref.id}`;
// Content records have no RecordRef; their model key ("post-123") is the
// same in both result shapes. Typed comment rows ("comment-…") stay out.
const CONTENT_KEY = /^(post|deal|startup_library|knowledge_base)-\d+$/;
const modelCacheKey = (m: RecordModel) => (m.ref ? cacheKey(m.ref) : CONTENT_KEY.test(m.key) ? m.key : undefined);

export function rememberRecords(models: RecordModel[], source: "rich" | "typed"): void {
  for (const m of models) {
    const key = modelCacheKey(m);
    if (!key) continue;
    recordCache.set(key, { ...recordCache.get(key), [m.enrich ? "staff" : source]: m });
  }
}

const refKey = (r: RecordRef) => cacheKey(r);

// `base`, plus every fact from `extra` it doesn't already show.
function mergeModels(base: RecordModel, extra: RecordModel): RecordModel {
  const titles = new Set(base.metadata.map((m) => m.title));
  const relatedKeys = new Set(base.related.map(refKey));
  const copyTitles = new Set(base.copies.map((c) => c.title));
  return {
    ...base,
    metadata: [...base.metadata, ...extra.metadata.filter((m) => !titles.has(m.title))],
    related: [...base.related, ...extra.related.filter((r) => !relatedKeys.has(refKey(r)))],
    partners: base.partners?.length ? base.partners : extra.partners,
    copies: [...base.copies, ...extra.copies.filter((c) => !copyTitles.has(c.title))],
  };
}

function mergeSources({ rich, typed, staff }: CachedSources): RecordModel | undefined {
  const [base, ...rest] = [rich, typed, staff].filter((m): m is RecordModel => m !== undefined);
  return base ? rest.reduce(mergeModels, base) : undefined;
}

// Everything held for this record, staff facts included.
export function cachedRecord(ref: Pick<RecordRef, "kind" | "id">): RecordModel | undefined {
  const sources = recordCache.get(cacheKey(ref));
  return sources ? mergeSources(sources) : undefined;
}

// The same, but only once a profile (rich or typed) has been downloaded.
function cachedProfile(ref: Pick<RecordRef, "kind" | "id">): RecordModel | undefined {
  const sources = recordCache.get(cacheKey(ref));
  return sources && (sources.rich || sources.typed) ? mergeSources(sources) : undefined;
}

// The fullest version of this row's record the session holds, else the row.
export function heldRecord(model: RecordModel): RecordModel {
  const key = modelCacheKey(model);
  const sources = key ? recordCache.get(key) : undefined;
  return (sources && mergeSources(sources)) || model;
}

// A result row's own view: the fullest version of the record this session has
// downloaded, read when the view opens, else the row itself. No CLI call.
export function CachedRecordDetail({ model }: { model: RecordModel }) {
  return <RecordDetail model={heldRecord(model)} />;
}

function matches(item: SearchItem, ref: RecordRef): boolean {
  const id = (item.displayed_attributes as { id?: number }).id;
  if (id !== ref.id) return false;
  return ref.kind === "user" ? item.type === "user" : item.type === "yc_company" || item.type === "non_yc_company";
}

// Open a related record inside Raycast: from the session cache when it was
// already downloaded, otherwise by searching its name (yc has no fetch-by-id
// for the rich shape) and keeping the result whose type and id match.
// `fallback` is the row that led here (a YC staff row), shown on its own if
// the profile search misses; its facts reach the profile through the cache.
export function RecordScreen({ recordRef, fallback }: { recordRef: RecordRef; fallback?: RecordModel }) {
  // Remember the row first, so its facts merge into the profile below.
  if (fallback) rememberRecords([fallback], "typed");
  const cached = cachedProfile(recordRef);
  const { data, isLoading, revalidate } = usePromise(
    (name: string) => runYc<SearchResponse>(["search", "--json", "--", name]),
    [recordRef.name],
    {
      execute: !cached,
      onData: (result) => {
        if (result.ok) rememberRecords((result.data.items ?? []).map(modelFromItem), "rich");
      },
    },
  );

  if (cached) return <RecordDetail model={cached} />;
  if (!data) {
    return (
      <Detail isLoading={isLoading} navigationTitle={recordRef.name} markdown={`# ${escapeMarkdown(recordRef.name)}`} />
    );
  }
  if (!data.ok) {
    if (data.kind === "missing-cli") return <MissingCliDetail onRetry={revalidate} />;
    if (data.kind === "not-authed") return <NotAuthedDetail onRetry={revalidate} />;
    if (data.kind === "update-required") return <UpdateYcCli gate={data.gate} onRetry={revalidate} />;
    return <ErrorDetail message={data.message} rateLimited={data.rateLimited} onRetry={revalidate} />;
  }

  const item = (data.data.items ?? []).find((i) => matches(i, recordRef));
  // A miss still shows what the session holds (a staff row), else the fallback.
  const held = cachedRecord(recordRef) ?? fallback;
  if (!item && held) return <RecordDetail model={held} />;
  if (!item) {
    return (
      <Detail
        navigationTitle={recordRef.name}
        markdown={`# ${escapeMarkdown(recordRef.name)}\n\nBookface search didn't return this ${recordRef.kind === "user" ? "person" : "company"}. Open it on Bookface instead.`}
        actions={
          <ActionPanel>
            <Action.OpenInBrowser title="Open on Bookface" url={recordRef.url} />
          </ActionPanel>
        }
      />
    );
  }
  // Written here too: onData may not have run before this render.
  rememberRecords([modelFromItem(item)], "rich");
  return <RecordDetail model={cachedProfile(recordRef) ?? modelFromItem(item)} isLoading={isLoading} />;
}
