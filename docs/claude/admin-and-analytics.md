# Admin CSV, GA4 bot traffic, static content pages

Moved out of `CLAUDE.md` on 2026-12-10 unchanged (headings one level down). `CLAUDE.md` keeps an index; read this file before working in the area.

#### GA4 bot traffic: `traffic_type = suspected_bot`

GA4 "Direct" was about 90% bots: Chrome on Windows, screen 1280x1200, Singapore timezone, 0.2 second sessions, bursts of 100 to 600 a day. The edge cannot see screen size, so `packages/web/app/lib/bot-fingerprint.ts` matches in the browser: `isSuspectedBot` is true only for screen 1280x1200 **and** `Intl` timezone `Asia/Singapore`. `firebase.ts` then calls `initializeAnalytics(app, { config: { traffic_type: 'suspected_bot' } })` in place of `getAnalytics(app)`, so the parameter is on the gtag config before the first `page_view`. Nobody is blocked and nobody else's setup changes. `navigator.webdriver` browsers are still dropped earlier (`isAutomatedBrowser`).

The tag only labels the sessions. The owner then excludes them in GA4, in this order:
1. Admin → Data collection and modification → **Data filters** → Create filter → **Internal traffic**. (Not "Define internal traffic" under Data streams → Configure tag settings: that rule matches by IP and sets `traffic_type = internal`. Our tag sets the same parameter by fingerprint, so the filter can use it with a different value.)
2. Name it "Suspected bot". Set **Internal traffic parameter value** to `suspected_bot`. Operation: Exclude.
3. Filter state: **Testing**. Test-state data is kept and labelled in the "Test data filter name" dimension. Compare it in Explore for a few days against the Direct bursts.
4. When the match looks right, set the state to **Active**. Active filtering drops those events for good and cannot be undone for past data.

The rule is a guess from observed bots. If a real visitor in Singapore on a 1280x1200 display shows up in the Testing data, loosen nothing: tighten `isSuspectedBot`. Remove the tag when the bursts stop.

#### Static content pages (`seed:content`)

The pages in `packages/scripts/src/addContent.ts` (about, attribution, FAQ…) are written by
`seed:content [--dry-run] [--prune]`, matched by path: a page that exists is updated in place, a
missing one is created. It used to create every page on every run, so prod held two records of
each (January and March 2026). The update covers every record with the path, because
`getContentByPath` returns whichever the index lists first. `--prune` deletes every copy but the
oldest; nothing refers to a content record by id.

#### Admin: bulk CSV export/import (all domains)

An admin-only tool to export any domain to CSV, edit it in a spreadsheet, and re-upload to update the database. It is registry-driven — one config per domain, not per-domain routes.

- **Core `src/admin/`** (the source of truth):
  - `csv.ts` — browser-safe RFC 4180 `toCsv` / `parseCsv` (quoting, embedded newlines, CRLF/LF, BOM).
  - `columns.ts` — browser-safe. `ADMIN_CSV_DOMAINS` maps each domain slug (`artist`, `raga`, `tala`, `composition`, `venue`, `organiser`, `festival`, `award`, `event`) to an ordered column list. `domainToCsv(domain, entities)` and `parseDomainCsv(domain, text)` serialize/parse. Encoding: lists → pipe-joined; closed-set lists → one `yes`/blank column per allowed value via `flags()` (venue `amenities_*`, organiser `tags_*`), so the headers document the legal values and a spreadsheet editor never types a slug; `address` → `address_*` columns; `socialLinks` → `platform:url` pairs; linked entities → the linked entity's **name** (a new name is created on import); deeply nested objects (lyrics, ticketing, tala structure, sponsors) → JSON in one cell. Exposed to web via the `@rasika/core/admin/columns` subpath.

    `flags()` import semantics follow the registry's "blank = leave alone" rule: the field is written only when at least one of its columns is non-blank. Ticked cells accept `yes`/`y`/`true`/`1`/`x`; an explicit `no`/`n`/`false`/`0` in any one column both opts the row in and clears the rest, which is the only way to empty an existing list from CSV. Enum constants powering both the form and the CSV live in the domain schema, re-exported from `client.ts` — never redeclare them in a route. Today: `VENUE_AMENITIES`/`VENUE_TYPES` (`domain/venue/schema.ts`) and `ORGANISER_TAGS`/`ORGANISATION_TYPES` (`domain/organiser/schema.ts`). Those two closed-set lists are the only `z.array(z.enum(...))` fields in the codebase; `tags` on **festival** and **event** is free text (`z.array(z.string())`) despite the shared name, so `list()` stays correct there.
  - `bulk-data.ts` — Node-only registry wiring each domain's entity (export scan), client create/update/get, and Zod schemas. `listAllForDomain(domain)` and `bulkUpsertForDomain(domain, rows, userId)`. A domain `prepare` hook resolves linked names → ids via cached get-or-create before validation. Rows with an `id` update; blank-`id` rows create; each row is validated independently so one bad row never aborts the batch. Exported as the `AdminData` namespace from `@rasika/core`.
  - `BULK_DOMAIN_KEYS` (bulk-data) and `ADMIN_CSV_DOMAIN_KEYS` (columns) must stay in sync — a test asserts it.
- **tRPC** `adminData.export` / `adminData.import` (`adminProcedure`, in `routers/admin-data.ts`).
- **Admin app** (moved from web on 2026-12-10; `/admin/*` on rasika.life now 301s to it, `legacy-admin-redirect.ts`) `packages/admin/app/routes/data._index.tsx` (domain list) and `data.$domain.tsx` (`/data/<domain>`, `requireAdmin`): the page shows the count and an upload form whose action parses the CSV and calls `adminData.import`. The CSV download is a separate **resource route** `data.$domain_.export.tsx` (`/data/<domain>/export`, no component) — a UI route can't return a raw file Response for a document request (the browser saves the rendered HTML instead), so the download link points here. The header menu's "Manage Data" and "Manage Users" (admins only) link to the admin origin. The admin app's own nav shows Data and Users to admins only; `requireAdmin` answers 403 to a moderator.

**A cascade must fire on a real change, not on a field being present.** `updateArtist` ran
`cascadeArtistNameUpdate` whenever the payload *carried* a name — and every exported row carries
`name`, so a full-corpus import ran the five-entity rename fan-out 1,169 times, rewriting every
composition, junction, award, membership and affiliation row with the value it already held and
bumping their `updatedAt`. Measured at ~10 seconds a row against prod: an eight-hour job to write
309 cells. It now reads the stored name first and compares. **Any cascade reachable from the bulk
importer needs the same question asked of it** — the CSV round-trip submits every column of every
row, so "the caller supplied this field" says nothing about whether it changed.

- **CLI** `pnpm cli admin-csv-export --domain <name> --out <path>` and
  `admin-csv-import --domain <name> --file <path> --user <id> [--dry-run]`, over the same registry
  functions the route uses so the two cannot validate differently. The route stays the ordinary
  path; these exist for a bulk pass against prod, where a dry run, every row error printed rather
  than the first few, and a file a script can build all matter. **A parse error stops the run** —
  landing the readable rows would write a partial edit and report success.
- **`AdminData.clearFieldsForDomain(domain, id, fields)`**, via
  `pnpm cli admin-clear-fields --domain <name> --id <id> --fields a,b`. The CSV cannot express
  this and should not: a blank cell means "leave alone", which is what makes a partial sheet safe
  to upload. But that leaves no way to take back a value that should never have been written, and
  enrichment produces exactly that — a venue was given the website of a same-named society in
  another city, sourced, plausible and wrong. Uses `.remove()` per rule 8, removes only what is
  actually set, and refuses `id`/`name`/`title`/timestamps. Wired for venue and organiser; add a
  `clear` to the registry entry to extend it.

To add a domain: add its column list to `ADMIN_CSV_DOMAINS` and a registry entry (with a `prepare` hook if it has linked names) to `bulk-data.ts`.
