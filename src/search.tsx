import { countOf } from "@chrismessina/raycast-kit";
import { logger } from "@chrismessina/raycast-logger";
import { useEffect, useMemo, useState } from "react";
import { Action, ActionPanel, Icon, List, type LaunchProps } from "@raycast/api";
import { useCachedState, usePromise } from "@raycast/utils";
import { useRecentSearches } from "./hooks/use-recent-searches";
import { useYcVersionGate } from "./hooks/use-yc-version-gate";
import { ErrorEmpty, MissingCliEmpty, NotAuthedEmpty, UpdateRequiredEmpty } from "./lib/empty-states";
import { filterLabel, RecordListItem, SearchContext } from "./lib/items";
import {
  modelFromItem,
  parseLaunchContext,
  RecordScreen,
  rememberRecords,
  type RecordModel,
  type SearchLaunchContext,
} from "./lib/records";
import { runTypedSearch, TYPED_SEARCH } from "./lib/typed-search";
import {
  SEARCH_TYPE_ICONS,
  SEARCH_TYPE_LABELS,
  SEARCH_TYPE_ORDER,
  type SearchFilter,
  type SearchItem,
  type SearchItemType,
  type SearchResponse,
} from "./lib/types";
import { resolveYcPath, runYc, type VersionGate, type YcResult } from "./lib/yc";
import { PartnerScreen } from "./views/partner";
import { UpdateYcCli } from "./views/updater";

const log = logger.child("[search]");

const ALL_FILTER = "all" as const;
type FilterValue = SearchFilter | typeof ALL_FILTER;
const RECENT_SEARCHES_KEY = "search-recents";
// Rows per typed-search page; Raycast loads the next page on scroll.
const TYPED_PAGE_SIZE = 50;

// A failed typed-search page, carrying runYc's classification so the view can
// branch on `kind` the same way it does for the untyped search.
class YcFailure extends Error {
  readonly result: Exclude<YcResult<unknown>, { ok: true }>;
  readonly gen: string;
  constructor(result: Exclude<YcResult<unknown>, { ok: true }>, gen: string) {
    super(result.message);
    this.name = "YcFailure";
    this.result = result;
    this.gen = gen;
  }
}

// A typed-search row, tagged with the request that produced it.
type TypedRow = RecordModel & { gen: string; query: string; total: number };

// A metadata link (Author, Partner) reopens Search YC with the record to show
// in its launch context; anything else is an ordinary search.
export default function Command(
  props: LaunchProps<{ arguments: Arguments.Search; launchContext?: SearchLaunchContext }>,
) {
  const context = parseLaunchContext(props.launchContext);
  if (context?.recordRef) return <RecordScreen recordRef={context.recordRef} />;
  if (context?.partner) return <PartnerScreen name={context.partner} />;
  return <SearchList {...props} />;
}

function SearchList(props: LaunchProps<{ arguments: Arguments.Search }>) {
  const initialQuery = props.arguments?.query?.trim() ?? "";
  const [query, setQuery] = useState(initialQuery);
  const [debouncedQuery, setDebouncedQuery] = useState(initialQuery);
  // The optional Type argument picks the starting filter.
  const [filter, setFilter] = useState<FilterValue>(parseFilterArgument(props.arguments?.type));
  const [showDetail, setShowDetail] = useCachedState<boolean>("show-detail-search", false);
  const toggleDetail = () => setShowDetail((v) => !v);
  const ycPath = resolveYcPath();

  // 500ms debounce: long enough that typing a multi-word query fires one search
  // at the end rather than one per keystroke, which both cuts latency churn and
  // keeps us under the YC server's rate limit on rapid successive calls.
  useEffect(() => {
    const t = setTimeout(() => setDebouncedQuery(query.trim()), 500);
    return () => clearTimeout(t);
  }, [query]);

  const {
    recentSearches,
    addRecentSearch,
    removeRecentSearch,
    clearRecentSearches,
    // collapsePrefixes: true — search-as-you-type, so fold "S"/"Stri"/"Stripe".
  } = useRecentSearches(RECENT_SEARCHES_KEY, 25, true);

  // Probe the CLI version on mount so a too-old binary bounces to the update
  // screen immediately — before recent searches or any query.
  const versionGate = useYcVersionGate();

  const trimmed = query.trim();
  // A type with a typed search pages through every match; any other filter
  // (and "All") narrows the untyped search, which returns at most 10 items.
  const typedFilter: SearchFilter | undefined = filter !== ALL_FILTER && TYPED_SEARCH[filter] ? filter : undefined;
  const ready = debouncedQuery.length > 0 && ycPath !== null && versionGate.checked && !versionGate.updateRequired;

  // Every result and failure carries the query and type it was fetched for.
  // usePromise keeps the previous data while a new request runs, so without
  // this a slow response would leave one type's rows (or error) on screen,
  // and actionable, under the next type's heading.
  const typedGen = typedFilter ? `${typedFilter}\u0000${debouncedQuery}` : undefined;

  // Untyped search. usePromise, NOT useCachedPromise: caching persists each
  // query's result, so private Bookface results could resurface after logout.
  const rich = usePromise(
    async (q: string): Promise<{ query: string; result: YcResult<SearchResponse> }> => ({
      query: q,
      result: await runYc<SearchResponse>(["search", "--json", "--", q]),
    }),
    [debouncedQuery],
    {
      execute: ready && !typedFilter,
      // onData runs only for the latest request, so a late response can't
      // record a stale query.
      onData: ({ query: q, result }) => {
        if (result.ok && q) {
          log.debug("search parsed", { items: result.data.items?.length ?? 0 });
          rememberRecords((result.data.items ?? []).map(modelFromItem), "rich");
          void addRecentSearch(q);
        }
      },
    },
  );

  // Typed search, paginated. Each row carries its generation and the server's
  // total, so the count can't outlive its query.
  const typed = usePromise(
    (q: string, f: SearchFilter | undefined) =>
      async ({ page }: { page: number }) => {
        const spec = f ? TYPED_SEARCH[f] : undefined;
        if (!spec) return { data: [] as TypedRow[], hasMore: false };
        const gen = `${f}\u0000${q}`;
        const result = await runTypedSearch(spec, q, page, TYPED_PAGE_SIZE);
        if (!result.ok) throw new YcFailure(result, gen);
        log.debug("typed search page", { filter: f, page, rows: result.data.count, total: result.data.total });
        const hasMore = result.data.count === TYPED_PAGE_SIZE && (page + 1) * TYPED_PAGE_SIZE < result.data.total;
        const total = result.data.total;
        return { data: result.data.models.map((m): TypedRow => ({ ...m, gen, query: q, total })), hasMore };
      },
    [debouncedQuery, typedFilter],
    {
      execute: ready && !!typedFilter,
      onData: (rows, pagination) => {
        rememberRecords(rows, "typed");
        // onData fires only for the latest request, so this render's
        // debouncedQuery is the query that produced it, even with zero rows.
        if (pagination?.page === 0 && debouncedQuery) void addRecentSearch(debouncedQuery);
      },
      // The view renders failures as empty states, so no default toast.
      onError: () => {},
    },
  );

  const richCurrent = !typedFilter && rich.data && rich.data.query === debouncedQuery ? rich.data.result : undefined;
  const richItems = richCurrent?.ok ? richCurrent.data.items : undefined;
  const sections = useMemo(() => groupByType(richItems ?? [], filter), [richItems, filter]);
  const typedModels = useMemo(() => {
    const seen = new Set<string>();
    return (typed.data ?? []).filter((m) => m.gen === typedGen && !seen.has(m.key) && !!seen.add(m.key));
  }, [typed.data, typedGen]);
  const typedTotal = typedModels[0]?.total;

  // Both paths classify failures into a kind; branch on it. The mount probe is
  // a second source of the update-required signal (it fires before any query).
  const typedError = typed.error;
  const failed: Exclude<YcResult<unknown>, { ok: true }> | undefined = typedFilter
    ? typedError instanceof YcFailure
      ? typedError.gen === typedGen
        ? typedError.result
        : undefined
      : typedError && !typed.isLoading
        ? { ok: false, kind: "error", message: typedError.message }
        : undefined
    : richCurrent && !richCurrent.ok
      ? richCurrent
      : undefined;
  const execGate: VersionGate | undefined = failed?.kind === "update-required" ? failed.gate : undefined;
  const isUpdateError = versionGate.updateRequired || execGate !== undefined;
  const updateGate = versionGate.gate ?? execGate;
  const retry = () => {
    versionGate.revalidate();
    if (typedFilter) typed.revalidate();
    else rich.revalidate();
  };
  const isAuthError = !isUpdateError && failed?.kind === "not-authed";
  const errorMessage = !isUpdateError && failed?.kind === "error" ? failed.message : null;

  const isDebouncing = trimmed !== debouncedQuery;
  const probePending = !versionGate.checked && versionGate.isLoading;
  const isLoading = (typedFilter ? typed.isLoading : rich.isLoading) || isDebouncing || probePending;
  const resultCount = typedFilter ? typedModels.length : sections.reduce((n, s) => n + s.models.length, 0);

  return (
    <SearchContext.Provider value={{ query: debouncedQuery, filterType: filter === ALL_FILTER ? undefined : filter }}>
      <List
        isLoading={isLoading}
        isShowingDetail={showDetail && resultCount > 0}
        searchText={query}
        onSearchTextChange={setQuery}
        searchBarPlaceholder="Search Bookface for people, companies, posts…"
        pagination={typedFilter ? typed.pagination : undefined}
        searchBarAccessory={<TypeDropdown value={filter} onChange={setFilter} />}
      >
        {(() => {
          if (!ycPath) return <MissingCliEmpty />;
          if (isUpdateError) return <UpdateRequiredEmpty gate={updateGate} onRetry={retry} />;
          if (isAuthError) return <NotAuthedEmpty onRetry={retry} />;
          if (errorMessage) {
            return (
              <ErrorEmpty
                message={errorMessage}
                rateLimited={failed?.kind === "error" && failed.rateLimited}
                onRetry={retry}
              />
            );
          }
          // Probe still resolving: the List spinner covers it, so recent
          // searches don't flash before a possible update-required screen.
          if (probePending && trimmed.length === 0) return null;
          if (trimmed.length === 0) {
            return (
              <RecentSearches
                recentSearches={recentSearches}
                setQuery={setQuery}
                removeRecentSearch={removeRecentSearch}
                clearRecentSearches={clearRecentSearches}
              />
            );
          }
          if (resultCount === 0) {
            const scope = filter !== ALL_FILTER ? ` in ${filterLabel(filter)}` : "";
            return isLoading ? (
              <List.EmptyView
                icon={Icon.MagnifyingGlass}
                title="Searching Bookface…"
                description={`"${trimmed}"${scope}`}
              />
            ) : (
              <List.EmptyView
                icon={Icon.MagnifyingGlass}
                title="No Results"
                description={`Nothing matched "${debouncedQuery}"${scope}.`}
              />
            );
          }
          // Bookface reads a leading "-" as NOT, so a query made only of
          // exclusions matches nearly everything. Say so in the header.
          const excluding = exclusionLabel(debouncedQuery);
          const withExcluding = (count: string | undefined) =>
            [excluding, count].filter(Boolean).join(" · ") || undefined;
          const item = (m: RecordModel) => (
            <RecordListItem key={m.key} model={m} isShowingDetail={showDetail} toggleDetail={toggleDetail} />
          );
          if (typedFilter) {
            return (
              <List.Section
                title={filterLabel(typedFilter)}
                subtitle={withExcluding(
                  typedTotal !== undefined ? countOf(typedTotal, "match", { plural: "matches" }) : undefined,
                )}
              >
                {typedModels.map(item)}
              </List.Section>
            );
          }
          return sections.map((s) => (
            <List.Section
              key={s.type}
              title={SEARCH_TYPE_LABELS[s.type]}
              subtitle={withExcluding(String(s.models.length))}
            >
              {s.models.map(item)}
            </List.Section>
          ));
        })()}
      </List>
    </SearchContext.Provider>
  );
}

// Untyped results grouped by type, in SEARCH_TYPE_ORDER. A specific filter
// without a typed search keeps only its own group.
function groupByType(items: SearchItem[], filter: FilterValue): { type: SearchItemType; models: RecordModel[] }[] {
  return SEARCH_TYPE_ORDER.filter((t) => filter === ALL_FILTER || filter === t)
    .map((type) => ({ type, models: items.filter((i) => i.type === type).map(modelFromItem) }))
    .filter((s) => s.models.length > 0);
}

type RecentSearchesProps = {
  recentSearches: { query: string; timestamp: number }[];
  setQuery: (q: string) => void;
  removeRecentSearch: (q: string) => Promise<void>;
  clearRecentSearches: () => Promise<void>;
};

function RecentSearches(p: RecentSearchesProps) {
  const updateAction = (
    <Action.Push
      title="Update YC CLI"
      icon={Icon.Download}
      target={<UpdateYcCli />}
      shortcut={{ modifiers: ["cmd", "shift"], key: "u" }}
    />
  );
  if (p.recentSearches.length === 0) {
    return (
      <List.EmptyView
        icon={Icon.MagnifyingGlass}
        title="Search Bookface"
        description="Type to search across people, companies, posts, deals, and more."
        actions={<ActionPanel>{updateAction}</ActionPanel>}
      />
    );
  }
  return (
    <List.Section title="Recent Searches">
      {p.recentSearches.map((r) => (
        <List.Item
          key={r.query}
          icon={Icon.Clock}
          title={r.query}
          accessories={[{ date: new Date(r.timestamp) }]}
          actions={
            <ActionPanel>
              <Action title="Search" icon={Icon.MagnifyingGlass} onAction={() => p.setQuery(r.query)} />
              <Action
                title="Remove from Recents"
                icon={Icon.Trash}
                style={Action.Style.Destructive}
                shortcut={{ modifiers: ["ctrl"], key: "x" }}
                onAction={() => p.removeRecentSearch(r.query)}
              />
              <Action
                title="Clear All Recents"
                icon={Icon.Trash}
                style={Action.Style.Destructive}
                shortcut={{ modifiers: ["ctrl", "shift"], key: "x" }}
                onAction={p.clearRecentSearches}
              />
              {updateAction}
            </ActionPanel>
          }
        />
      ))}
    </List.Section>
  );
}

// No per-type counts: the untyped search returns only the top 10, so a count
// of zero there said nothing about how many matches a type really has (People
// showed none for "product hunt"; searching People found 11).
function TypeDropdown({ value, onChange }: { value: FilterValue; onChange: (v: FilterValue) => void }) {
  return (
    <List.Dropdown tooltip="Search a single type" value={value} onChange={(v) => onChange(v as FilterValue)}>
      <List.Dropdown.Item icon={Icon.MagnifyingGlass} title="All" value={ALL_FILTER} />
      <List.Dropdown.Section>
        {SEARCH_TYPE_ORDER.map((t) => (
          <List.Dropdown.Item key={t} icon={SEARCH_TYPE_ICONS[t]} title={SEARCH_TYPE_LABELS[t]} value={t} />
        ))}
        <List.Dropdown.Item icon={Icon.PersonCircle} title={filterLabel("staff")} value="staff" />
      </List.Dropdown.Section>
    </List.Dropdown>
  );
}

const FILTER_VALUES: FilterValue[] = [ALL_FILTER, ...SEARCH_TYPE_ORDER, "staff"];

function parseFilterArgument(value: string | undefined): FilterValue {
  return FILTER_VALUES.find((f) => f === value) ?? ALL_FILTER;
}

// "Excluding “stripe”" when every word of the query is an exclusion ("-stripe"),
// else undefined. A query mixing terms and exclusions reads as expected.
function exclusionLabel(query: string): string | undefined {
  const words = query.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0 || !words.every((w) => w.length > 1 && w.startsWith("-"))) return undefined;
  return `Excluding ${words.map((w) => `“${w.slice(1)}”`).join(", ")}`;
}
