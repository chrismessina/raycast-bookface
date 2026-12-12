# Shelf — parked ideas & tools

Baubles Chris has foraged that aren't currently valuable but might be later. One-line
verdict + where it'd plug in. Nothing here is committed work.

---

## ExploreYC API (`api.exploreyc.com`) — parked 2026-07-09

**What it is:** A third-party YC company-directory tool + open REST API. Docs at
<https://www.exploreyc.com/api-docs> (Vite SPA — renders empty to a fetcher; the real
contract is the FastAPI OpenAPI schema at `api.exploreyc.com/openapi.json`, 80 paths).

- **NOT official YC.** Built by Konstantin Borimechkov (`@KonstantinMB`,
  <https://github.com/KonstantinMB/exploreyc>), MIT-licensed, the ProductHunt
  "YC Company Explorer."
- **Data source:** scrapes YC's **public Algolia index** (the same data behind
  `ycombinator.com/companies`) — *not* Bookface, no auth, no key.
- **Naming concern (Chris, 2026-07-09):** "ExploreYC" + no visible
  "not affiliated with Y Combinator" disclaimer reads as implied endorsement —
  plausible YC trademark exposure. Not our call to adjudicate; just a reason not to
  depend on this hosted service.

**Live API notes (probed 2026-07-09):**
- `POST /api/companies` `{search, batch, industry, country, is_hiring, top_company,
  source, limit, offset}` → `{companies[], total, limit, offset, has_more}`. Real
  pagination + deeply enriched records (funding_total_usd, valuation_usd,
  employee_growth_6m, founders, lat/long, batch, is_hiring). ~6,037 companies,
  batches current through Spring 2026.
- `GET /api/stats`, `/api/export/json`, `/api/export/csv`, `/api/filters/*`,
  `/api/hiring/board`, `/api/funding/network`, `/api/map` — all keyless, HTTP 200.
- `/api/dev/*` key tier exists (plans, usage) but gates nothing today (`/api/dev/usage`
  → 401 without a key, but the read endpoints don't require one).

**Verdict — do NOT combine with the Bookface extension.** Different axis entirely:
Bookface = *authenticated, internal, person-centric*, CLI-as-sole-source (hard rail in
CLAUDE.md). ExploreYC = *unauthenticated, public, company-centric*. Overlap is one noun
(company search), not one dataset. Splicing a third-party scraper into a "this is your
authenticated Bookface" product breaks the trust story and adds a fragile dependency on
one person's hobby backend.

**Where it'd plug in later:** reference API for a *possible standalone* "YC Directory"
Raycast extension (funding-enriched company search, hiring board, batch stats — all off
public data). **If ever built, hit YC's public Algolia index directly** rather than
depending on `api.exploreyc.com` (that's what ExploreYC does anyway; cuts out the
middleman, the uptime risk, and the trademark-adjacent host). Separate product from
Bookface — no shared code beyond generic Raycast list scaffolding.

**Also useful as-is:** live proof that the pagination + `total_count` + enrichment shape
we asked Evan for (see `yc-cli-feedback.md` #1/#3) is achievable off public YC data.
