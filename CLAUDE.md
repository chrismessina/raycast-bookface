# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

A Raycast extension that wraps the [`yc` CLI](https://bookface.ycombinator.com/cli) to expose Bookface (Y Combinator's internal network) inside Raycast. It does not talk to any HTTP API directly — every data fetch shells out to the `yc` binary with `--json` and parses its output.

Four commands, all macOS-only (`logout` is `no-view`, the rest `view`):

- `search` (Search YC) — `yc search` for all types, `yc tools run search.<type>` for one type; list with a sidebar, records open inside Raycast
- `ask` (Ask YC Agent) — `yc agent <question> --json`, Form → Detail flow
- `account` (YC Account) — `yc me --json`
- `logout` (Log out of YC) — `yc logout`

## Commands

```bash
npm run dev          # ray develop — hot-reload in Raycast
npm run build        # ray build — production build
npx tsc --noEmit     # type check (ray build and ray lint do not type check)
npm run lint         # ray lint
npm run fix-lint     # ray lint --fix
npm exec --yes --legacy-peer-deps --package=vitest@4 -- vitest run   # unit tests
npm run publish      # submit to the Raycast Store (do not run unprompted)
```

Tests live in `test/` with `vitest.config.mts`. Both are tracked in the mirror and listed in `.gitignore`, so they stay out of the Store payload; a new test file needs `git add -f`. `vitest` is not a devDependency and there is no `test` script, on purpose. `test/setup.ts` stands in for `@raycast/api`, `@raycast/utils` and the logger, which don't load outside Raycast. A pure module that imports the kit must use its subpaths (`@chrismessina/raycast-kit/errors`), never the root, which pulls in `@raycast/api`; that is why `tsconfig.json` uses `Node16` module resolution.

## Architecture

### CLI integration (`src/lib/yc.ts`)

The only place that executes the `yc` binary. `runYc<T>(args, { retry })` returns a `YcResult<T>`: `{ ok: true, data }` or a `YcFailure` with `kind` `"missing-cli" | "not-authed" | "update-required" | "error"` (a 429 is `"error"` with `rateLimited` and `retryAfter`). Output goes through a temp file, not a pipe, because `yc` exits before a large stdout pipe drains. Identical concurrent calls under the same login and binary (`cliState()`) share one process. A 429 asking for 10 seconds or less is retried once unless `retry: false` (the CSV export runs its own longer wait).

`resolveYcPath()` checks the `ycPath` preference, then `PATH`, `~/.local/bin` and Homebrew paths, for `yc` or `ycp`.

Every failure kind must stay user-visible. Full-screen views render `YcFailureDetail` (`src/lib/empty-states.tsx`); the search list uses the `*Empty` variants.

### Records

- `src/lib/model.ts` — `RecordModel` (one record: `kind`, `id`, markdown, metadata rows, related records, copy actions), `RecordRef`, the metadata helpers, and the deeplinks that reopen Search YC on a record (`recordDeeplink`, `partnerDeeplink`, `parseLaunchContext`).
- `src/lib/rich-models.ts` — `modelFromItem`: untyped `yc search` items (at most 10, with prose).
- `src/lib/typed-search.ts` — `TYPED_SEARCH`: one type through `yc tools run search.<type>`, paged, as CSV (staff as JSON), plus the export page fetch.
- `src/lib/record-cache.ts` — the in-memory session cache. Rich, typed and staff versions of a record are kept apart and merged on read, keyed by person/company id or by content kind and id. Memory only, so nothing survives a logout.
- `src/views/record.tsx` — `RecordDetail`, `RecordScreen` (opens a person or company by name search when not cached), `PartnerScreen`, `RelatedActions`, `RecordMetadata`.
- `src/lib/items.tsx` — `RecordListItem`, one search row. `src/lib/csv-actions.tsx` and `src/lib/csv-export.ts` — the CSV export (1,000-row files).

Raycast's markdown doesn't open `raycast://` links, so names in prose link to Bookface; in-extension navigation is the **View …** actions and metadata link rows.

### Recent searches hook (`src/hooks/use-recent-searches.ts`)

Generic `LocalStorage`-backed history, used by `search` and `ask` with different keys and limits.

## Conventions

- For error toasts use `failToast` / `showError` from `@chrismessina/raycast-kit`.
- Keep the `yc` CLI as the single source of truth for data. Do not add direct HTTP calls to Bookface.
- Search input is debounced 500 ms, to stay under the server's rate limit.
- Search uses `usePromise`, not `useCachedPromise`: a persisted cache could show private results after logout.
- Discriminated unions (`YcResult`, `SearchItem`, `RecordKind`) are the preferred pattern: branch on `kind`/`type`.
