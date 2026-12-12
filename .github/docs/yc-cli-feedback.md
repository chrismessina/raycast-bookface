# YC CLI — feedback & feature requests

From building the [Bookface Raycast extension](https://www.raycast.com/chrismessina/bookface),
which wraps the `yc` CLI (every data fetch shells out to `yc … --json`). Everything
below is a genuine CLI request, observed against **v0.0.14** — ordered roughly by
impact. (Anything that turned out to be on our extension's side has been left out.)
Happy to PR docs or test against pre-release builds.

---

## 1. Result count is capped at 10 with no way to change it

`yc search <q> --json` returns at most **10 items**, and `search --help` exposes no flag
to change that. Requests, in priority order:

- **`--limit <n>`** (or `--count`) to raise the page size.
- **Pagination** — a cursor or `--offset`/`--page`, plus `total_count` in the response
  so a consumer knows how many matches exist. (The typed `--type` path *does* return
  `total_count` — see #3 — but the default rich path does not.)

Right now there's no way to retrieve match 11+, which is limiting for any "find all X"
use case.

---

## 2. Expose a "current batch" flag on `yc me` so consumers can gate batch-only features

`yc me --json` returns `yc_companies[].batch` (e.g. `W18`) but **no flag for whether the
user is in the *current* batch.** Since some functionality is batch-gated — e.g. the
`skills` API is active-companies-only today — a consumer (our extension, or any tool)
has no reliable way to know whether *this* user can use those features. The only
workaround is hard-coding "what's the current batch" and string-comparing, which breaks
every cycle.

**Request:** a server-provided boolean on `me`, e.g.
`{ …, "is_current_batch": true, "current_batch": "S26" }` (or per-company on
`yc_companies[]`). Then the extension can **show `skills` (and future current-batch-only
commands) only to users who actually have access**, and gracefully hide/explain them for
everyone else — instead of surfacing a command that just fails or returns nothing.

This matters specifically because you're iterating on current-batch-focused features
right now: the CLI is the contract a UI builds against, so a capability/eligibility
signal in the payload lets consumers keep up without guessing.

---

## 3. `search --type` returns a *different shape* than `search` — CSV, not the rich items

`yc search <q> --json` returns rich structured items:
`{ items: [{ type, path, displayed_attributes: {…} }] }`.

But `yc search <q> --type companies --json` returns a completely different envelope:
`{ name, result: { csv_results: "<CSV string>", count, total_count, available_filters, available_extra_fields } }`
— the data is a **CSV string**, not structured objects, and the columns vary per type.

**Requests:**
- **Make `--type` return the same rich `items[]` shape** as the untyped search (just
  filtered), so a single code path handles both. Today, adding a type filter forces a
  consumer to parse CSV and lose all the structured fields (avatars, batches, founders,
  one-liners, etc.).
- If the CSV surface is intentional for scripting, that's genuinely useful — but then
  **expose it as an explicit `--format csv` flag** rather than as a side effect of
  `--type`, and offer `--format csv` on the *untyped* search too. (We ended up shipping
  a "Export results as CSV" feature precisely because the CSV surface is handy — it just
  shouldn't be entangled with type filtering.)
- The `--type` vocabulary (`companies, founders, staff, deals, meetups, forum,
  knowledge_base, launches, chats, alumni_groups, jobs, routes, follows`) also doesn't
  map 1:1 to the `displayed_attributes.type` values the rich search returns
  (`user, yc_company, non_yc_company, school, post, deal, employer, startup_library,
  knowledge_base`). Aligning these two vocabularies (or documenting the mapping) would
  help a lot.

---

## 4. Rate limiting (429) needs a documented, graceful contract

Rapid successive `yc search` calls return:
`Search failed (429): Rate limit exceeded, check the Retry-After header for the wait time`

**Requests:**
- **Surface `Retry-After` in the CLI output** (and ideally in `--json` as a structured
  field), so a consumer can back off correctly instead of guessing.
- Consider a **slightly higher limit or a short client-side cache** — interactive
  search-as-you-type (even debounced) bumps into this quickly, and it's the kind of
  usage a CLI-backed UI will generate.

---

## 5. Error output: structure it, and don't emit terminal control codes

- **Possible ANSI escape codes in error output (unconfirmed on current build).** On
  **0.0.8** we saw a literal `\x1b[K` (erase-to-end-of-line) prefixed on the "version no
  longer supported" message, which rendered as garbage (`Ø[K`) in a non-TTY consumer. We
  **can't reproduce it on 0.0.14** (errors piped through `cat -v` look clean), so this may
  already be fixed or have been version-gate-specific — flagging only so the general
  principle is on the radar: **honor non-TTY / `NO_COLOR` and emit clean text** when
  stdout/stderr isn't a terminal. Not asking you to chase a bug we can't currently repro.
- **Errors should be machine-readable under `--json`.** Today errors are free-text on
  stderr/stdout (e.g. the 429 line, the version-gate message, auth failures). A
  consumer has to string-match sentinels to classify them. A structured error
  (`{ error: { code: "rate_limited" | "auth_required" | "version_unsupported" | …,
  message, retry_after? } }`) would let tools branch reliably instead of pattern-matching
  English prose that may change.
- **Stable exit codes per failure class** would also help (distinct codes for
  auth-required vs. rate-limited vs. version-gate vs. generic), so scripts can branch
  without parsing output at all.

---

## 6. Smaller things

- **`yc -v` is great** (bare version string, parses cleanly) — please keep it stable and
  machine-friendly; we depend on it for the in-app updater's before/after version diff.
- **Version-gate is well-designed** — `Current version: X` / `Minimum required version: Y`
  is parseable and we route users to an in-app update flow off it. Keeping that format
  stable (and including it in a structured error per #5) would be ideal.
- **`search` prefix vs. exact-term behavior** felt slightly surprising in testing
  (a prefix like `Stri` and the full term `Stripe` returned noticeably different result
  sets) — not necessarily a bug, but worth a sanity check that exact-term matches rank
  at least as well as their prefixes.

---

## TL;DR priority order

1. **`--limit` + pagination + `total_count`** on the default search.
2. **A `current_batch` / eligibility flag on `me`** so consumers can gate batch-only
   features (like `skills`) instead of guessing.
3. **Unify `--type` output with the rich shape**, or split CSV into an explicit `--format`.
4. **Structured errors + `Retry-After`** for 429s (and stable exit codes).

Thanks for building this — a `--json`-first CLI for Bookface is exactly the right
primitive, and most of the above is about making the machine-consumption path as solid
as the interactive one.
