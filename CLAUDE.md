
# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

Rasika.life is an Indian classical arts community platform built as a monorepo using SST (Serverless Stack). The platform aims to create a comprehensive resource for documenting, discovering, and discussing Indian classical music and arts.

## Commands

### Development
- `pnpm run dev` - Start SST dev environment (runs all services locally)
- `pnpm run format` - Format code using Biome 
- `pnpm run lint` - Lint and auto-fix code using Biome
- `pnpm run check` - Run Biome checks (lint + format)
- `pnpm check:bundle` - Bundle every Lambda handler listed in `infra/*.ts` with esbuild (no output). Catches bundle-only errors before deploy.
- `pnpm typecheck` - `tsc` in every package.
- `pnpm test` - Every package's tests, with tRPC run as `test:unit` (its full `test` needs `sst shell`). Skips the scripts package, which has no tests.

### CI and deploy
- `.github/workflows/ci.yml` runs on every push to main and every pull request: Biome + bundle, typecheck (with a `.tsbuildinfo` cache), and test, as three parallel jobs.
- `.github/workflows/deploy.yml` deploys the `prod` stage only after CI passes on a push to main, and it deploys the commit CI tested. A failed CI run means no deploy. `workflow_dispatch` still deploys on demand.
- Biome is 1.9 and does not touch Markdown. Biome ignores `docs/research/**` and `**/__fixtures__/**` (recorded data).

### Package-specific Commands
- **Core Package Tests**: `cd packages/core && pnpm test` or `pnpm test:watch` for watch mode
- **Core Coverage**: `cd packages/core && pnpm test:coverage`
- **tRPC Tests**: `cd packages/trpc && pnpm test` (requires SST shell: `sst shell vitest run`)
- **tRPC Coverage**: `cd packages/trpc && pnpm test:coverage`
- **Type Checking**: `cd packages/core && pnpm typecheck` or `cd packages/web && pnpm typecheck`
- **Web Build**: `cd packages/web && pnpm build`

### Infrastructure
- Infrastructure is defined in `/infra/` directory using SST v3
- Database: Single DynamoDB table with 6 GSIs for optimal access patterns
- **SST Development**: Use `pnpm run dev` to start all services with live reloading
- **SST Shell**: Use `sst shell` to run commands with proper AWS environment context

## Architecture

### Monorepo Structure
- **packages/core**: Domain logic, database operations, utilities (TypeScript)
- **packages/trpc**: tRPC API server with domain routers
- **packages/auth**: OpenID Connect issuer for authentication (package name: `@rasika/functions`)
- **packages/scripts**: Utility scripts for data operations
- **packages/web**: React Router v7 frontend application
- **packages/search**: Lambda handler for periodic search index refresh
- **packages/image-processor**: S3-triggered Lambda for image processing (Sharp)
- **packages/og-image**: Lambda that renders OG share images (Sharp); kept separate from the web Lambda because `sst.aws.React` does not bundle `node_modules/` so native modules like Sharp can't live in the React server function. **The Lambda image has no fonts**: `packages/og-image/fonts/` (DejaVu Sans regular and bold, plus `fonts.conf`) is copied in by `copyFiles` and `FONTCONFIG_PATH` points at it. Without it every card's text rendered as boxes, and it looked fine locally because the Mac has fonts. A card font change needs its file added there and `CARD_VERSION` bumped, since broken cards are cached in S3 by content hash

- **packages/scraper**: Data scraping utilities
- **packages/classes**: React Router v7 PWA for Rasika Classes, deployed to `classes.rasika.life` as its own SST site (rules: `docs/claude/classes-and-talapettige.md`)
- **packages/talapettige**: Talapettige, a tanpura drone and Carnatic tala metronome. A static, prerendered React Router v7 PWA at `talapettige.rasika.life` that works offline
- **packages/admin**: React Router v7 app at `admin.rasika.life`: QR codes and batches, sabha invites, owner-concert spot check, and (admin role only) Users and bulk CSV Data. The moderator queues (`/moderator/*`: edits, events, claims, merge, setlists, crawl status) stay in `packages/web`; see "Venue QR Follow: admin" in `docs/claude/venue-qr-follow.md`
- **packages/sabha**: React Router v7 dashboard for sabha and venue managers at `sabha.rasika.life` (see "Venue QR Follow: sabha dashboard" in `docs/claude/venue-qr-follow.md`)
- **packages/qr**: SQS-driven Lambda that renders QR sticker, table tent and poster PDFs (HarfBuzz-shaped text, pdf-lib)
- **packages/ui**: Shared Tailwind preset, design tokens and the primitives Classes needs, and the shared event row (`EventList`, `EventCard`) with its pure helpers. Browser-only; never imports the bare `@rasika/core` entry, only browser-safe subpaths (`/client`, `shared/timezone`). Web, sabha, admin, classes and talapettige all list it as a dependency, and each Tailwind `content` must include `../ui/src/**/*.{ts,tsx}`
- **infra/**: SST infrastructure definitions

### Core Package Architecture

The core package uses a domain-driven design with:

- **Single-Table Design**: All entities stored in one DynamoDB table using composite keys
- **ElectroDB**: Entity modeling library wrapping DynamoDB (each domain has an `entity.ts`)
- **Domain Structure**: artist, artist-affiliation, composition, raga, source, tala, event, festival, venue, organiser, award, user, social-post, rsvp, edit, search, change-history, concert-log, and more
- **Access Patterns**: Optimized for DynamoDB with GSI queries via ElectroDB
- **KSUID IDs**: Time-sortable unique identifiers with domain prefixes
- **Modular Exports**: Package supports selective imports via subpath exports (`@rasika/core/domain/artist`, `@rasika/core/utils`, etc.)
- **Cascade Operations**: Cross-domain data consistency handled in `packages/core/src/domain/cascade.ts`

### Key Technical Patterns

1. **Entity Keys**: Format `[ENTITY_TYPE]#[ID]` for primary keys, `#METADATA` for sort keys on single-record entities
2. **Relationship Keys**: Junction/relationship entities use composite PKs — e.g. `rsvp` uses `pk=RSVP#${eventId}`, `sk=USER#${userId}` so all RSVPs for an event can be queried by PK alone
3. **Versioning**: Content uses `VERSION#v[n]#[timestamp]` pattern for wiki-style updates
4. **ACL Pattern**: Artist management uses granular permission system
5. **Error Handling**: Standardized error codes following `[DOMAIN]_[ERROR_TYPE]` pattern
6. **Validation**: Zod schemas for all domain entities with consistent error messages
7. **Never hand-write a GSI key value.** ElectroDB templates them — `EventArtist.gsi1sk` is `$eventartist_1#eventstartdatetime_<lowercased iso>`, not the bare timestamp — and a raw `SET gsi1sk = :v` silently corrupts the index sort order. Patching the composite attribute through `Entity.patch().set()` recomputes every affected key for free. Where a raw command is genuinely unavoidable, derive keys with `keyOfEntity`/`keysOfEntity` (`packages/core/src/db/keys.ts`); `.params()` on the entity prints the truth if you need to check.
8. **`.set({ x: undefined })` does not clear an attribute.** ElectroDB drops undefined values out of the UpdateExpression entirely, so the attribute survives. Use `.remove(['x'])`. This has caused real bugs twice (a photo caption, a `featureRank`), and both times the test asserted the `.set()` call shape and so passed throughout.
9. **An ElectroDB index over an optional attribute is not sparse.** A missing composite writes the template with an empty suffix (`artist_claim_user#`), producing one hot partition — and on an authorization lookup, a blank argument then matches *everything*. Key such an index on a required discriminator plus a required subject instead (see `ArtistClaim.byActor`).

### Database Design

- Single DynamoDB table with primary key (PK/SK) and 6 Global Secondary Indexes
- Entity relationships managed through composite keys and access patterns
- Pagination using Base64-encoded continuation tokens
- Search uses Fuse.js with a pre-built index stored in S3, refreshed on mutations and on a schedule

### Testing Strategy

- Vitest for all testing with coverage reports
- Mock DynamoDB implementation for unit tests in core package
- Tests collocated with implementation files (`*.test.ts`)
- Global test setup with deterministic ID and date generation
- tRPC tests require SST environment context via `sst shell vitest run`
- Vitest 5. It needs vite 6.4 or later, and the React Router apps (web, admin, sabha, classes,
  talapettige) still build with vite 5. So those five do not list `vitest`: they use the root
  `vitest` devDependency, which gets its own vite 8 through `autoInstallPeers`. Adding `vitest`
  back to one of them links it to vite 5 and every run fails at startup.
- **A mock that the code calls with `new` must be a class**, e.g.
  `vi.fn(class { send = sendMock; })`. Since vitest 3 an arrow function cannot be constructed
  ("is not a constructor"). Biome refuses `function () {}` (`useArrowFunction`), so use a class.
  The shared DynamoDB mocks in `core/test/mocks/dynamodb.ts` already do this.

## Code Conventions

### Formatting & Linting
- Uses Biome for formatting and linting (configured in `biome.json`)
- 2-space indentation, single quotes, semicolons required
- Line width: 100 characters
- Strict TypeScript rules: no explicit any, import type enforcement
- Auto-organizes imports and enforces `import type` for type-only imports
- Specific rules: no forEach loops, no non-null assertions, no useless empty exports

### File Naming
- Domain modules: `packages/core/src/domain/[entity]/`
- Each domain has: `entity.ts` (ElectroDB model), `schema.ts` (Zod), `client.ts` (operations), `index.ts` (exports)
- Some domains also have `types.ts` and a `client.ts` for browser-safe exports
- Relationship-only domains (e.g. `rsvp`) may skip `schema.ts`/`client.ts` if there are no browser-safe exports needed
- Tests: `*.test.ts` alongside implementation files
- Barrel exports via `index.ts` files

### Import Organization
- Biome automatically organizes imports
- Use import type for type-only imports
- Domain exports structured for selective importing

### Scripts, swaras, and what Googlebot sees

Names are stored as ITRANS and converted for display by `fromItrans(text, script)`
(`@rasika/core/utils`). Three rules, each of which cost real traffic before it was found:

- **Swara notation must never be transliterated.** `S R2 G2 M1 P D1 N2 S` is notation, not a
  word, and its letters collide with ITRANS consonant codes — `S` is the retroflex `ṣ`, `D` is
  `ḍ`. Running an arohanam through `fromItrans` rendered every raga's defining feature as
  `ṣ ṟ2 ġ2 ṃ1 P ḍ1 ṇ2 ṣ`. Use **`formatSwaras`**, which normalizes case and spacing and converts
  nothing. Raga pages ranking for "&lt;name&gt; arohanam avarohanam" were clicking at under 1%
  against 8.5% for the same pages on name queries.
- **The default display script is `roman`, and it has to stay that way.** Anonymous visitors and
  Googlebot carry no `script_preference` cookie, so `DEFAULT_DISPLAY_SCRIPT`
  (`sessions.server.ts`) is the script every indexed page is rendered in. IAST puts scholarly
  diacritics in every title and meta description. `roman` is IAST with the combining marks
  stripped, which is both how people spell these names when they search and what the URL slugs
  already contain. A new script added to `DISPLAY_SCRIPTS` must also be added to `SCRIPT_OPTIONS`
  in **both** `script-selector.tsx` and `header.tsx`, or the picker mislabels the current script.
- **The source scheme is `itrans_dravidian`, not `itrans`.** Plain ITRANS has no long `E`/`O`, so
  it left those capitals untouched and shipped `husEni` and `vEgavAhini` as display names.

**A meta description must name what is on the page, not what kind of page it is.** Every
generic template found so far was measurably costing clicks: the raga arohanam, the venue's
event list, the artist's instrument and lineage, the composition's lyrics. When adding a
detail page, put the fact the searcher came for into the description, and claim nothing the
record does not hold — the composition description promised "with lyrics" on records storing
none.

A janya raga carries its **parent's** mela number. Reporting `raga.melaNumber` bare said
"Melakarta 20" on a page whose own title read "Janya Raga" — two claims in one search result, the
wrong one being what an arohanam search is there to check. Branch on `parentRaga` first.

### Colour tokens and contrast

Every colour comes from the HSL variables in `app/globals.css`; hard-coded Tailwind palette classes (`text-amber-600`) are a bug, not a style choice. Two rules the tokens now enforce:

- **Light and dark are not the same value.** `--primary` is L35 in light and L53.7 in dark, `--destructive` is L30 and L50, `--warning` is L26 and L60 (it is mostly text, and the old light L50 read 1.88:1), and `--primary-foreground` is white in light but near-black in dark. A single value for both modes is what produced 2.97:1 links and 2.19:1 error text.
- **Hues stay on the brand.** Every surface token sits on hue 17. Two tokens once carried `-21`, which CSS normalises to 339 and renders rose.

`--primary` is also link text on cards and muted panels, not only on the page: at L40 it read 4.21:1 on `--card` across the raga list, and the test only checked the page. The test now asserts primary text on `--card` and `--muted` in both themes (and `--accent` in dark; light accent is a hover wash and reads 4.02:1). Links inside running text are underlined, because the rust against muted text is 1.31:1 and colour alone fails WCAG 1.4.1. The melakarta wheel takes its wedge colours from `--chakra-1`..`--chakra-12`, which skip violet (raga only). The QR print palette (`packages/qr/src/palette.ts`) still uses the old `#bc4110`; it is print, not screen.

`app/lib/contrast.test.ts` parses `globals.css` and asserts the real pairs against WCAG AA (4.5:1 for text, 3:1 for the focus ring), in both themes, plus that no hue is negative. Run it before committing a token change; `app/lib/contrast.ts` exports the maths so a candidate value can be checked first.

### Caching a public page (`Cache-Control`)

**Every signed-out page is cached at CloudFront for a week, and writes clear it.**
`applyDefaultCacheControl` (`~/lib/page-cache.ts`) runs in `entry.server.tsx` for documents and
for `.data` navigations, and gives any GET 200 whose route set no `Cache-Control` and no cookie
`public, max-age=0, s-maxage=604800, stale-while-revalidate=86400`, or `private, no-cache` when the
request carries `rasika_session`. Before it, nothing outside the artist routes was cacheable, and
crawlers ran ~850k Lambda invocations in ten days of Oct 2026 (web plus 2–3 tRPC calls a page).
It started at an hour, which barely helped: crawlers reach most pages about once, so the copy
expired before a second request.

It is safe only because of the cache policy in `infra/site.ts`. SST's own policy keys on no
cookie at all, which would serve one cached copy to signed-in readers and to every script and
theme choice. Ours keys on `rasika_session`, `theme` and `script_preference`, the only cookies
that change a page. **A new cookie that changes what a page renders must be added to that
whitelist**, or one reader's version is served to everyone. A request header is the same: no
loader may read `user-agent`, geo or language headers into the page.

**A page that shows concerts still to come must not take the week.** Without a clear, last night's
concert would stay under "Upcoming". Its loader sends `cacheConcertPage(request, hasUpcoming)`
(until midnight in India while a concert is ahead, else the week) or `cacheUntilMidnight`, and the
route exports `headers = forwardCacheControl`. The home, artist, venue, organiser, event, art form,
tag and festival list pages do this. Every other route sets nothing and gets the default.

**What clears it.** `invalidateSiteCache` (`@rasika/core/site-cache`) invalidates `/*`, never a
single URL: one composition shows on its raga's, its composer's and every list page. It never
throws; the week is the backstop. It is called from:

- **every successful tRPC mutation** (`middleware/site-cache.ts`, on the base procedure, so no
  procedure can skip it), except the `classes`, `concertLog` and `user` routers, which change no
  rasika.life page, and the calls in `PRIVATE_PATHS`. Poster uploads are there: they only make
  drafts, and in Dec 2026 they caused most of the clears. A new router whose writes are private
  belongs in `PRIVATE_ROUTERS`;
- **`VenueOrganiserEnrichCron`**, only when a run wrote something;
- **`pnpm cli reindex`**, which every data script ends with, and `pnpm cli clear-page-cache` for
  a hand edit that runs no reindex.

**Clears are spaced 5 minutes apart.** The whole cache was cleared 15 to 50 times a day in Dec
2026, mostly in editing sessions, and every clear made crawlers re-render pages that were still
fresh. Now `invalidateSiteCache` clears at once only when no clear ran in the last
`SITE_CLEAR_WINDOW_MS` (5 minutes). Otherwise it sets `dirtyAt` on one marker item
(`SITECACHE#all`), and `SiteCacheFlushCron` (every 5 minutes, prod, `infra/site-cache-flush.ts`)
clears once for all the held-back edits. So an edit shows at once after a quiet spell, and at most
about 10 minutes later during a run of edits. The CLI commands pass `{ force: true }` and clear at
once. If the marker cannot be written the call clears anyway; a clear that fails sets the mark
again. A job that must show its result at once passes `force`.

**Crawlers.** Most hits are assets: for pages alone the hit rate was about 15% in Dec 2026. The
misses are mostly crawlers walking
`/carnatic/compositions/*`. `lib/robots.ts` builds `robots.txt`: SEO scrapers are disallowed, AI
crawlers get `Crawl-delay: 10`, and the event filter links (`/events*?when=`, `free`, `sort`,
`view`, `cal`) are closed to all. A new filter in `listingHref` that can come first in the query
needs a line there too. `blockBadBots` (`infra/edge-security.ts`, a CloudFront Function,
free) answers 403 to the scrapers and 429 with `Retry-After` to half of the AI crawlers' requests
(`AI_THROTTLE_PERCENT`); a test keeps the two lists equal. Both lists are `lib/robots.ts` and
`edge-security.ts`: change them together. `getCompositionsByComposer` and `getCompositionsByRaga`
keep the first page for 5 minutes per Lambda instance (`shared/ttl-memo.ts`), since a crawler's next
page usually shares the composer and raga. `listUpcomingListings` keeps the whole concert list the
same way, with `siteClearVersion()` in its key, so a render after a clear never reuses the old list.

**Deploys change the cache key instead.** The viewer-request function sets `x-rasika-build` to a
value that changes every deploy, and the cache policy keys on it. SST only clears the cache when
the hashed assets change, so a loader-only change would otherwise keep serving week-old HTML.

**Not hooked, on purpose:** `ArtistDenormRebuildCron` rewrites every artist daily with no signal
of what changed, and clearing on it would cap the cache at a day. Its fixes are a safety net for
the inline paths, which are tRPC mutations and already clear. They reach signed-out readers on
the next clear or within the week. The Instagram scraper writes social posts, which no page
shows. **A new job that writes something a page shows must call `invalidateSiteCache`** and needs
`siteCachePermissions` and `siteCacheEnvironment` (`infra/site-cache.ts`).

The distribution id reaches functions through an SSM parameter (`/rasika/<stage>/web-distribution-id`),
because the site links tRPC and taking the id directly would be a cycle.

**Pages are compressed in the Lambda, not by CloudFront.** CloudFront compresses only a
response with a `Content-Length`, and SST's React handler streams every response chunked, so
every page went out raw (118 kB for /events) despite the cache policy enabling Brotli.
`compressResponse` (`~/lib/compress.server.ts`) runs in `entry.server.tsx` for documents and
`.data` navigations: Brotli quality 5, else gzip, flushed per chunk so streaming still works, and
always `Vary: Accept-Encoding`. The cache policy keys on the normalised encoding, so each variant
is cached apart.

**Access logs** for the site go to the `RasikaWebCdnLogs` bucket (prod only, 30 days). They are
the only record of paths and user agents; Lambda logs carry neither.

A route that must be fresher sets its own header, which is kept: the artist routes use
`publicPageCacheControl(request)` (`~/lib/auth.server`, 2 minutes), returned via
`data(payload, { headers })` and forwarded by the route's `headers` export.

### Importing from `@rasika/core` in web routes

**Never import from the bare `@rasika/core` entry in web route files.** The main entry re-exports everything including ElectroDB and AWS SDK, which use Node.js-only APIs (e.g. `util.promisify`). React Router v7 bundles the top-level imports of every route module for the client, so this crashes the browser.

Always use a subpath export instead:

| What you need | Import from |
|---|---|
| `SOCIAL_PLATFORM_LABELS`, `SocialPlatform`, `SocialLink` | `@rasika/core/domain/social-link` |
| `ROLE`, `PERMISSION` (auth roles) | `@rasika/core/auth` |
| Edit types/status | `@rasika/core/domain/edit/client` |
| Artist/Raga/Tala/etc. types & schemas | `@rasika/core/domain/[name]/client` |
| Concert log types | `@rasika/core/domain/concert-log/client` |
| `GURU_RELATIONSHIPS`, `GURU_RELATIONSHIP_LABELS`, `LINEAGE_RELATIONSHIPS`, `isGuruRelationship`, `CLAIM_SOURCES`, `Credential`, `Work`, `shownArtist`, `CITABLE_ARTIST_FIELDS` | `@rasika/core/domain/artist/client` |
| Pure utilities (completion score, `missingFields`) | `@rasika/core/shared/completion` (or relevant subpath) |
| Class schemas, enums, `programDisplayTitle`, `creditBalanceLabel`, `expectedCredits`, `checkRevokeLearnerAccess`, `normalizeInviteEmail` | `@rasika/core/domain/class-[name]/client` |
| `todayInTimeZone`, `dateInTimeZone`, `startOfDayInstant` | `@rasika/core/shared/timezone` |
| `fromItrans`, `transliterate`, `formatSwaras`, `TransliterationScheme` | `@rasika/core/utils` |
| `ragaExactKey`, `ragaVariantKey` | `@rasika/core/domain/raga/dedup` |
| `citySlug`, `canonicalCitySlug` | `@rasika/core/shared/city` |
| `shownRaga`, `numberReferences`, `findRelatives`, `validatePhrase`, `scalePositions` | `@rasika/core/domain/raga/client` |
| Source schemas, `SOURCE_KINDS` | `@rasika/core/domain/source/client` |

**A `client.ts` may take only types from `./entity`.** A value re-exported from an entity file
(`COMPOSITION_TYPES` was) drags ElectroDB and the AWS SDK into the browser: 106 kB gzipped on
two routes. Such constants live in a module with no imports (`composition-types.ts`,
`event-setlist/statuses.ts`); `domain/client-boundary.test.ts` fails if one comes back.

All available subpaths are listed in `packages/core/package.json` under `"exports"`. When adding a new browser-safe utility to core, add a dedicated subpath export there rather than relying on the main entry.

The only exception is `*.server.ts` files — React Router's convention excludes them from the client bundle, so they may safely import from `@rasika/core`.

## Area reference (`docs/claude/`)

Long, area-specific rules live in `docs/claude/`. **Read the file before changing code in that area.** The rules there were each written after a real bug; they are not optional.

| File | Read it for |
|---|---|
| `web-lib-utilities.md` | Any helper in `packages/web/app/lib/`: meta titles and descriptions, `event-time`, `form-fields`, `stale-slug-redirect`, `hub-lists`, `analytics.ts` (new GA4 events) |
| `structured-data.md` | JSON-LD payloads (`structured-data.ts`) and the "claim nothing the record does not hold" rules |
| `raga-data.md` | Raga citations (`shownRaga`), `isThinRaga`, `ssp-*` import, `dedup-ragas`, `research-batches`, `tala-cleanup` |
| `artist-data.md` | Artist guru/affiliation/historical rules, `ssp-people-*`, bio extraction, media kit, `enrich-artists`, artist research |
| `composition-data.md` | `lyrics-*` respelling pipeline, `source-*` imports (shivkumar, carnatic-circle), `notation` |
| `events-and-places.md` | `crawl-*`, event dates and `datePrecision`, event listings and city pages, WhatsApp digest, text card and share image, venue/organiser enrichment and `dedup-places` |
| `classes-and-talapettige.md` | `class-*` credit ledger, `packages/classes`, Talapettige |
| `venue-qr-follow.md` | QR codes, follow, `/q/:code`, digest and reminder email, web push, admin app, sabha dashboard, `/for-sabhas` |
| `admin-and-analytics.md` | Admin CSV export/import and `admin-clear-fields`, GA4 bot filter, `seed:content` |

Rules that apply everywhere and stay here: the nine Key Technical Patterns, "Scripts, swaras, and what Googlebot sees", "Colour tokens and contrast", "Caching a public page" and the core import table below.

## Development Workflow

1. Always run tests after changes: `pnpm test` in relevant package
2. Run `pnpm check` before committing to ensure code quality
3. For tRPC changes, test with `sst shell vitest run` to include proper environment
4. Type checking: Use `pnpm typecheck` to validate TypeScript without building

## Domain Implementation Pattern

When adding new domains to core package:

1. Create domain directory in `packages/core/src/domain/[name]/`
2. Implement in order: `entity.ts` (ElectroDB) → `schema.ts` (Zod) → `client.ts` (operations) → `index.ts`
3. Add tests in `index.test.ts` alongside implementation
4. Export from main package `index.ts` if needed
5. Add tRPC router in `packages/trpc/src/routers/[name].ts`
6. Register router in `packages/trpc/src/routers/index.ts`

For auth-gated mutations, use `protectedProcedure` (defined in `packages/trpc/src/trpc.ts`) — it throws `UNAUTHORIZED` if no session is present and narrows `ctx.user` to non-null inside the handler.

## Key Dependencies

- **SST v3**: Infrastructure and serverless deployment
- **DynamoDB**: Primary database with AWS SDK v3
- **ElectroDB**: Entity modeling layer over DynamoDB
- **tRPC**: Type-safe API layer
- **Zod**: Schema validation
- **KSUID**: Time-sortable unique IDs
- **Fuse.js**: Client-side fuzzy search (index stored in S3)
- **Vitest**: Testing framework
- **Biome**: Formatting and linting
- **React Router v7**: Frontend framework (in web package, using `@react-router/fs-routes`)
- **Sharp**: Image processing (in image-processor package)
