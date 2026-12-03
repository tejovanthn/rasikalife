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

### Poster-less events: text card and share image

An event with no poster shows a text card in the poster slot, and its share image is a generated card. Both are built from one pure function, `buildEventCardContent` (`@rasika/core/shared/event-card`): title (generic titles become the lead artist, then the venue), up to 4 artists with roles, `+N more`, date and time in the event's own zone, `venue, city`. An empty field is absent, never guessed.

- **Page**: `components/EventTextCard.tsx` is HTML (bordered card, labelled "Concert details"), not an image. The moderator "Replace Poster" uploader stays under it. Listing rows are unchanged.
- **Share image**: `/og/event/{id}` redirects to the og-image Lambda, which renders 1200x630 with `src/event-card.ts` (DejaVu Sans, which has the IAST diacritics; DESIGN.md dark tokens, AA checked in `event-card.test.ts`). S3 key `og-images/event/{id}-{hash of CARD_VERSION + card content}.jpg`, so an unchanged event costs one HEAD and a title, cast, time or venue edit gets a new key. The city comes from the venue record.
- **og:image order** (`eventOgImage`, `lib/og.ts`): `posterOgUrl`, `posterUrl`, festival poster, the text card, the generic `og-image.png`. Change `CARD_VERSION` in `card.ts` when the card's look changes.

- **packages/scraper**: Data scraping utilities
- **packages/classes**: React Router v7 PWA for Rasika Classes, deployed to `classes.rasika.life` as its own SST site
- **packages/talapettige**: Talapettige, a tanpura drone and Carnatic tala metronome. A static, prerendered React Router v7 PWA at `talapettige.rasika.life` that works offline
- **packages/admin**: React Router v7 app for moderators at `admin.rasika.life` (QR codes and batches; see "Venue QR Follow: admin")
- **packages/sabha**: React Router v7 dashboard for sabha and venue managers at `sabha.rasika.life` (see "Venue QR Follow: sabha dashboard")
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

### Web Package Utilities (`packages/web/app/lib/`)

- `generic-title.ts` — re-exports `isGenericTitle` from `@rasika/core/shared/generic-title` (moved so the og-image Lambda can use it). `isGenericTitle(title, artists?, artForm?)` detects uninformative event titles like "Carnatic Music Concert" or "Concert by Sri X" so the UI can substitute a more descriptive display name. Uses regex patterns plus artist/artForm matching.
- `artist-display.ts` — `artistTagline({instrument, city})` builds the "Vocal · Chennai" line the artist profile hero and `ArtistCard` both lead with. Trims both fields, drops blanks so no stray separator is emitted, capitalizes only the instrument, and returns `undefined` when neither is set so callers can fall back with `??`.
- `form-fields.ts` — `readClearableField` / `readOptionalInt` for resource-route actions. `readClearableField` keeps "not submitted" (`undefined`, preserve) apart from "submitted empty" (`''`, clear); `readOptionalInt` parses with `Number` rather than `parseInt` so `'12.7'` is rejected instead of silently read as 12, and a legitimate `0` survives. `readRepeatedRows(formData, {required, strings, numbers})` reads a variable-length list submitted as parallel repeated field names — rows correlate **by index**, so a row that renders must always emit every one of its inputs even when blank, and a row whose required field is empty is dropped.
- `affiliation-display.ts` — `affiliationPeriod({startYear, endYear, isCurrent})` renders "2017–present", "1998–2015", "since 2017" or `''`. Used by both the artist profile and the organiser page. `isCurrent` is stored apart from `endYear` because a blank end year alone cannot say whether a role is current or merely undated.
- `json-ld.ts` — `serializeJsonLd(data)` for anything going into `<script type="application/ld+json">`. Escapes `<` as `<`, because a `</script>` inside an entity-supplied URL would otherwise end the element and turn the rest of the payload into markup. Never use a bare `JSON.stringify` with `dangerouslySetInnerHTML`.
- `structured-data.ts` — every JSON-LD payload the site emits, as plain functions. See the section below.
- `event-contact.ts` — `resolveEventContact(eventContact, organiserContact)` decides whose contact details an event page shows. 515 of 739 events store no `contactInfo` at all, so the section simply did not render; the organiser record usually knows, having been seeded on approval. The fallback is **whole-block, not per-field** — a phone off this poster beside a website off the organiser's record is one list the reader cannot take apart, and they are entitled to know whether a number is "ring this about this concert" or "this is the sabha's office line". It returns a `source`, and the page says so. Nothing is copied onto the event record: the organiser is the canonical home, and a copy taken at approval goes stale the moment they change a number. The loader only fetches the organiser when the event states nothing, since otherwise the result is discarded.
- `listing-description.ts` — `eventListingDescription({name, events, preposition, fallback, location})` builds the meta description for a page that is really a listing (a venue, an organiser). It names the count and the next event rather than restating what kind of page it is: "Events and performances at X. Indian classical arts venue." took 196 impressions at position 9.8 for "chowdiah memorial hall events" and no clicks at all. Falls back to past events before the generic line, because a hall with only past concerts is still the right answer for that query.
- `listing-description.ts` also has `eventsIndexMeta({count, cities, city})` for `/events`: "Carnatic Concerts and Classical Music Events" plus the upcoming count and the three busiest cities. The old title, "Upcoming Events - Indian Classical Arts", held none of the searched words ("carnatic music" 22,200/month, "classical music concerts near me" 1,300) and the page sat at position 20. A `?city=` filter changes the title; the canonical stays `/events`.
- `listing-description.ts` also has `concertsMeta` for `/events/<city>` and its date pages and `decemberSeasonYear(city, dates)`. Only a Chennai page that lists a December concert gets the title "Carnatic Concerts in Chennai: December Season <year> Schedule" (no brand, to fit 60 characters); an empty Chennai keeps the plain title and `noindex`. `featured-cities.ts` — `featuredCityLinks(cities)`: Chennai and Bengaluru, linked from the `/events` sidebar even with no concert listed. `homeCityLinks(listings)` is the home page line: the featured cities first (always shown), then any other city with an upcoming concert, busiest first, from the same `upcomingListings` result that feeds the home page event rows (which now show each event's city). A city with none is not in the sitemap.
- `season-links.ts` + `components/SeasonLinks.tsx`: a compact block of plain links to `/events/chennai` and `/events/bengaluru`, on artist (under the upcoming concerts, or in the Events area when none), venue, organiser and raga pages. The page's own city comes first (`artist.city`, venue or organiser city, folded by `canonicalCitySlug`); a raga has none. From 1 Oct to 15 Jan (India time) the Chennai link reads "Chennai December Season <year> concerts", the year computed by `chennaiSeasonYear(now)` (1 to 15 Jan still names the season that began in December). No query: the cities are fixed. `bareCityRedirect`: `/chennai` and `/bengaluru` (`routes/chennai.tsx`, `bengaluru.tsx`) 301 to the concert pages; `/chennai/concerts` still goes through `$city.concerts`.
- `stale-slug-redirect.ts` — `staleSlugRedirect(request, canonicalPath)`. A detail page and its subpages answered 200 at any slug ending in the id, so Google indexed old names (`k%C4%81pi-...`) beside the canonical. Each loader passes the same `generate<Type>Url(storedName, id)` its canonical tag uses, so the target always equals the canonical. It runs after the merge redirect, for ragas, compositions, artists (index, events, compositions, gallery), talas (and their compositions), organisers, venues, events and festivals. It compares the slug decoded and in NFC, keeps the sub-path and query, drops `.data` and `_routes`, never redirects a non-GET/HEAD request, and sends `Cache-Control: public, max-age=0, s-maxage=60` so a browser cannot keep a redirect that a later rename reverses. Edit routes are not touched. Tests cover loops with odd names (`( ) ! ~ , . ' %`, NFD, empty). To revert it alone, revert the commit "Redirect an old slug to the current one with a 301".
- `html-stream.server.ts` — `createHtmlStream()` sits between React's `pipe` and the response in `entry.server.tsx` and drops NUL bytes. React 18.3.1 sends a whole 2,048-byte buffer when a multi-byte character does not fit at the end, so the unused byte goes out as NUL. The stored data is clean. Its test fails if a React upgrade fixes this; then remove it.
- `raga-description.ts` — `OFFER_LED_RAGA_IDS`: 10 ragas get an offer-led description in place of the scale (`docs/seo/raga-description-experiment-2026-11.md`, check on 2026-12-24).
- `/sitemap.xml` lists an alphabet child sitemap (artists, compositions, ragas, venues, organisers) only when `search.sitemapLetters` says it holds an indexable page. That reads the cached search index, no database scan; if the call fails the index lists every letter. The events and festivals month sitemaps are still listed for a 24-month window, because knowing which months are empty needs a query per month. Empty ones answer 404 (Search Console flags them).
- The artist description (`artistMetaDescription`) names the next concert (date, venue, city) and the count, within 155 characters; the count reads "4+" when the loader's limit of 4 is reached.
- `hub-lists.ts` — builders for the list pages behind the 2026-11 keyword research (`docs/seo/keyword-research-2026-11.md`). `melakartaRows(MELAKARTA_LINKS)` gives the 72 rows (number, name, chakra, arohanam, record id) for `/carnatic/ragas/melakarta`; `groupJanyaByParent(rows, links)` groups `raga.janyaList` under the 72 parents for `/carnatic/ragas/janya` (a parent outside the 72 is dropped); `varnamListMeta`, `janyaListMeta`, `melakartaListMeta` and `composerCompositionsMeta` build the titles. `/carnatic/compositions/varnams` reads `composition.byType` (a filtered scan of the list index, no GSI, so keep it behind the page cache). A composer's page is `/artists/<slug>/compositions`, titled "<Name> Compositions and Lyrics", `noindex` when empty; the artist page's "View all compositions" link used to point at a `/carnatic/artists/...` URL that does not exist. The three new list pages are in `sitemap-static.xml`; composer pages are not (they would need the list of composers that have compositions).
- `raga-description.ts` — `ragaMetaDescription` and `ragaMetaTitle`. The title leads with "<Name> Raga", the form these pages are found by ("bindumalini raga", "rasika ranjani ragam"), then names only what the page shows: "Arohanam, Avarohanam" when the scale is stored, "Compositions" when any are listed, and the melakarta number for a melakarta only. It must fit 60 characters, so detail and the brand are dropped first, never the name. The description drops whole trailing sentences past 155 characters, and when no performance is logged it names two listed compositions. Composition titles reach it converted with `fromItrans`; the page cards still use the raw title for their links.
- `raga-description.ts` also takes `compositionCount` (the page total, "12 compositions, including A and B") and puts "(Janya of <parent>)" in a janya's title when it fits in 60 characters.
- `composition-meta.ts` — `compositionMeta` builds a composition's title and description: "<Title> Lyrics – <Composer> | <Raga> Raga" (tala added if it fits, a long song title is shortened before the composer). "Lyrics" only when lyrics are stored. The description names the composition language and the display scripts the lyrics can be shown in (Roman, Devanagari, Tamil, Telugu, Kannada), for "in tamil" / "in telugu" queries; "with meaning" only when `meaning` is stored. `artistEventsMeta` builds `/artists/<slug>/events`: "<Name> Upcoming Concerts <year>", the year taken from the first upcoming event, not the clock. With no upcoming event it says "Concerts and Events" instead.
- `error-content.ts` — `errorContent(error)` is the root `ErrorBoundary`'s copy. 404 and 410 (a merged raga or composition) read "We could not find this page" with links to Concerts, Ragas, Compositions, Artists and Home; any other failure says "Something went wrong" with Try again. It never prints `error.message`, `statusText` or a status code. The boundary has no header or footer, because it renders its own `<html>` and the header needs the root loader's contexts.
- Organiser page order (`routes/organisers.$organiserid.tsx`, guarded by `lib/organiser-page-order.test.ts`): header, contact lines, Events (with the season links), then About, Primary Venue, Focus Areas, Social Links and Artists.
- `artist-events.ts` — `artistEventRow(junctionRow, meta)` turns one of an artist's events into the shared `EventList` row (time, venue, city, zone). The artist loader returns `eventMetaById` (venue, city, zone, poster, read back with `event.byIds`) because the `EventArtist` junction copies only title and start time. The artist's own role shows under the row (`RoleLine`), outside the link.
- `artist-display.ts` — `artistMetaDescription(artist)` builds an artist's description from instrument, city, lineage and upcoming concerts. For an `isHistorical` artist it uses the life span, birthplace and mudra instead, and no concert line. It replaced one sentence shared by all 1,111 artists that called every one of them "renowned" — the inflation `GURU_RELATIONSHIPS` exists to prevent, applied site-wide. The lineage clause counts only `primary`, `advanced` and unclassified gurus; a workshop teacher must never be rendered as "disciple of". `artistMetaTitle(artist)` is the matching `<title>`: name plus instrument ("Savita Vasu – Vocal | Concerts & Repertoire – Rasika.life"), because "X - Artist" ranked #2 for the name and still took only 6% of clicks — the instrument is what tells a searcher it is the right person.
- `composition-card-view.ts` — `compositionCardView(c, script)`: every loader that feeds `CompositionCard` maps through it, so the title and the raga and tala badge names are transliterated once, and `linkTitle` keeps the stored title for the slug (the composition page's canonical is built from the stored title). Before it, six callers passed stored ITRANS straight through and the home page showed "ArUrAn2 pADiya". The home page shows "Popular artists" from `artist.browse({sort: 'popular'})`; it has no compositions section, because nothing ranks compositions site-wide and `list({limit})` is alphabet order.
- `utils.ts` — `titleCaseName(name)` capitalizes every word of an **entity name** for display. Stored names are lowercase ITRANS, so a raga arrives as `darbari kanada` once transliterated and `capitalize` alone leaves the second word bare. Names only; never run it over lyrics or prose.
- `event-time.ts` — `formatEventTime`, `eventDateKey`, `groupByEventDate`, `formatDayLabel`. **Every event time and day is read in the event's own `timezone`, never the runtime's.** The SSR Lambda runs in UTC, so a bare `toLocaleTimeString` printed "12:30 pm" for a 6:00 pm concert, and `startDateTime.slice(0, 10)` put a late concert on the wrong day. Render times with `components/events/event-time.tsx`: it names the zone (`zoneLabel`: IST, PDT, `GMT+8`) when the concert is outside India, and, after hydration, when the reader's own zone differs, so the server HTML and first client render still match.
- `event-filters.ts` — the listing filters (`resolveDateRange` for `today`/`weekend`/`week`/a month/a day, `filterEvents`, `dayCounts`, `monthGrid`) and `listingHref`, the one builder of every listing URL. See "Event listings" below.
- `whatsapp-digest.ts` — `formatWhatsAppDigest(events, opts)`: a listing as WhatsApp text. Stored fields only; `*_~` are stripped from stored text before it is wrapped in bold.
- `distance.ts` — `distanceKm`, `formatDistance` ("≈ 6 km", never a decimal a PIN centroid cannot back).
- `submitted-events.ts` — what `/events/new/submitted` shows after the verify step's Submit. `partitionSubmitted` splits the events named in the URL into live (approved) and waiting (submitted), and shows a viewer only events they created, since the ids arrive in a query string. Only live events get a link and WhatsApp text (`submittedDigestOptions`, campaign `submit_share`): `event.get` returns approved events only, so a link to one still in review is a dead page. The way in is "List your event" in the header's More menu (`lib/nav-links.ts`: Concerts is the first top-level link; the active link is bold, not filled), on `/events` (shown signed out too) and on every venue and organiser page (`components/events/list-event-prompt.tsx`); `requireUser` keeps the query string through sign-in, so `/events/new?festivalId=` survives it.
- `my-events.ts` — `/my-events`, every event a user added (`event.mine` over `byCreator`), grouped by `groupMyEvents`. Unfinished drafts link back to the verify step one poster at a time (`draftBatches`), so an abandoned upload can be finished; a rejected event shows its `moderatorNote`.
- `verify-checks.ts` — `fieldsToCheck(draft)`, the verify step's "Please check" list. The extractor returns **one** `extractionConfidence` per poster, so nothing here claims a per-field confidence. It flags only what the draft can back: an empty field, a date already past (the extractor supplies a year when a poster prints none), a venue, organiser or performer that matched nothing and would be created, and a poster scored below 0.6.

**Duplicates on the verify step** (`core/src/domain/event/duplicates.ts`, `event.nearDuplicates`): each draft with a resolved venue is checked against approved and submitted events at that venue within three hours, and the submitter may leave a match out. `byVenue` is read over whole days and compared as instants, because stored times carry their own offsets and string order is not time order. That three-hour check only warns.

**The blocking duplicate rule** (`findLikelyDuplicates`, pure, tested with the Chowdiah pair in `event/__fixtures__/chowdiah-pair.ts`): same venue, start within 30 minutes, and (a shared billed artist by id or normalised name, OR one title contains the other's main artist, OR either side names no artist). It ignores the event itself, soft-deleted and merged rows, drafts and rejected rows, and any id in either side's `notDuplicateOf`. It blocks in two places, both through `trpc/src/event-duplicates.ts`: `event.submitVerified` (venues for the whole batch are resolved first, so a venue matched at submit is covered, and the refusal comes before any write) and `event.approveEvent` (a `submitted` event only; an approved one is an idempotent retry). Both throw CONFLICT with code `EVENT_LIKELY_DUPLICATE` unless the caller passes `notDuplicateOf: [ids]` for every match. The answer is stored on the event (`Event.notDuplicateOf`, `acknowledgeNotDuplicate`) so nobody is asked twice. `crawl-apply` and `createPerformance` call core directly and are not covered; the crawl has its own check. The verify page defaults a likely match to "This is the same event → skip it"; "Different event → keep" sends the acknowledgement. The moderator queue (`event.listSubmittedEvents` adds `likelyDuplicates`) shows "Possible duplicate of <link>"; Approve stays disabled until "Different event" is ticked, and "Merge into…" calls `event.merge`.

**Merging events** (`Event.mergeEvent(loserId, keeperId)`): moves the cast junctions, RSVPs and concert logs (rows are written under the keeper and removed from the loser; counters follow what moved; a user with a row on both keeps the keeper's), moves setlists, fills the keeper's blank fields from the loser (`eventMergeFillPatch`, blanks only: never title, time, venue, `entryType`), then soft-deletes the loser with `mergedIntoId`. `events.$eventid` answers 301 to the keeper. Refused: into itself, a merged or deleted side, and a live loser into a keeper that is not approved. There is no automatic undo.

**Festivals**: `Festival.findSimilarFestivalsFor` (name by the place-dedup keys plus word containment, so a name that grew between posters still matches; dates must overlap) feeds `event.similarFestivals`. The verify review step offers "Add these events to it", which sends `intoFestivalId` to `submitVerified` and retires the draft festival (`retireDraftFestival`). `Festival.mergeFestival(loserId, keeperId)` re-points every event (`patch`, so the `byFestival` key is recomputed; rule 7), fills the keeper's blanks, widens its dates, and soft-deletes the loser with `mergedIntoId`; `festivals.$festivalid` answers 301. Festival lists skip a row with `deletedAt`. Festival matching is offered, never blocking.

**Sweeping existing duplicates** (`pnpm cli event-duplicates`, two steps, the `dedup-places` shape): `--out <csv> [--from <date>]` reads upcoming approved and submitted events and festivals and writes only the CSV (suggested keeper: approved, then more artists, poster, older; `decision` empty). `--apply --file <csv> [--dry-run]` merges the rows marked `merge` (festivals first), writes `<csv>.applied.json` (or `.dry-run.json`) after each merge, and then you reindex. Dry run first; production is `pnpm prod-cli`. Nothing merges without a person writing `merge`; nothing is deleted.

**The approval email** (`packages/trpc/src/event-approved-email.ts`, template `packages/email/emails/event-approved.tsx`) goes out from `event.approveEvent` only, never for a moderator's own event, and never throws. It links the event id-only (`/events/<id>`, which the route accepts) so the slug is not copied out of web. It sends as "Rasika.life" from `noreply@mail.rasika.life`, the one transactional identity every Rasika product shares under its own display name, which is the line `infra/email.ts` draws. `SITE_URL` gives the links the stage's domain.
- `raga-page.ts` — `ragaPageModel(shownRaga)`: which raga sections hold cited data, where the one WhatsApp request for help goes, the numbered references in page order, and swara sets resolved to the raga's own variants. `help-request.ts` builds that request's `wa.me` link.
- `analytics.ts` — `AnalyticsEvent` and `trackEvent(name, params)`. Every GA4 event name lives in that constant rather than as a string literal at the call site. Adding one means adding it there, wiring the call, and then **marking it a key event in the GA4 console** — the SDK cannot do that, and an unmarked event is collected but not counted as a conversion. Event *parameters* likewise need registering as custom dimensions before they can be reported on; the property has none today.

### Structured data (JSON-LD)

Every payload is built by a plain function in `app/lib/structured-data.ts`;
`components/structured-data.tsx` only serialises them. Nothing builds a payload inline — vitest
runs `app/**/*.test.ts` in a node environment, so a payload assembled inside a component cannot
be asserted on, and what these emit is a public claim about a real person, hall or organisation.
`structured-data.test.ts` round-trips every assertion through `serializeJsonLd`, which is what
catches an `undefined` inside an array (it survives in memory and arrives as `null`).

| Page | Type |
|---|---|
| Artist | `Person`, or `MusicGroup` when `isGroup` |
| Composition | `MusicComposition`, `about` → the raga and tala pages |
| Raga, tala | `DefinedTerm` in a `DefinedTermSet` — nobody authored Kalyani |
| Event | `MusicEvent` + `BreadcrumbList` |
| Festival | `Festival`, with its programme as `subEvent` |
| Venue | `PerformingArtsTheater` or `Place`, with `Place.event` |
| Organiser | `Organization`, `NGO` or `CollegeOrUniversity` |
| Event listings | `ItemList` of `MusicEvent` |

Rules that are load-bearing, each written after finding the opposite shipped:

- **Claim nothing the record does not hold.** The same rule as the meta descriptions, and it had
  already been broken here: every artist's JSON-LD carried "Renowned classical musician in Indian
  classical music" — the inflation `GURU_RELATIONSHIPS` exists to prevent, asserted of all 1,111
  of them — plus a constant `knowsAbout` naming Carnatic music on Bharatanatyam dancers. Both now
  read from the record or are absent. Likewise gone: a composition's `inAlbum` naming a
  "&lt;raga&gt; Raga Collection" that exists nowhere, and its `datePublished` set to `createdAt`,
  which dated a nineteenth-century kriti to this year.
- **An absent field is `undefined`, and an empty list is absent too.** `JSON.stringify` drops
  `undefined` keys, but an `undefined` *inside an array* becomes `null` — so every list goes
  through `list()`. `award: []` is not "no award", it reads as "we checked and there are none".
- **A type is read from an explicit stored word, never defaulted.** `PerformingArtsTheater` is a
  `LocalBusiness` and says this address and phone belong to something trading as a theatre: true
  of an auditorium and a sabha hall, false of a temple hall, a terrace or a university building,
  which all stay `Place`. Same for organisers: only `ngo` and `university` have exact
  counterparts; `HinduTemple` is a *building*, and this record is the body that programmes the
  concerts. One consequence — `email` is an `Organization` property, so a plain `Place` may not
  carry one (`venueTakesEmail`).
- **A location needs an address.** Google's Event rich result requires `location.address`, and
  the event page shipped a `Place` carrying only a name, so every concert was ineligible. The
  event loader therefore returns the venue address twice: joined for the calendar links, and in
  parts for here. A venue page states its address once and every nested event points back at it
  by `@id`.
- **A janya raga gets no `termCode`.** It stores its *parent's* mela number, so publishing it
  would number the raga among the 72 — the same wrong claim the meta description was fixed for.
- **A festival's `location` is claimed only when every concert agrees on it**
  (`festivalLocationName`). A city-wide festival has no one hall, and naming the first would put
  the wrong one in a search result.
- **Offers never fall through to zero.** A ticketed event with no prices filled in gets no
  `offers` at all; a zero offer would print "Free" beside it in a search result.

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

### Raga sources: a fact shows only when it is cited

Plan: `docs/plans/261027-01-raga-depth.md`. Rules in `domain/raga/sourced.ts` (pure, re-exported
from `raga/client`).

- **`shownRaga(raga)` is what the page, the meta description and the JSON-LD read**, never the
  record. A field renders only when `citations` holds an entry for it. The exception is
  `LEGACY_FIELDS` (description, scale, alternate scales, parent), which stay visible uncited
  (owner, 2026-10-27): the research ingest had dropped every worker's sources, and hiding them
  would empty ~1,200 ranking pages. Rasa, time of day and season are *not* legacy. They are
  where schools disagree, and Bhairavi's uncited "Universal" against SSP's "evening" is why.
- **`citations` is a list on the raga**: `{field, sourceSlug, locator, confidence?, tradition?,
  note?}`. `tradition` says whose reading it is and the page prints it. Clearing a field takes
  its citations with it (`pruneCitations`, applied in `updateRaga`). A merge that copies a field
  copies its citations (`mergeFillPatch`), or the copied value would arrive hidden.
- **Citations are a moderator's to set.** `raga.create`/`raga.update` refuse them from anyone
  else: the field that makes a claim look sourced must not be supplied by whoever made it.
- **`source` is its own domain, keyed by slug** (`ssp-1963-tamil`, `web-karnatik-com`), not a
  KSUID, so a citation is readable in a CSV. The slug is rasika-books' `book_id` for a book that
  went through that pipeline. The admin CSV domain `source` upserts by slug. The raga import
  refuses a citation to a slug that does not exist, so **import the source sheet first**.
- **New raga fields**: `prayogas` (`{notation, label?, gamaka?}`, up to 50; the page shows the first 8 and the rest under "Show more"),
  `slokas` (`{text, author?}`, up to 5; the verse in IAST as the source prints it, never run through
  `fromItrans` or `formatSwaras`; cited-only, and never in JSON-LD), `jivaSwaras`, `nyasaSwaras`,
  `grahaSwaras`, `anyaSwaras`, `scaleType`, `isBhashanga`, `movement` (our own plain words, never a
  source's sentences) and `keyCompositionIds`. Phrases go through `validatePhrase`
  (`domain/raga/notation.ts`): octave dot `N2.`, upper `S'`, karvai `G2:2`, pause `,`. Swara sets
  may be bare letters (SSP writes "ri, ga, ma, ni"); the page resolves each to the raga's own
  variant (`resolveVariant`) and leaves it bare when the scale uses two.
- **A citation can mark one `alternateScales` entry.** When its `note` equals an entry string, the
  footnote and the tradition sit beside that entry only. A citation with no matching note stays a
  field-level footnote. Uncited entries still show (legacy field). Logic: `lib/raga-page.ts`.
- **Two citations on one field both print.** A reference is one per (source, locator, tradition,
  note), so two traditions on one page never merge into the first. The references list shows each
  tradition and note. The tradition is named beside the fact only when all citations agree.
- **`research-ingest` now keeps sources.** Each URL becomes a citation on the field it filled,
  under `web-<host>`, and the cited sites are written to `<out>.sources.csv` for import first.
- **Where a section has nothing cited, the page asks for help** (`lib/help-request.ts`): one
  WhatsApp request per page, for the first empty section of How it moves, Learn it from and
  Character, drawn once after the compositions and relatives (never above them). The number lives in `HELP_WHATSAPP_NUMBER` only. The click fires
  `raga_help_request`; mark it a key event in GA4.
- **Raga page lists** (`lib/raga-page-view.ts`): `relativesView` drops the raga's own parent and
  collapses relatives with identical note changes; `janyaParentName` puts the parent record's name in
  the "Janya ragas of" heading (the fixed `MELAKARTA_NAMES` table is the fallback);
  `topCompositionsView` adds a transliterated `display` for "Performed at concerts" and keeps the
  raw `title` for the link.
- **Relatives** (`domain/raga/relatives.ts`): ragas whose scales differ by at most two notes, from
  the search index (raga documents carry `arohanam`, `avarohanam`, and `popularity` = search
  volume). A line that uses two variants of one letter takes no part, since it is no simple
  substitution.
- **A raga's compositions are ranked**, not listed in junction order: the sourced
  `keyCompositionIds` first, then `searchVolume`, then lyrics present
  (`getRankedCompositionsByRaga`, which reads every junction row; a raga holds at most a few
  hundred).

**Search volume** (`shared/search-keywords.ts`): `pnpm cli search-volume-keywords --domain
<composition|raga> --out kw.csv`, then upload the `keyword` column to Keyword Planner's "Get
search volume and forecasts" (India, 10,000 phrases an upload) and download each result, then
`search-volume-import --domain <d> --keywords kw.csv --volumes dl1.csv dl2.csv [--dry-run]`,
then reindex. The download is read as is (UTF-16, tabs, title lines); a range such as
"1K – 10K", which an account without ad spend gets, counts as its lower bound. Not through the
planner tool in a Claude session: it returns twelve months of history per phrase. Each name is
asked in several spellings and the **highest** wins, never the sum (Google merges close
variants). Spelling decides the number: "chintaya ma" had none and "chintayama" is what people
type, so the typed spelling is read from IAST (ś/ṣ → sh, c → ch, ṛ → ri), and a raga's
bracketed alias is asked as a name of its own.
The import refuses a volumes file that answers under 90% of the phrases, because a
half-finished run would write 0 over everything it never asked about.

### Importing SSP into ragas (`ssp-*`)

Facts and swara phrases from the 2008 English edition of Sangita Sampradaya Pradarshini, read from
`~/codes/rasika-books` (`--books-dir` to change). Plan: `docs/plans/261103-01-ssp-import.md`. The
rules are in `domain/raga/ssp.ts` (patch), `ssp-match.ts` (matching) and `ssp-apply.ts` (citation
merge, undo plan); all pure and tested. `packages/scripts/src/sspImport.ts` only reads, prints and
writes.

Order:
1. Import the `source` sheet first. `ssp-apply` stops if `ssp-2008-english` does not exist; a
   dry run only warns, so it can preview before the sheet is in.
2. `ssp-match --out ssp-ragas.csv`: one row per SSP record (191). `decision` is pre-filled `apply`
   only for an exact name match with one candidate and no flag; `skip` for no match; blank for
   everything else. Read the `flags`, `would_set` and `held` columns.
3. `ssp-apply --file ssp-ragas.csv --user <id> --only melas --dry-run`, then without `--dry-run`,
   then `--only janyas`. Reindex after.
4. `ssp-undo --manifest <file>.applied-<time>.json [--only id,id] [--dry-run]`.

Rules:
- **Exact matches only in the first run.** Variant rows stay blank. A raga is never created.
- **Held rows**: two SSP records on one stored raga (`duplicate-target`; mukhāri 1.1 and 20.14),
  a mela number that disagrees (`mela-mismatch`), more than one stored match. Apply checks the
  mela number and duplicate targets again at run time and holds the row.
- **The stored raga is read again at apply time**, and the patch is built against it. SSP fills
  an empty or uncited field only. New citations are merged onto stored ones on field, source,
  locator, tradition and note; a stored citation is never dropped.
- **A phrase SSP says to avoid is held, never listed as a prayoga.** The page shows a label only
  as muted text after the phrase, so it would teach exactly what the source rules out.
- **A record with no `kind`** takes it from its section number (`sspKind`: `45.1` is a janya).
- **Held items inside a raga** (uncertain variants, text-versus-image conflicts, refused phrases)
  go to `<csv>.held-<time>.csv` with the run's notes. They are not written.
- **The manifest** (`<csv>.applied-<time>.json`, or `.dry-run-<time>.json`) lists each field's
  before and after and the citations added. It is saved after every raga.
- **Undo restores a field only while it still equals what the import wrote.** A field edited
  since is left and reported. A field that was empty before is removed with `.remove()` (rule 8),
  through `applyRagaFieldPlan`. Exactly the added citations are removed. An undone entry is marked
  and a rerun does nothing.
- Apply calls `updateRaga` in core, so `pruneCitations` runs. The moderator-only check on
  citations is in the tRPC router, not in core, so the CLI is not blocked by it.

### Importing SSP people (`ssp-people-*`)

The people of the same book: composers named in Vols 1–4 and the subjects of the Vol 5
biographies (130 in the first join; the owner expected 100–120). Rulers who composed nothing,
deities, places, the British royals and people named only in passing are skipped, and the skip
list with its reasons is printed by the match run. The rules are in `domain/artist/ssp-people.ts`
(join, scope, facts), `ssp-match.ts` (matching) and `ssp-people-apply.ts` (patch, citations,
undo plan); all pure and tested. `packages/scripts/src/sspPeople.ts` only reads, prints and
writes. It follows the `ssp-*` raga import above.

Order:
1. Import the `source` sheet first, as for ragas. A dry run only warns.
2. `ssp-people-match --out ssp-people.csv`: one row per person. `decision` is pre-filled
   `attach` only for an exact name match with one candidate and no flag, and `create` for a
   composer with no match (and for a major one, 15 or more compositions, whose only candidate
   shares a first name). Everything else is blank. Read `flags`, `all_candidates` and `held`.
   Edit `new_name` to change the name a new record gets, or `candidate_id` to pick another record.
3. `ssp-people-apply --file ssp-people.csv --user <id> --dry-run`, then without `--dry-run`.
   Reindex after.
4. `ssp-people-undo --manifest <file>.applied-<time>.json [--only id,id] [--dry-run]`.

Rules:
- **A person is created only when a person marks `create`.** The owner's call (2026-11-03): make
  the composers, merge by hand later. Apply checks again at run time: a name already taken, or a
  matching record that the review file did not list, holds the row. Two `attach` rows on one
  artist hold both.
- **Matching folds spelling and ignores the lineage word.** `Muttusvāmi`, `Muddusvāmi` and
  `Muttuswaamee` meet; `Dīkṣita` meets `Dikshitar`; `Vēṅkaṭamakhi` meets `Vēṅkaṭamakhin`. A
  `Dīkṣita` alone is not a match, and one name must hold the other. A stored record named only
  `Dikshitar` is never a candidate. Folding drops `y` and `h`, so a second, lighter test keeps
  `Nannayya` from `Nayana`. Candidates rank by compositions held.
- **People are joined across volumes by name key, SSP's own `possible_same_person` rows, and a
  variant that names exactly one other person.** A name with a bracketed qualifier ("Muddusvāmi
  (son of Subbarāma Dīkṣita)") is its own person. `VC §` markers are not qualifiers of that kind.
  The two Eṭṭēndra rulers join on an identical key only, and three pairs SSP flagged are kept
  apart by name. The Muddu Vēṅkaṭamakhi stays apart from Vēṅkaṭamakhi.
- **Facts are short values, each with a citation** `{field, ssp-2008-english, 'Vol. 5, p. 19'}`
  (printed page, from the page manifest). The importer reads only absolute years, places, mudra,
  guru names, work titles and name variants. A relative date, an English sentence, caste or
  community, and a lyric are never read. `works` keeps a value only if it reads as a title. A
  `śaka` year goes in the citation `note`.
- **Names.** A new record's `name` is the searched spelling (`searchedSpelling`: Subbarama
  Dikshitar, Venkatamakhi), and the IAST goes to `alternateNames`. A matched record keeps its
  own name and gains the IAST as an alternate. The suggestion is a guess; the reviewer edits it.
- **Gurus** come from `disciple_of`, `guru_of` and `initiated_by`. The relationship is left
  unset, except mantra initiation, which is `spiritual`. A guru that is in the import gets its
  artist id, found after the creates (a second pass fills it). Other gurus stay as names.
- **Attach fills only what is empty.** A stored year, place or mudra that differs is held and
  never replaced. `gurus`, `works` and `alternateNames` merge by name onto the stored rows and
  keep every stored row and key. `isHistorical` is set, so the cited-only rule then applies to
  that record. Citations merge as for ragas.
- **Undo** restores a scalar only while it still equals what the import wrote, takes out exactly
  the list rows and citations it added, and soft-deletes a created artist only if no composition,
  event or other artist's guru row names it. `isHistorical` is set back to `false`, since it is
  not clearable.
- The scripts check each payload against the artist schema and hold the row if a field is not in
  it, rather than writing a patch the schema would drop.

### GA4 bot traffic: `traffic_type = suspected_bot`

GA4 "Direct" was about 90% bots: Chrome on Windows, screen 1280x1200, Singapore timezone, 0.2 second sessions, bursts of 100 to 600 a day. The edge cannot see screen size, so `packages/web/app/lib/bot-fingerprint.ts` matches in the browser: `isSuspectedBot` is true only for screen 1280x1200 **and** `Intl` timezone `Asia/Singapore`. `firebase.ts` then calls `initializeAnalytics(app, { config: { traffic_type: 'suspected_bot' } })` in place of `getAnalytics(app)`, so the parameter is on the gtag config before the first `page_view`. Nobody is blocked and nobody else's setup changes. `navigator.webdriver` browsers are still dropped earlier (`isAutomatedBrowser`).

The tag only labels the sessions. The owner then excludes them in GA4, in this order:
1. Admin → Data collection and modification → **Data filters** → Create filter → **Internal traffic**. (Not "Define internal traffic" under Data streams → Configure tag settings: that rule matches by IP and sets `traffic_type = internal`. Our tag sets the same parameter by fingerprint, so the filter can use it with a different value.)
2. Name it "Suspected bot". Set **Internal traffic parameter value** to `suspected_bot`. Operation: Exclude.
3. Filter state: **Testing**. Test-state data is kept and labelled in the "Test data filter name" dimension. Compare it in Explore for a few days against the Direct bursts.
4. When the match looks right, set the state to **Active**. Active filtering drops those events for good and cannot be undone for past data.

The rule is a guess from observed bots. If a real visitor in Singapore on a 1280x1200 display shows up in the Testing data, loosen nothing: tighten `isSuspectedBot`. Remove the tag when the bursts stop.

### Thin raga pages: `noindex`, decided from the record

`isThinRaga` (`@rasika/core/domain/raga/client`, pure) marks a raga page thin when it has no
scale (arohanam, avarohanam or an alternate scale), no description, no composition and no logged
performance. The raga page emits `robots: noindex, follow` for it at request time, and the search
indexer sets `SearchDocument.noindex`, which the sitemap skips, so the two cannot disagree for
longer than one reindex. A page leaves the rule the moment any of those fields is filled.

The rule came from Search Console (90 days to 2026-10-09), not from a guess. "No scale and no
composition" caught 60 of 1,526 pages, but 17 of them carry a description and those are the
ones that rank (Mishra Yaman: 400 impressions, 15 clicks). With the description excluded, 43
pages remain, and together they took 48 impressions and 1 click. The owner chose to keep any
page that is shown in results, so the 20 of those 43 with any impression sit in
`KEEP_INDEXED_RAGA_IDS` (`packages/core/src/domain/raga/thin.ts`), which `isThinRaga` checks
first. Only the 23 with no impressions get `noindex`. Refresh that list from Search Console; do
not hand-pick entries. A parent raga alone does not
save a page: it is one line the parent's own page already shows. `transformRagaToDocument`
only marks `noindex` when given a composition count, so a caller without the whole corpus
cannot drop a page from the sitemap by accident.

### Colour tokens and contrast

Every colour comes from the HSL variables in `app/globals.css`; hard-coded Tailwind palette classes (`text-amber-600`) are a bug, not a style choice. Two rules the tokens now enforce:

- **Light and dark are not the same value.** `--primary` is L35 in light and L53.7 in dark, `--destructive` is L30 and L50, `--warning` is L26 and L60 (it is mostly text, and the old light L50 read 1.88:1), and `--primary-foreground` is white in light but near-black in dark. A single value for both modes is what produced 2.97:1 links and 2.19:1 error text.
- **Hues stay on the brand.** Every surface token sits on hue 17. Two tokens once carried `-21`, which CSS normalises to 339 and renders rose.

`--primary` is also link text on cards and muted panels, not only on the page: at L40 it read 4.21:1 on `--card` across the raga list, and the test only checked the page. The test now asserts primary text on `--card` and `--muted` in both themes (and `--accent` in dark; light accent is a hover wash and reads 4.02:1). Links inside running text are underlined, because the rust against muted text is 1.31:1 and colour alone fails WCAG 1.4.1. The melakarta wheel takes its wedge colours from `--chakra-1`..`--chakra-12`, which skip violet (raga only). The QR print palette (`packages/qr/src/palette.ts`) still uses the old `#bc4110`; it is print, not screen.

`app/lib/contrast.test.ts` parses `globals.css` and asserts the real pairs against WCAG AA (4.5:1 for text, 3:1 for the focus ring), in both themes, plus that no hue is negative. Run it before committing a token change; `app/lib/contrast.ts` exports the maths so a candidate value can be checked first.

### Artist structured sections, and why affiliations are a junction

An artist's facts live in fields, not in the prose. The bio is narrative only, soft-capped at
~200 words in the wizard; everything else has a home:

| Fact | Where it lives | Why |
|---|---|---|
| Gurus | `artist.gurus[]`, each with a `relationship` | Lineage is **the** credential here, so a workshop teacher and a senior disciple must not be representable as the same thing |
| Affiliations | **`ArtistAffiliation` junction** | The reverse direction — "artists on this school's faculty" — is the point |
| Credentials | `artist.credentials[]` | A degree is a weak credential in this domain and no institution wants a diploma-holder listing |
| Works | `artist.works[]` | Productions the artist authored, as against the repertoire they perform (`Composition`) |
| Arangetram | `artist.arangetram{Year,GuruId,VenueId}` | Ids only; the loaders resolve the names |
| Tours, festival appearances | **Never typed** — derived from `EventArtist` | A hand-typed field goes stale |

Three rules that are load-bearing:

- **`GURU_RELATIONSHIPS` is `primary | advanced | workshop | institutional | spiritual`, and it is
  optional with no backfill.** Every row stored before the field existed is a real relationship of
  unknown type; defaulting those to `primary` would assert lineage nobody verified. The profile
  treats unclassified rows as lineage and splits only the explicitly weaker two into "Also
  studied with".
- **`ArtistAffiliationEntity.organiserId` is required.** Per DynamoDB rule 9 above, an index
  over an optional attribute is not sparse. An affiliation exists only once its organisation
  resolves to an `Organiser`; an unresolved name stays in the extraction CSV. This is why the
  junction carries denormalized `artistName`/`organisationName` and why four cascade functions
  (`cascadeArtistNameUpdate`, `cascadeOrganiserNameUpdate`, `cascadeArtistMerge`,
  `cascadeOrganiserMerge`) must carry it, plus **two** delete cascades:
  `cascadeArtistDeleteToAffiliations` and `cascadeOrganiserDeleteToAffiliations`. The second is
  the first organiser-delete cascade in the codebase — extend it when another junction hangs
  off an Organiser.
- **`addArtistAffiliation` uses `put`, never `upsert`.** The row *is* the pair's complete
  state. `upsert` builds an UpdateExpression, and rule 8 applies — a blank `role` produced no
  SET and no REMOVE, so clearing a wrong role silently restored the old one and
  `response: 'all_new'` echoed the stale value into the form.
- **`completion.ts` scores only fields on the artist record.** The moderator enrichment queue
  scores 100 artists straight off `artist.list`, which never loads a junction — a rule for
  affiliations there would mark every artist incomplete and flatten the ranking. Use
  `missingFields(entity, type)` for the gap-naming claim prompt.

Writes split by storage, and the wizard says so: affiliations write immediately (like
memberships), while gurus, credentials, works and the arangetram ride the form's Publish.

**Any form that rebuilds one of these list attributes must merge onto what is stored.**
`updateArtist` does `.set(input)`, which replaces a list outright, so a row rebuilt from form
fields alone silently drops every key the form does not render — `source`, `institutionId`,
`ensembleId`. Both action branches in the artist edit route match stored rows by id, then by
name, and spread them; copy that shape rather than inventing a third.

Three things stay out of `CLAIMANT_EDITABLE_ARTIST_FIELDS`, each for its own reason:
`affiliations` is not an artist attribute at all (so "artistic director" cannot be
self-granted), `credentials` because nothing on the platform can corroborate a degree, and
`arangetramGuruId` because it is a claim about a *third party* with no per-row `source` to
mark it self-asserted. A patch whose rows set their own `source` does not self-approve either
— the field that exposes inflation must not be supplied by the inflater.

### Historical artists (people from published sources, such as SSP)

People who died long ago come from a book, not from a poster. They need a few more fields and a
rule that every fact shows its source. Plan: `docs/plans/261103-01-ssp-import.md`, Phase B.

- **New artist fields:** `deathYear`, `deathPlace`, `isHistorical`, `mudra`, `alternateNames`
  (now also in the create and update schemas) and `citations`. All are in the admin CSV and in
  `CLEARABLE_ARTIST_FIELDS`, and `artistMergeFillPatch` fills them. **None is claimant-editable.**
  `artist.create` refuses `citations`, `isHistorical`, `deathYear`, `deathPlace`, `mudra` and
  `alternateNames` from an editor. `isHistorical` is set by the importer only. It is not in the
  clear list and merge never copies it.
- **`HistoricalYearSchema` (1000–1920)** is for artist `birthYear` and `deathYear` only
  (`BirthYearSchema` is the union with `YearSchema`; `deathYear` is historical only). Every other
  year keeps the 1800 floor. Research and the bio extractor keep `YearSchema`, and research still
  refuses `birthYear`, `deathYear`, `deathPlace`, `isHistorical`, `mudra`, `alternateNames` and
  `citations`. A test asserts it.
- **`GURU_RELATIONSHIPS` has `spiritual`** (initiation, not music). It is not in
  `LINEAGE_RELATIONSHIPS`, so it never prints "Disciple of", and it shows under "Also studied
  with". `GURU_RELATIONSHIP_PROSE` reads "was initiated or guided spiritually by". The bio
  extractor accepts it but its prompt still lists four. **`CLAIM_SOURCES` has `published-source`.**
- **`artist.citations`** has the raga shape: `{field, sourceSlug, locator, confidence?,
  tradition?, note?}`, with `field` one of `CITABLE_ARTIST_FIELDS` (birthYear, deathYear,
  birthPlace, deathPlace, mudra, gurus, works, alternateNames, instrument, specialisations). The
  shared code is `domain/source/citations.ts`; `raga/sourced.ts` and `artist/sourced.ts` both use
  it. The admin CSV import refuses a citation to a source that does not exist.
- **The rule differs from the raga rule.** `shownArtist` hides an uncited field **only when
  `isHistorical` is set**. A living artist's page does not change. On a historical artist the
  `LEGACY_ARTIST_FIELDS` (birthPlace, gurus, works, alternateNames, instrument, specialisations)
  still show uncited, as raga's legacy fields do: Tyagaraja and Muttuswami Dikshitar already had
  an uncited birthplace and specialisations, and marking them historical must not empty their
  pages. Only years, death place and mudra need a citation to show. The profile, the meta description and the JSON-LD all read `shownArtist`, never the record.
  `updateArtist` prunes the citations of a field it clears (`pruneArtistCitations`).
- **Profile** (`lifeFacts`, `lifeSpan`, `artistReferences` in `lib/artist-display.ts`): Born and
  Died with place, Mudra, Also written, footnote marks, and the raga references block
  (`RagaReferences`). When `isHistorical` is set there is no claim button and no media kit. The
  meta description has the life span, birthplace and mudra, no "upcoming concerts" line, and never
  "renowned". `artistMetaTitle` keeps name plus instrument; only the tail becomes "Life &
  Compositions".
- **JSON-LD** gives a `Person` `birthDate` and `deathDate` (a year only), and `birthPlace` and
  `deathPlace` as `Place`. The route passes them **only for a historical artist**. A living
  artist's birth year shows on the page but is not published as structured data.
- Not built yet: `relations`, `isThinArtist`, raga `attributedTo`.

### Extracting fields from one bio, in the wizard

The About step has an **Extract** button (`BioExtractionPanel`) that reads the biography
*currently in the form* — not the stored one — and proposes gurus, qualifications, works and the
arangetram. It goes through `artist.extractFromBio` (`moderatorProcedure`) →
`api.artist.bio-extract`, which calls the same `extractFromBiography` + `toProposals` the CLI
does, so the classifier and the match thresholds cannot diverge between the two paths.

**It writes nothing.** Proposals land in the wizard's form state and the ordinary Publish saves
them. That is what makes it safe to ship before the precision rate is known: every proposal is
seen in context by the person who can tell it is wrong. Applying is additive — a row already
present by name is skipped, and the arangetram fills only fields still empty, because what is on
the record was put there by a person.

Two things it deliberately does not do. **Affiliations are listed but cannot be applied**: they
need a resolved Organiser (see below), so the panel points at the Relationships step. And
`unresolved` rows render under "Needs your judgment" and are never applicable — they are the
sentences the extractor refused to convert.

Cost: one Gemini call plus one full artist-corpus sweep per press. Moderator-only, and a
mutation rather than a query so nothing refetches it.

### Media kit: generating flowery copy *from* the fields

The inverse of extraction, and the direction is the whole point. Every artist platform lets a
press-kit paragraph *become* the record, which is how biographies fill up with claims nobody
checked. Here the record stays the neutral reference and the promotional version is derived from
it on request — so the copy cannot contain a fact the profile does not already show.

`domain/artist/media-kit.ts` builds two lengths (≈50 words for a listing, ≈200 for a
submission) from a `MediaKitFacts` object and nothing else. `artist.mediaKit`
(`protectedProcedure`) → `api.artist.media-kit` → a panel in the profile's rail, signed-in only.

- **It never writes back to `biography`.** The result is cached in the entity-only `mediaKit`
  attribute, which is absent from `CreateArtistSchema` — so no form, no CSV import and no
  claimant edit can put words there. `setArtistMediaKit` is the only writer.
- **The cache is content-keyed on the facts**, like the OG card. `mediaKitFactsHash` hashes
  field-by-field rather than stringifying its argument, so a new photo or a bumped `updatedAt`
  cannot cost a model call — and a caller who later passes a whole artist record cannot silently
  break caching site-wide. `MEDIA_KIT_VERSION` is folded in, so a prompt change invalidates
  every kit instead of freezing the old ones.
- **Guru relationships are rendered as prose before the model sees them**
  (`GURU_RELATIONSHIP_PROSE`). A bare `workshop` invites "a disciple of", which would hand back
  exactly the inflation the relationship field exists to prevent.
- A mutation, not a query, so nothing refetches it. Signed-in only, so an anonymous page cannot
  spend anything; beyond that the hash bounds it to one call per artist per version of the data.

### Bio structuring pipeline (`pnpm cli`, three steps, in order)

For the corpus. The wizard button above is the single-artist path; these share the same core
modules.

Extraction seeds fields; it does not bind to them. **Fields are canonical and the bio is an
import source read once.** Never re-derive fields from prose on a write trigger — extraction is
nondeterministic, so a re-run clobbers a moderator's correction and will not even fail the same
way twice.

1. `extract-artist-bios [--dry-run] [--artist <id>] [--limit <n>] [--out <path>]` — Gemini
   (`gemini-flash-lite-latest`, text-only, JSON mode) over every artist with a biography, into a
   CSV for review. Reads the database, writes nothing to it. Run this and read the precision
   rate **before** building any UI on top.
2. `import-bio-extractions --file <path> --user <id> [--dry-run]` — reads the `decision` column.
   Artist attributes become `Edit` drafts, submitted for moderation; affiliations write straight
   to the junction. They cannot ride the `Edit` path: `edit/registry.ts` keys every handler on a
   single entity id and a junction row is keyed on a pair.
3. `rewrite-artist-bios --user <id> [--dry-run] [--min-fields <n>]` — shortens each bio to
   narrative only. Safe **only because step 1 ran**: nothing is deleted, it is relocated.
   `--min-fields` (default 2) skips artists whose facts are still only in the prose.

Core modules: `domain/artist/bio-extract.ts` (the model call and its Zod contract) and
`domain/artist/bio-proposals.ts` (flattening to CSV rows, and name matching).

**The extractor's schemas and the record's schemas are separate on purpose, and
`bio-contract.test.ts` is what stops them drifting.** The extractor carries `confidence` and
`sourceSentence`, is `.nullish()` throughout because a model emits `null` for "not stated", and
says `startYear`/`endYear` where the guru record says `fromYear`/`toYear`. Collapsing them would
force the database to accept a confidence score. So instead the contract test applies the
importer's mapping and asserts the domain schema accepts the result — a renamed field or a
widened bound fails there rather than one artist at a time mid-import. Year bounds derive from
the shared `YearSchema` rather than being restated, and `GURU_RELATIONSHIPS` is one constant
both sides import.

Two precision rules the prompt and the code both enforce:

- **Classify, don't just pull names.** An influence ("influenced by the teachings of X" — who may
  have died before the artist was born) is not a guru edge; a professor who taught a degree
  module is `institutional`, not a discipleship. Anything unclassifiable goes to `unresolved`,
  which is the most useful column in the CSV.
- **The extraction schemas are lenient on the way in and strict on the way out, and that is a
  rule, not an accident.** A model asked for JSON returns `"2017"` as readily as `2017`, and
  `"Primary"` as readily as `"primary"`. Twice now a single type slip failed the parse for the
  *whole document*, losing every other fact for that artist along with the `unresolved` rows.
  So: years and booleans are coerced, enums are matched case-insensitively, an unreadable value
  becomes "not stated" rather than an exception, and `lenientArray` keeps the rows that parse
  and drops the ones that do not. **Nothing that survives is storable-but-invalid** — the bounds
  still come from `YearSchema`, so what comes out is always a real year or nothing. When adding a
  field here, make it lenient; the strict version will eventually cost a whole extraction.
- **Never auto-create an `Artist` or `Organiser`.** There are already duplicate slugs publicly
  indexed. `bestArtistMatch` reports a scored candidate and a human picks or creates. Load the
  corpus **once** with `listAllArtistsForMatching()` and pass it down — see that function's own
  warning about per-name sweeps.
- **`resolvedId` is a recommendation, so it is withheld unless the match is unambiguous.** The
  subject is excluded from their own candidate list (nobody is their own guru), and two
  *different* records tying means duplicates — pre-filling the first sweep hit would bind the
  edge to an arbitrary one at a confident-looking score. `matchName` is always reported: a
  reviewer cannot judge a match from a KSUID and a number.

### Handing bulk research to an outside agent (`research-batches` → `research-ingest`)

For a corpus too large to research on an expensive model. The fetching is cheap and delegable;
the *checking* is not, so only the middle step leaves the repo and nothing it produces reaches
the database unvalidated. Full runbook and the orchestrator/worker prompts:
`docs/research/raga-enrichment.md`.

- `research-batches --domain <d> --out-dir <dir> [--size 25]` writes self-contained packets —
  each carries the field list, the rules, and per record its id, name, what is missing and what
  is already stored. **The packet is the contract**; a worker gets no prompt restating the rules,
  because a prompt and a validator that disagree is how a rule quietly stops applying.
- `research-ingest --domain <d> --dir <dir> --out <csv> [--report <csv>]` validates every value
  and writes an ordinary admin CSV plus a refusal report. A truncated result file is skipped with
  a warning rather than taking the run down. Read the refusals before importing — a rate that
  jumps, or clusters on one field, means the batch is worth re-running rather than accepting.
- Rules live in `core/src/admin/research.ts` (browser-safe, unit-tested — `packages/scripts` has
  no vitest). **`melaNumber` is never accepted from research**: a janya stores its *parent's*
  number, exactly the fact a model gets subtly wrong, and `deriveMelaNumbers` computes it from
  the parent afterwards for free. `validateSwaras` refuses anything that is not swara notation,
  because a wrong arohanam is worse than a blank on the field people search for.
- Order matters: **dedup first**, then the 72 melakartas (canonical, and filling them unlocks
  mela derivation for their janyas), then the rest. Researching before merging spends the budget
  twice and writes onto a page about to become a redirect.

### Respelling lyrics (`lyrics-batches` → reader → `lyrics-ingest`)

Lyrics arrived in karnatik.com's romanisation, which is near ITRANS but is not it, and every
composition page renders them through `fromItrans`. Where the two disagree, every other script
shows the wrong letter: `hrdaya` rendered ह्र्दय, `mangaLam` மந்களம், and every Tamil `n` ந, so
என்னை read எந்நை. The source also does not follow its own scheme consistently, so rules alone
cannot repair it. Two halves, in `domain/composition/lyrics-normalize.ts`:

- **`normalizeLyricsText` holds only rules that are true in every language here**: bare `r`
  between consonants is ṛ (`R^i`); `n` before a velar or palatal is `~N`/`~n`; Sanskrit and Hindi
  get long `E`/`O`; Tamil gets `n2` (ன) everywhere except word-initially and before த. Real
  r-clusters (`dAridrya`, `tryambaka`) and swara lines are left alone. Every rule leaves the
  `roman` view unchanged, which matters because that is what Googlebot indexes.
- **Tamil is decided from the text (`looksTamil`), never the label.** Of 5,449 compositions
  labelled Tamil, about 2,000 score near zero on Tamil-only features — Annamacharya in Telugu,
  Swati Tirunal in Sanskrit. The label is a default. Applying ன to those would print ऩ in
  Devanagari.
- **`checkRespelling` is what lets a reader's corrections land unread.** It compares word skeletons
  (case, `h`, doubled letters and ITRANS punctuation dropped), allows joins and splits, gives each
  word its own small budget, and requires swara lines byte-for-byte. A per-*line* budget was tried
  first and let 42% of one-word swaps through; per-word lets 0.3% through, all one-letter cases
  (`kAma`→`rAma`) that no spelling check can tell from a typo fix.

The reader works from packets (`lyrics-batches --out-dir <dir> [--size 50]`) carrying the text
*after* the rules and a brief that is the whole contract. Songs added after the packets were cut get their own
directory (`--ids <file>`, a list or a `source-apply` manifest), since a full re-cut shifts
every open batch and re-reads songs already imported. `lyrics-ingest --dir <dir> --out <csv>
--report <csv>` re-reads the stored text, refuses any section that fails `checkRespelling` (the
rules' version is used instead), refuses the whole reading if the stored text moved since the
packet was cut, and skips a batch with no readable result rather than applying rules to it alone.
Apply the CSV with `admin-csv-import`, then reindex search.

Readers return **whole-word fixes**, not whole sections (`applyWordFixes`; `from` must stand as
whole words so a fix for `n2` cannot reach inside every Tamil word). The pilot returned
sections, at 105–195k tokens a batch, most of it copying out unchanged text. A reader also
returns a corrected **title** and **language**. `cleanCompositionTitle` drops the scraped
"- Click to listen (performer)!" from 290 titles, which also sat in their URL slugs, and keeps
a qualifier like `(varNam)` that tells two pieces apart. Renaming is safe: the route keys on the
id. A corrected language moves the Tamil `n2` and Sanskrit long vowels with it (`retargetTamil`)
so the reader never has to.

**English inside the lyrics is a separate step** (`lyrics-meanings`, flag then `--apply --file`).
96 English lines sit in 26 compositions — translations, gists, and a few compositions holding
*only* a translation. Inside `lyricsV1` they went through `fromItrans` and came out garbled in
every script. The report suggests `meaning` for a translation and `keep` for a note to the singer
("(repeat the ciTTasvara)", `englishLineKind`); `--apply` moves the marked lines into
`meaning`, drops a section left empty, and writes an admin CSV. Run it **after** the respelling
import, because the CSV replaces `lyricsV1` whole. The composition page renders `meaning` as
plain English and had never rendered it before. Until then, `isEnglishLine` keeps both the rules
and the readers off those lines.

`isEnglishLine` protects whole lines only, and a title is one line, so the Tamil ன rule once
printed `(an2other version2)`. The few English words that appear in a title's qualifier are
listed in `ENGLISH_QUALIFIER_WORD`, which leaves them alone and undoes an `n2` a reader copied in.
Extend that list when a new one turns up. A *version* note is then dropped from the title
altogether (`cleanCompositionTitle`): `(version 2)`, `(another version)`, and the respelled
`vErsiOn` the Sanskrit vowel rule made of it. It names a transcription, not a piece. Qualifiers
that do tell pieces apart, such as `(varNam)` or `(sixth AvaraNam)`, stay.

Tamil ற்றி is written `R_Ri`: `RRi` parses as vocalic ṛ. `_` is ITRANS's silent separator, and
`transliterate` strips it from every output, since only Devanagari dropped it on its own.

**Tamil ச stays `s`/`sh`.** Only `c` renders ச, and `c` makes the roman view read `ceydanai`
for a song searched as "seydanai". The Tamil script shows ஸ there; that is the trade.
`transliterate` does tidy two sanscript habits in Tamil output: the apostrophe it puts after ṛ
(`ஹ்ரு'தய`) and ஞ்ஜ, which Tamil writes ஞ்ச.

The same applies to Telugu and Kannada, and a Kannada reader caught it on endarO: both scripts
write a nasal before a stop or sibilant as the **anusvara** (ಎಂದರೋ, ವಂದನ), where sanscript
spells out the conjunct (ಎನ್ದರೋ). `transliterate` converts it for those two scripts only, and
keeps the conjunct before a nasal, y, r, l or v (ಅನ್ನ, ಜನ್ಮ). It also joins karnatik.com's
in-line hyphen splits (`mahAnubhAvu-landariki`) for every Indic script, and folds Tamil `n2`
to `n` for Telugu and Kannada, which have no letter for ன. Store the ITRANS phonetically and
fix a script's convention here, not in the data.

**Scraped text that is not the song is removed by rule** (`lyrics-junk --out <csv> --report
<csv>`, rules in `domain/composition/lyrics-junk.ts`), since readers may not remove words. Three
kinds: carnatic-circle.com navigation ("Go back to…", "click here"), an ashtapadi index (five or
more `aShTapadI N -` lines), and the karnatik.com page header (`title.  rAgA: X.  Y tALA.`),
keeping any pallavi that ran on after it. A header is stripped only when the record holds exactly
one **and** it names the record's own title. Several headers mean several songs in one record,
and a header naming another title is the only sign the lyrics are a different song, so both are
left alone and listed in the report. A standalone `(rAgA: kAmbhOji)` is a ragamalika marker and
stays. The CSV replaces `lyricsV1` whole, like `lyrics-meanings`: import one before cutting the
other.

### Cleaning the tala table (`pnpm cli tala-cleanup`, two steps)

Of 75 talas, 13 carry nearly every composition. Most of the rest came from karnatik.com headers
split on the wrong full stop: a raga name (`kAnaDA.`) or a fragment of "no given tALA" (`given`,
`or`, `m`) in the tala column. `tala-cleanup [--out]` reports every tala with a suggestion;
`--apply --file <csv> [--dry-run]` applies the `decision` column: `keep`, `merge:<name>`,
`split:<name>|<name>` (alternatives such as `Adi/rUpaka`: each composition gets both) or
`unlink` (not a tala: removed from its compositions and soft-deleted, with nothing put in its
place, because a raga name in the tala column says nothing about the tala). Rules live in
`domain/tala/cleanup.ts`. The apply writes `<file>.applied.json` with each composition's talas
before, which is what an undo would restore. Reindex after. The 2026-10 decisions are in
`docs/research/tala-cleanup-2026-10.csv`.

### Static content pages (`seed:content`)

The pages in `packages/scripts/src/addContent.ts` (about, attribution, FAQ…) are written by
`seed:content [--dry-run] [--prune]`, matched by path: a page that exists is updated in place, a
missing one is created. It used to create every page on every run, so prod held two records of
each (January and March 2026). The update covers every record with the path, because
`getContentByPath` returns whichever the index lists first. `--prune` deletes every copy but the
oldest; nothing refers to a content record by id.

### Composition sources, and importing an outside source (`source-*`)

A composition credits every site it draws on in **`sources`, a list of URLs**. It replaced the
single `sourceAttribution`, which could only name karnatik.com. `describeSource`
(`@rasika/core/domain/composition/client`) reads what a link is from the URL itself: a page, a
notation (shivkumar.org PDF or HTML), a class recording (MP3), a video. So the list stays one
pipe-joined admin CSV column. A recording's label comes from its file name (`-class`,
`-detailed`, `_Part2`), and `describeSources` numbers labels that still repeat on one song.
`sourcesOf` falls back to `sourceAttribution` on rows that
`migrate-composition-sources` has not moved yet. Source links keep `rel="nofollow"`, as the
karnatik link always had.

**`notation`** is a lesson document as preformatted text: lyrics, meanings and swara lines,
laid out by its author. Like any swara text it is never transliterated, and the page shows it
in a `<pre>` that scrolls sideways. The columns are what put a note under its syllable, so the
text comes from `pdftotext -layout` (poppler, needed on the machine that runs the fetch).
Word's HTML export breaks the columns, so HTML is only the fallback for the few lessons whose
PDF link is dead.

`toCompositionWithRelations` is the one mapper every composition reader returns. There were
seven copies, and all of them dropped `meaning` and `mergedIntoId`. So no page ever showed a
meaning, and a merged composition never redirected. `notation` is added only by
`getComposition`, because list pages would carry tens of kilobytes for nothing.

An outside archive of compositions comes in through one pipeline, whatever the source. Only an
**adapter** (`packages/scripts/src/sources/<name>.ts`, registered in `sources/index.ts`) knows
the source: it downloads the archive and reads it into `SourceRecord`s
(`domain/composition/source-import.ts`). Matching, review, apply and undo are shared
(`packages/scripts/src/sourceImport.ts`). Downloads live in `data/sources/<name>/`
(gitignored). The first adapter is `shivkumar`: Shivkumar Kalyanaraman's lesson archive,
about 380 krithis and 38 varnams, geethams and swarajatis, parsed in
`domain/composition/shivkumar.ts`.

The second is `carnatic-circle`: a UK bhajan group's WordPress site, read whole from its REST
API into `pages.json` and parsed on load (`domain/composition/carnatic-circle.ts`), so a parser
change needs no refetch. Every page is typed by hand, so raga, tala and composer are readings
for the reviewer, never facts: a page naming several ragas gets none and says so in `note`,
and a collection's composer (`COLLECTION_COMPOSERS`) is used only for one composer's songs and
only when the page names nobody. The site mixes spellings page by page, so a `SourceRecord`
may carry its own `romanisation` (`forNewRecord`); ISO/IAST pages are converted to ITRANS.
Titles here often differ from ours (`brahma okaTE` is our `tandanAnA Ahi`), so the 2026-10
review also compared lyrics; `docs/research/carnatic-circle-matches-2026-10.csv` holds the
scores and a `review_note` per row.

Compositions carry a free-text **`tags`** list (`bhajan` today; lowercase by convention), set on
create through the review CSV's `new_tags` column and round-tripped by the admin CSV. It is not
indexed and nothing on the site reads it yet. Bhajans that name no composer are linked to an
artist named **`Unknown`**, since `composerId` keys an index and cannot be blank (rule 9).

1. `source-fetch --source <name>`: the adapter downloads, cached, so a rerun fetches only
   what is missing. No AWS needed.
2. `source-match --source <name> [--out …]`: one review row per record, with the record of
   ours it matches and a `suggestion` (`match.ts`). Titles differ by spelling
   (`Abhayambikaya` against `abhayAmbikAyAha anyam`), so `foldKey`/`looseKey` fold the usual
   romanisation differences, and one title may be a prefix of the other. One raga carries
   several names (Panthuvarali is `kAmavardhani`), so a source's printed arohanam *and*
   avarohanam agreeing with ours also counts as the same raga (Sri and Madhyamavati share an
   arohanam). When our corpus holds the same song twice, the copy with more lyrics is chosen.
   A composer that differs goes to review. The `new_*` columns hold our existing raga, tala
   and composer spellings; a name with the same key beats a commoner looser match (`Varali`
   is `varALi`, not `punnAgavarALi`).
3. A person writes `decision`: `attach` (edit `match_id` to pick another record), `create` or
   `skip`. `source-csv --source <name> --file <reviewed>` writes the admin CSV. An adapter
   whose romanisation is `plain` gets its new titles and lyrics lowercased, since capitals
   mean retroflex letters in ITRANS. Run the respelling readers over new compositions after.
4. `source-apply --source <name> --file <csv> --user <id> [--dry-run]`. Use this, not
   `admin-csv-import`: it plans each attach against the record **as it stands when it runs**
   (`planAttach`): links merged into the current list, notation written only where none
   exists. It also writes `<csv>.applied-<time>.json`, the manifest: per attached song the
   exact links added and a fingerprint of the notation written, the ids of created songs,
   and any artist, raga or tala a new name created. `bulkUpsertForDomain` now returns
   `createdIds` and `createdLinks` for this.
5. `source-undo --manifest <file> [--only id,id] [--dry-run]` takes it back, wholly or per
   song (`planAttachUndo`). It removes only the links the import added, and the notation only
   while its fingerprint still matches, so an edit made since is kept and reported. It deletes
   a created song unless a concert has logged it since, and a created artist, raga or tala
   only once nothing uses it. It marks what it undid in the manifest, so a rerun is a no-op.
   Reindex after apply and after undo.

### Crawling event listing sites for posters and events (`crawl-*`)

Branch work of 2026-11 for the Chennai December season. **mdnd is the primary source;
apps4u only fills gaps.** `mdnd` (mdnd.in calendar for Chennai) has a poster for every event.
`apps4u` (events.apps4u.net, "The Margazhi Guide": date, time, venue, type, artist, a link, no
poster) lists 183 December rows against mdnd's 187 events; on 2026-11-11, 86 of those apps4u
December rows were also on mdnd and 97 were not. Rules and parsers are in
`domain/event/crawl.ts`, `crawl-names.ts` and `crawl-robots.ts` (pure, tested on fixtures in
`domain/event/__fixtures__/`); each site is an adapter in `packages/scripts/src/crawl/`, and
`crawlEvents.ts` is the shared fetch, extract, match, apply and undo. To add a site: write an
adapter and register it in `crawl/index.ts`.

1. `crawl-fetch [--source apps4u,mdnd] --dir <new empty dir> [--no-posters] [--from D] [--through D]`.
   No AWS. One folder per site under `--dir` (default `data/crawl`, gitignored). Everything goes
   through `Fetcher` (`crawl/fetcher.ts`): robots.txt is read for each host first (404 = no
   rules; 401/403/5xx or a Disallow = stop for that site, `fetch-report.json` says why), at most
   one request per 1.1 s, a timeout or 5xx retried three times after 2, 4 and 8 s, a generic
   User-Agent, every response cached under `_cache/`. Posters are checked by magic bytes (jpeg,
   png, webp) and saved as `posters/<id>.<ext>`. Downloads are only parsed as text or JSON,
   never run. mdnd's page is a React app: the adapter reads the public JSON its own front end
   loads from `api.mdnd.in`. `get_todays_event` flag 3 gives full rows for the next 30 days.
   For the rest of the season it pages month by month with `get_events_by_filterdata` (what the
   site's custom-date filter calls): one category and one date range, thin rows (title, day,
   time, venue, poster; no artists). `main_cat_id` is required, an empty one returns nothing, so
   the adapter first asks for ids 1 to 30 over the whole season and pages only those with events
   (on 2026-11-11: 4, 6, 7, 8, 10, 14, 15, 18, 19, 22, 24). The per-event detail endpoint timed
   out and is not used: the poster supplies what the thin rows lack (step 2). On 2026-11-11 the
   season to 31 Jan had 293 events, all with a poster (Nov 43, Dec 187, Jan 63; nothing after
   mid-January). Thin and full rows are joined on the mdnd id and the full row wins.
2. `crawl-extract --dir <dir> [--limit n] [--only mdnd-10773] [--dry-run]` feeds each mdnd poster
   into the **existing poster pipeline**. That pipeline is the web app's "Upload poster":
   `event.extractFromPoster` runs `extractFromPoster(url, hint)` (Gemini, `domain/event/gemini.ts`),
   then `extractAndCreateDrafts` writes draft events, and the verify step matches artists, venues
   and organisers (`event.matchEntities`, `event.nearDuplicates`) before `submitVerified`. It has
   no dry run. `crawl-extract` runs only the first half, the Gemini read, and saves the result
   to `mdnd/extractions/<id>.json`: no draft, no S3 upload, no database. The listing goes in as
   the extractor's one `hint`, labelled as an mdnd.in listing (`hintLabel`; the default label,
   for the Instagram path, is "caption"). It needs `GEMINI_API_KEY`, and
   it sends each public poster URL to Google, so run it with the owner's key. It skips events
   already read. `--delay <seconds>` pauses between posters: each poster is two Gemini calls, and
   the prod key is on the free tier (5 calls a minute), so use `--delay 25` there. A per-minute
   429 waits as told and retries; a per-day 429 stops the run, and a rerun continues. `load` then applies each file (`applyPosterExtraction`): people and organiser
   come from the poster (first person billed is `main`, a later person on an accompanying
   instrument is `accompanist`, a chief guest is dropped); the listing keeps title, date, time
   and venue. A poster that disagrees on day, time (over 30 minutes) or venue is recorded in
   `posterExtraction.mismatches` and the row is held. **A poster with several events** (one
   poster for the day, or a festival) is matched to the listing: the one event on the same
   day, within 30 minutes of the listing's time and at an agreeing venue (`venuesAgree`) is
   applied like a single-event poster. No match ("poster holds 3 events; none at 18:15"), two
   or more ("... 2 at 10:30") or a listing with no time holds the row. On 2026-11-11, 69 of
   the 71 held rows resolved this way (offline check); the 2 left were a 3-event poster with
   none at 22:30 and a 4-event poster with 2 concerts at 10:30.
3. `crawl-coverage --dir <dir> [--json]` (no network) prints mdnd events and posters per month
   and the apps4u rows mdnd lacks. A row is covered when `mergeCrawled` folds it into an mdnd
   row, so the gap list is exactly what step 4 adds. `crawl-match --dir <dir> [--out manifest.json]
   [--offline]` reads artists, venues, organisers and upcoming events (approved and submitted)
   and writes `crawl-manifest.json` plus `.review.md`. It never writes.
   **Cross-source merge, before matching** (`mergeCrawled`): apps4u rows are folded into mdnd by
   the mdnd id in the link, then by `mergeBySlot`: same day, start within 30 minutes, and the same
   venue (`venuesAgree`: case, punctuation, Hall/Auditorium/Main/Sri/Trust dropped, spelling
   folded, a few aliases; a mini hall never equals the main hall) with at least one artist in
   common (or no artist named), or every billed artist matching at a venue spelled differently.
   Same venue and no artist in common stays apart. mdnd always wins: its title, poster, time,
   link and organiser are kept. `mergedWith` on the row keeps the other listing's key, URL and
   title ("merged with apps4u:..." in the sheet); the event model has no field for a second
   source, so apply does not store it. People come from whichever listing is fuller.
   **Names** (`crawl-names.ts`, for matching only; the record keeps a printed spelling):
   `artistKey` drops titles (Dr, Smt, Sri, Vidwan, U. Ve. ...), single-letter initials (kept as a
   signal), punctuation and spacing; `compareArtistNames` gives `exact` (same key; initials
   agree or one side has none; a given-name spelling variant th/t dh/d sh/s aa/a ee/i oo/u or a
   double letter, with the family name as typed) or `close` (family-name spelling variant, one
   letter apart, Jaro-Winkler 0.93, a bare given name against an initialled one). `close` is for
   review and is never merged. Different initials ("K. Deepika", "V. Deepika") are two people.
   `clusterArtistNames` makes one new artist per person inside the crawl, shown with the fullest
   spelling ("V. Deepika <- Deepika"); a bare given name joins only when one initialled person
   has it. `matchArtist` takes the better of this and the repo's `artistNameSimilarity`. Venues
   and organisers: `placeKey` exact as before; a `venuesAgree` match is `close` and held.
   `crawl-apply` uses a stored artist the dry run matched exactly by id, since the repo's own
   finder rejects "Delhi Sunder Rajan" against "Delhi P. Sunder Rajan". Duplicates: the same
   venue within 3 hours (the verify step's rule), or the same day with a billed artist named in a
   stored title. `--offline` skips the database; every row is then held and the sheet says so.
   The sheet lists merged listings, artist clusters, close names left apart, and counts before
   and after.
4. Review: edit `decision` (`create` or `skip`) per row in the manifest. Default `create` needs
   a classical category, a start time, a future day, no duplicate, no `close` venue, a billed
   artist and a poster that agrees with the listing. The apps4u rows that survive step 3 are
   plain listings with no poster; they are created the same way.
5. `crawl-apply --manifest <file> --user <id> --dry-run`, then without `--dry-run`. Creates events
   with status `submitted` (a moderator approves them), a venue, organiser or artist only when
   none matches at run time, and uploads each poster through `uploadPosterFromBuffer`. It
   re-checks the venue for a near duplicate. Writes `<manifest>.applied-<time>.json` and skips
   keys applied before, so a rerun is safe.
6. `crawl-undo --manifest <file>.applied-<time>.json [--dry-run]` soft-deletes the events. Venues,
   organisers and artists it created are listed, not removed.

Reindex search after an apply. Posters are not read by a model inside `crawl-apply`; the Gemini
read is `crawl-extract`, run first.

### Deduplicating ragas (`pnpm cli dedup-ragas`, two steps)

The corpus holds two import generations and the same raga appears in both under different
spellings — `aabheri`/`abheri`, `hamirkalyani`/`hamir-kalyani`, `kalyANi` beside
`kalyani (meca kalyani, shantakalyani)`. Roughly 312 of 1,869 raga pages are a second copy,
splitting search signals across two indexable URLs.

1. `dedup-ragas [--out raga-duplicates.csv]` — reads the database, writes only the CSV.
2. `dedup-ragas --apply --file <path> [--dry-run]` — merges the rows whose `decision` is `merge`.

Three rules here:

- **Merge, never delete.** `mergeRaga` re-points every `CompositionRaga` junction and soft-deletes
  the loser with `mergedIntoId`, which the raga route already turns into a redirect. The earlier
  version of this script called `deleteRaga`, which orphaned every linked composition and left the
  indexed URL dead. Nothing in this pipeline may delete a raga.
- **Nothing merges without a person marking it.** Matching is two-tier:
  `ragaExactKey` (case, diacritics, punctuation and the alias bracket removed) is safe enough that
  a collision is real; `ragaVariantKey` guesses transliteration spellings and *will* collide
  distinct ragas — `ranjani` is not `rasikaranjani`. Both are reported; neither self-applies.
- **The keys live in `domain/raga/dedup.ts`, not in the script.** `packages/scripts` has no vitest
  setup, so matching logic kept there cannot be tested. Same reason `domain/artist/dedup.ts`
  exists.

The survivor is chosen by `compareSurvivors`: Search Console impressions first (pass
`--impressions <page export JSON>`; that URL is the one Google already shows, and a 301 into it
loses nothing), then compositions plus logged performances, then fields filled, then age. Each
pair also gets a `confidence` from `assessRagaDuplicate`: `low` when the records contradict each
other (scale, mela, parent, or melakarta against janya), `high` when both scales agree or the
names differ only by noise, `medium` otherwise. The report pre-fills `suggestion`; only a person
writes `decision`.

Picking by impressions sometimes keeps the barer record (`keeravaaNi` beat `kIravANi`, which held
the scale, the mela number and 18 janya children). So `mergeRaga` does more than re-point
compositions: it copies every field the survivor lacks from the loser (`mergeFillPatch`, blanks
only, nothing overwritten) and re-points janya ragas whose `parentRaga` is the loser
(`listJanyaOf`, a full scan, since there is no parent index). The moderator merge page calls the
same function. It still does **not** move concert-log performances; `--dry-run` counts them, and
`cascadeRagaMergeToSetlistItems` exists if a run ever has some.

There is no automatic undo. Every apply run (and every dry run) writes `<file>.applied.json` or
`<file>.dry-run.json` beside the CSV, listing each pair's moved composition ids, re-parented
children and filled fields: the record from which a merge could be reversed by hand. Use
`pnpm prod-cli` for production; `pnpm cli` runs against your personal stage. After a real run,
reindex search and rerun `generate-melakarta-links`, since a merged id may be in that map. The
2026-10 review lives in `docs/research/raga-dedupe-2026-10.md`.

### Filling venues and organisers (`pnpm cli enrich-venues-organisers`)

Both lists arrived name-only: 8 of 132 venues and 1 of 109 organisers carried anything besides a
name. The command fills what the database can already prove and nothing else. Dry run by default,
`--apply` to write, and **a re-run is a no-op** — an empty field is filled, a filled one is never
touched, because what is stored was put there by a person and a derivation is weaker evidence.

| Field | Source |
|---|---|
| `organiser.website` / `phone` / `email` | `contactInfo` on that organiser's own events |
| `organiser.tags` | `artForm`, `tags` and `entryType` across their events |
| `organiser.organisationType` | an explicit word in the name |
| `venue.venueType` | an explicit word in the name |

**Event `contactInfo` is the organiser's, never the venue's.** Aggregated by organiser it is
self-consistent and the domain matches the name (Trikala → trikalaarts.com, Vanamala →
vanamalaarts.org). Aggregated by venue it is nonsense: "Zoom" collects Trikala's website, the
J.N. Tata Auditorium collects SPIC MACAY's, Chowdaiah Memorial Hall collects rkhegde.com, and the
Indian Institute of World Culture collects three phone numbers from three different organisers.
Writing it to a venue would put one body's contact details on another's page. Do not extend this.

Three precision rules, each of which produced a wrong claim before it was found:

- **A name-derived type is only ever read from an explicit word, and never falls back to
  `'other'`.** `other` asserts the kind was determined and is none of the listed ones — a stronger
  claim than a string supports. "Hamsadhwani", "Arohy" and "Bhoomiverse" are real venues whose kind
  simply is not in the name, and they stay blank.
- **Match whole words, and watch the metaphors.** ` mandali ` is a service association, not a
  temple; `vedike` is a "forum" and says nothing ("Rashtriya Nava Nirmana Vedike" is not a sabha);
  a bare `academy` swept in the Karnataka Engineers Academy, whose hall hosts concerts but which
  teaches nobody to sing; and "Samskruthi - The Temple of Art" is not a shrine.
- **Do not promote a school to a `university`, and leave "Foundation" undecided.** `ORGANISATION_TYPES`
  has no entry for a school, and a foundation is registered as a trust or an NGO with the name never
  saying which. Inventing either is inventing a legal fact about a real organisation. This rule was
  written about `vidyalaya` and the code broke it anyway on the next word: a bare `college` match
  stored `Suswaralaya College of Music (R)` — a public charitable trust by its own account — as a
  university. **A college of an art is a music school under a grander word**, so the subject decides,
  not the noun; a general degree college still reads as one.

A tag needs two events behind it or a third of the organiser's programme; the second clause is what
makes it usable, since most organisers here have one to three events. `year-round` needs five
distinct months, which separates a continuous concert series from a body that wakes up for
Ramanavami.

Deliberately out of scope: city, capacity, founded year, street address, description. None is
derivable and all four would have to be looked up. They already have a path — export from
`/admin/data/<domain>/export`, edit the sheet, upload it back. Reindex search after a run.

**The same fill runs continuously, and it hangs off approval — never submission.**
`cascadeEventContactToOrganiser` seeds an organiser's empty contact fields from an approved
event, so the batch above is a backfill rather than something to re-run by hand. Three things
about where it is wired:

- **`Event.approveEvent` is the hook**, because all three approval paths go through it — the
  moderator publishing straight out of `submitVerified`, the explicit `approveEvent`, and the
  bulk draft approve. It is awaited but its failure is swallowed and logged, like the festival
  auto-approve beside it: the event is approved either way, and a failure costs a field rather
  than the moderator's action.
- **Not `submitVerified`.** That is an `editorProcedure`, so any signed-in user reaches it.
  Seeding there would let anyone set a sabha's website by submitting an event about them.
  Approval is the point at which a person has vouched for what the poster said. (`resolveOrganiser`
  in that procedure does auto-*create* organisers for editors, but a name-only row is a far
  weaker claim than a contact detail on an existing organisation's page.)
- **`missingOrganiserContact` is shared with the batch fill**, so the two cannot drift, and it
  makes the cascade idempotent — approving a second event for the same organiser writes nothing,
  and a moderator's correction is never undone.

**The sweep itself lives in core** (`domain/enrichment.ts`, beside `cascade.ts` because it spans
two domains), shared by `pnpm cli enrich-venues-organisers` and the weekly
`VenueOrganiserEnrichCron` — the reason `rebuildArtistDenormCron` gives, that a scheduled run and
a manual run must not be able to differ. The script prints; core decides. The cron does **not**
reindex: `SearchIndexCron` already rebuilds every 6 hours.

Weekly, not daily, because the drift is slow and specific: `resolveOrganiser` in
`event.submitVerified` creates an organiser holding nothing but a name every time an event names
an unknown one, and venues arrive the same way. Contact details on organisers that already exist
are handled the moment they are known, by the approval cascade — the cron is the net for what the
cascade cannot see, chiefly a name-derived type on a record created since the last run.

One consequence of "fill only what is empty" is that **`tags` freezes once set**: an organiser
tagged carnatic-only will not gain `dance` after they start programming it. That is the deliberate
trade. The alternative re-adds a tag a moderator deliberately removed, every week, with no way to
tell that case from "never had it". Widen it only with somewhere to record the removal.

The verify step now shows **Contact Details** (phone, email, website) as an editable block.
It had been extracted, stored, and rendered on the public event page without ever being shown to
the person verifying it, so a wrong number went out uncorrected. Making it visible is what makes
seeding an organiser from it honest: nothing reaches an organiser record that a person has not
had the chance to read. Note this is separate from **Ticketing → Contact Phone(s)**, which is the
booking desk; `PhonesInput` therefore takes a `label` so the two sets of repeated rows are not
both announced as "Contact phone 1".

**A venue's address comes from its posters the same way, on approval.** The extractor always
asked for the hall's street, city and PIN, and the draft write dropped them, so every venue a
poster introduced arrived holding only a name; in Oct 2026 the posters of 82 venues were re-read
by hand to fill them (`docs/research/venue-addresses-2026-10.csv`). The event now keeps the
address as printed (`event.venueAddress`, evidence rather than the venue's address), the verify
step shows it as an editable block under the venue, and `approveEvent` calls
`cascadeEventAddressToVenue`. The rules are in `domain/venue/address.ts`:

- **Whole address or nothing.** A venue holding any address part is never touched, because a
  street from one poster beside a PIN from another is an address nobody wrote.
- **A city that disagrees seeds nothing**, whether it disagrees with the venue's stored `city` or
  with the city its PIN belongs to. That is the sign of an event linked to the wrong venue: the
  Oct 2026 pass found two Chennai concerts attached to Bengaluru halls of the same name.
- `city` is patched beside `address`, since listings and city pages read the top-level field.
  Coordinates are left to `geocode-venues`.

### Filling artists (`pnpm cli enrich-artists`)

The artist corpus arrived barer than the ragas: of 1,159 artists, **503 hold nothing but a name**
and 655 more hold nothing but an honorific (`Dr.`, `Vid.`, `Col.`). Exactly one has a biography,
which is why `extract-artist-bios` has nothing to read — it reads stored prose, and there is
none. So 1,158 of 1,159 pages fall through to the generic meta description on what
`artist-display.ts` already records as the largest and worst-converting query class on the site.

**The fix that needs no research is already in the table.** The `EventArtist` junction carries a
free-text `role` per appearance — 1,378 credits across 133 distinct roles, headed by vocal (210),
mridangam (153), violin (152) and ghatam (62). That is the same fact `instrument` holds, read off
a poster and checked by whoever verified the event. A closed role→instrument vocabulary fills
**703 of 1,169 artists** with no lookup and no model call, and `instrument` is what
`artistTagline` and `artistMetaDescription` both lead with.

Same shape as the venue and organiser fill: dry by default, `--apply` to write, an empty field
filled and a filled one never touched, so a re-run is a no-op.

- **The vocabulary is closed, explicit and alias-by-alias** (`domain/artist/enrich.ts`,
  browser-safe and unit-tested for the reason `dedup.ts` gives). No stemming: `mrudanga`,
  `khajira` and `morching` are how they were actually typed, and no stemmer reaches those from
  the canonical spelling. An unrecognised role fills nothing and waits for a person — the same
  rule as `venueTypeFromName`, which never falls back to `other`.
- **A role is kept when it says what the person *did*, and dropped when it says what their
  *standing* was.** `mridangam` and `bharatanatyam` are kept; `chief-guest` (18),
  `guest-of-honour` (14), `disciple` (22), `awardee` and `convenor` are standing, and `performer`
  (46), `artist` and `accompanist` are true of the whole corpus. That is what correctly leaves
  276 artists with credits blank. `NON_INSTRUMENT_ROLES` lists the tempting ones so the decision
  is reviewable, and a test asserts every one still refuses.
- **Repeats are the ranking, and ties break on first appearance.** One entry per appearance goes
  in, so a mridangist who sang once reads "Mridangam, Vocal" and not the reverse. `creditsByArtist`
  sorts oldest-first *because* of the tie-break — without it the stored string would depend on
  DynamoDB's scan order and a re-run would rewrite it for no reason. Capped at three.
- **`cascadeEventRolesToArtists` is the immediate path, on `approveEvent`**, beside
  `cascadeEventContactToOrganiser` and for the same reasons: approval not submission (any editor
  reaches `submitVerified`, and this writes to a real person's page), failure swallowed and
  logged, only-what-is-empty. The weekly sweep is the net for what it cannot see.
- Consequence, the mirror of the one `tags` has: **`instrument` freezes once set.** An artist
  filled as `mridangam` will not gain `vocal` after they start singing. Same trade, same reason —
  the alternative re-adds an instrument a moderator deliberately removed, every week.

**Three fields are deliberately not derived, each because the derivation would be a false
claim.** `city` — a venue says where the concert was, not where the artist lives, and Chennai
artists play Bengaluru constantly; this is the same error as writing an event's `contactInfo` to
the venue. `activeYears` — the event corpus is too young, and would date Sudha Ragunathan's
career to 2024. `isGroup` — flipping it strands existing membership edges, which is why
`artist.update` is a `moderatorProcedure` at all.

Everything else on an artist has no source in the database and needs outside research — see the
next section, which is now built.

Duplicates are a smaller problem here than in the other corpora: about 20 exact-name groups and
20 near pairs at `findArtistMatch`'s live 0.85 threshold, roughly 3% rather than the ragas' 20%.
Worth a pass, but not the blocker it was there. Note the matcher misses `Phanindra Bhaskara`
beside `Phanindra Bhaskar` — the surname must match outright, by design.

Merge reviewed pairs with `pnpm cli merge-artists --file <csv> [--dry-run]` (`keep_id`,
`merge_id`). **`mergeArtist` does not copy fields**, so the command first fills the kept record's
blanks from the other copy (`artistMergeFillPatch`, `domain/artist/merge-fill.ts`; never
`isGroup`), skips a pair already merged, and writes a manifest of what it copied. A merge of a
busy artist exceeds the collaborator fan-out cap; run `rebuild-collaborators` after, then reindex.

### Researching artists (`research-batches --domain artist`)

The same pipeline as the ragas, with one difference that shapes everything. Runbook:
`docs/research/artist-enrichment.md`.

**A raga's name is its subject; a person's is not.** Handed `kalyANi` a worker can only be
researching Kalyani. Handed `Hariharan` it returns the playback singer, correctly sourced and
about the wrong man — this corpus's Hariharan is an instructor with eight events. So every artist
record in a packet carries a **`context` block** (`domain/artist/research-context.ts`): what they
were credited playing, the venues and organisers, `performsWith`, and the date range. The brief's
first rule is to settle identity against it and to return **no fields** when it cannot be settled.
`performsWith` is the strongest signal in it — an accompanist is identified by who they accompany
far more reliably than by a surname.

Six fields: `website`, `socialLinks`, `city`, `specialisations`, `birthPlace`, `activeYears`.
**The four omissions are enforced in `RESEARCH_FIELDS`, not merely asked for in the brief**, so a
worker that sends one anyway has it refused with a reason:

- **`biography`** — `media-kit.ts` states the rule this codebase runs on: every artist platform
  lets a press-kit paragraph *become* the record. Prose here is **derived from fields**, by
  `artistMetaDescription` and the media kit, and never researched into them. Crawling bios in
  refills the field `rewrite-artist-bios` exists to drain.
- **`photoUrl`** — a scale is a fact, a photograph is someone's copyrighted work. It also cannot
  travel this path: the column is absent from `ADMIN_CSV_DOMAINS` and `isAllowedPhotoUrl` pins
  the OG fetch to the CDN host, so an external URL stores cleanly and silently degrades every
  share card to text.
- **`birthYear`** — a claim about a private individual, many of them children performing an
  arangetram. The column *is* writable by CSV; this list is the only thing stopping it.
- **`gurus`** — prose flattens exactly the distinction `GURU_RELATIONSHIPS` exists to keep.

**A composer is identified by what they composed.** Most have no events, so the context block
also carries `composes` (`buildComposerContext`): the count, six titles and ragas romanised with
`fromItrans`, and the languages. A record holding it passes the `--min-events` floor, and the
brief tells the worker to settle identity by a source naming this person as composer of those
songs. `activeYears` still refuses anything before 1800 (`YearSchema`), so most composers get
city, birthplace, specialisations and a Wikipedia link, and no years.

`--min-events <n>` is an **identity** control, not a coverage one: an artist with no appearances
has no context block, so there is nothing to check a candidate against — the precise case that
produces a confident profile of a namesake. The first run used `--min-events 2`, which cut 957
of 1,169 and left 212 records over 9 batches, ordered busiest-first.

Two rules the artist validators add: a social host in `website` is refused because both columns
feed `sameAs` and the same account arriving twice publishes one profile as two claims; and
`city`/`birthPlace` refuse a digit or a second comma, because a postcode is not a place name and
`Mylapore, Chennai, Tamil Nadu, India` is an address where the profile wants a city.

**`mergeResearch` refuses an artist result whose `name` is not the record's** (letters only,
doubled letters collapsed, so a romanisation still agrees). A worker returned Amrutha Venkatesh's
id under the name Amritha Murali, with Amritha Murali's city: every value valid, all about the
wrong singer.

When reading a returned run, the thing the validator cannot catch is **a cluster of plausible
values on one artist that all belong to somebody else**. Only `notes` and a person find that,
which is why the brief requires the worker to record how it settled identity every time.

**The context block is for identity, and a model will answer fields out of it.** The first run
returned 130 of 177 `specialisations` as the packet's own `roles` capitalised — `["violin"]` came
home as `["Carnatic violin"]` — which, with `instrument` already filled from those same credits,
would print the same fact twice on one page. `withoutRedundantSpecialisations` drops those at
merge time, **per entry, not per field**, because the same run also returned real additions
("Playback singing" beside "Carnatic vocal"). Any new field added here needs the same question
asked of it: could a worker answer this from the context block alone?

A specialisation that *contradicts* the derived `instrument` is usually correct, not an error —
Ranjani and Gayatri both began as violinists, and a harmonium accompanist may hold a vocal degree.
Read the note before removing one.

**A wrong `instrument` cannot be repaired by clearing it**: `fillArtistInstruments` refills an
empty field from the same role next Sunday, so `admin-clear-fields` is not stable for anything a
sweep derives. Correct the value instead — a two-column `id,instrument` CSV through
`admin-csv-import` is enough, since blank means "leave alone" — or fix the `role` on the event's
cast, which is the real source and repairs the event page too.

### Event dates: the year a poster does not print, and the form that could not save one

Three bugs met on one poster and are worth keeping apart, because each is a rule.

**A `datetime-local` input does not submit a storable date.** It gives `2026-08-14T17:45` — no
seconds, no offset — and every event schema wants `z.string().datetime({ offset: true })`. The
event edit form handed that raw value to `edit.saveChanges`, which validates against
`UpdateEventSchema` (`edit/service.ts`), so **the date was the one field on the form that could
never be changed**, and the failure said "No changes detected". Comparing the raw value against
the stored ISO string separately meant every save proposed a date change whether or not one was
made. Both directions now go through `shared/timezone.ts`:

| Direction | Function |
|---|---|
| form value → storable ISO | `zonedDateTimeToIso(local, zone)` |
| stored ISO → form value | `zonedDateTimeInputValue(iso, zone)` |

`zonedDateTimeToIso` preserves the wall clock exactly and computes only the offset, so it cannot
shift a time the way re-parsing through UTC does. Never write `+05:30` at a call site — that
literal was in three places and is wrong anywhere that observes DST; `DEFAULT_EVENT_TIMEZONE`
(`domain/event/schema.ts`, re-exported from `client.ts`) is the one source. And never slice a
stored string to 16 characters for an input: that is only right when the value happens to be
stored local-with-offset, and on a UTC-stored event it silently moves the concert by the offset
when the untouched form is saved.

**The extractor must be told what today is.** Posters routinely print a day and month and no
year at all ("AUG 14 | 5:45 PM"), so the model has to supply one, and with nothing to go on it
supplies one from its training distribution — it dated a 2026 concert to 2024. The prompts in
`domain/event/gemini.ts` are therefore **functions of `today`**, not module constants: they are
built inside a Lambda container that can stay warm for days, so a date captured at module load
would date every later poster to whenever the container booted. `gemini.test.ts` asserts both
the date's presence and that it is read per call.

**Never instruct a model to invent a value.** The festival prompt used to say "if event times
are not specified individually, use reasonable defaults (e.g. evening concerts at 18:00)", and
it duly turned three dancers billed under one 5:45 PM heading into three concerts at 5:45, 7:00
and 8:00 — a running order printed on no poster, published as fact. This is the same rule as the
meta descriptions and the JSON-LD: claim nothing the source does not hold. A missing time is
omitted or inherited from the one the poster states.

**A performance may be known only by its year.** `Event.datePrecision` is `exact` or `year`
(missing = exact; rules in `domain/event/date-precision.ts`). `startDateTime` keys five indexes,
so a year-only event stores a placeholder, noon in India on 1 January, which is always in the
past. Anything that prints an event's date must check the precision (`eventYearLabel`,
`eventDateKey`, `formatEventDate(iso, precision)`), or it publishes a day nobody recorded. The
event row, event page, text card, meta descriptions, JSON-LD (`startDate: "2019"`) and the artist
pages do. `EventArtist.eventDatePrecision` and `featuredPerformances[].eventDatePrecision` are
copies, kept by `cascadeEventMetadataToArtists`, which also refreshes the featured teaser.

- The artist wizard's "Add performance" takes a date or a year (`lib/performance-date.ts`), and the
  event edit form has "Year only", which also repairs an event entered with a made-up day.
- `exact` is stored rather than the attribute removed (rule 8). An update that moves the start and
  names no precision makes the event `exact` (`precisionAfterUpdate` compares instants).
- No RSVP, attendance, setlist or calendar links on a year-only event: `upsertConcertLog` refuses
  it. It is never a duplicate candidate, and its month never counts towards `year-round`.
- Future years are refused. Awards store a year already.

**A soft-deleted event can be brought back.** `Event.restoreEvent(id)` /
`pnpm cli restore-event <id>` clears `deletedAt` through the entity, so all five GSI sort keys
are recomputed (rule 7) and the cast's collaborators are rebuilt; it uses `.remove()` rather
than `.set(undefined)` (rule 8) and refuses a row carrying `mergedIntoId`, since that was merged
rather than deleted and restoring it would re-split the merge. Reading such a row needs
`getEventIncludingDeleted` — plain `getEvent` returns null for exactly the rows the tool is for.
Deleting an event to work around some *other* problem with it is an ordinary mistake and needs a
way back.

### Deduplicating venues and organisers (`pnpm cli dedup-places`, two steps)

Both lists carried the duplicates the ragas taught us to expect, for a sharper reason: an event
naming an unknown venue or organiser creates one, so the same body is stored under every spelling
a poster used. One hall was split six ways — `The Bangalore Gayana Samaja (R)`, `Gayana Samaja`,
`Gayana Samaaja`, `Bangalore Gayana Samaja`, `The Bangalore Gayana Samaja Hall`,
`Bengaluru Gayana Samaaja` — splitting its events across six indexable URLs.

1. `dedup-places [--out place-duplicates.csv]` — reads the database, writes only the CSV. Covers
   **both** domains in one file, keyed by a `domain` column, because it is one review pass.
2. `dedup-places --apply --file <path> [--dry-run]` — merges the rows whose `decision` is `merge`.

Same rules as `dedup-ragas` — merge never delete, nothing merges without a person marking it,
keys in the domain rather than in `packages/scripts` — plus three of its own:

- **The keys are in `shared/place-dedup.ts`, shared by both domains**, because it is one naming
  problem: an honorific (`Sri`, `Shree`), a registration marker (`(R)`, `(Regd.)`, `®`), an
  optional city, an optional generic building word, and whichever transliteration was typed.
- **Four tiers, and they are not a filter each row falls through once.** `placeExactKey` removes
  only certain noise, so a collision is real; `placeVariantKey` also drops honorifics, city and
  generic words and collapses spelling; `isNearMatch` catches what no rule predicts
  (`Chowdaiah` beside `Chowdiah`); `wordsSubsetOf` finds a hall named inside its building. A row
  already gathered by a shared key must stay reachable by the weaker tiers, or the report misses
  the best pairs — claiming rows tier by tier stranded `Chowdaiah Memorial Hall` and reported
  *zero* near matches. Relations therefore accumulate into one connected group per place, each row
  keeping the strongest tier that reached it.
- **`contains` is a relation, not a duplicate.** A hall inside a building is sometimes a real
  second venue. It is reported last and is the tier to read most sceptically: on the first run it
  proposed `Bhairavi Sabha` → `Indiranagar Sangeetha Sabha` and `Rama Mandira` → a concert hall,
  which are different places. It also ranked a parent below its own room, so check the direction
  before marking — the canonical is picked by merge score, and a studio can out-score its venue.

Canonical is the row the rest of the database already points at (`getVenueMergeScore` /
`getOrganiserMergeScore`: events attached plus filled fields), age breaking a tie. Both merges
re-point the junctions, soft-delete with `mergedIntoId` — which both routes already turn into a
redirect — and keep the loser's name in `alternateNames`. Renaming afterwards is safe: venue and
organiser routes key on the id, not a slug. Reindex search after a merge run.

### Rasika Classes: the credit ledger (`class-*` domains)

A class-tracking product for gurus, served at `classes.rasika.life` from its own
`packages/classes` app. Plan and its addendum: `docs/plans/260802-01-rasika-classes.md`. All nine
phases are built; nothing is deployed. Nine entities, all `class-*`, all on the same single table
reusing gsi1–gsi3.

**Never move money.** A screenshot upload plus the guru tapping "received" is the entire payment
surface. No gateway, no UPI collect, no payment intent, and `amount`/`currency` on `classPack`
are reserved and uncollected. Anything more puts the project in financial compliance territory.

**Payment screenshots must not touch the public image pipeline.** `Image.getImageUploadUrl`
writes to `EVENT_POSTERS_BUCKET` behind a public CDN, and these are people's UPI transaction
records. `classPack.screenshotKey` stores a private S3 key, never a URL — see `PrivateImage` and
`classes.screenshotUrl` below. The key is prefixed with the institution so the **write** path can
check ownership; without that, a teacher could attach another institution's key to their own pack
row and the read path would sign a GET for it, since it only checks who may see the row.

**Class routes are private and are not `Event`s.** Events are public, moderated and wiki-editable;
a program is private to its roster. Overloading `Event` would drag a child's attendance record
into the moderation queue. Nothing in `class-*` is indexed, sitemapped, or wiki-editable.

Four rules the code depends on:

- **`creditsRemaining` is never assigned.** It is a denormalized cache of an append-only ledger:
  signed `classPack` rows in, confirmed sessions out. Every movement is an atomic `ADD` inside a
  two-item transaction (`ClassLedgerService`, `class-enrollment/ledger.ts`) so the number and its
  own audit trail cannot disagree. A correction is a *new* pack row with a negative delta and a
  reason — never an edit, never a direct write. Changing the guru's standard pack size edits
  `defaultPackSize` on the program instead, and is not retroactive. `expectedCredits` in
  `class-session/schema.ts` is the invariant, and what a repair would rebuild from.
- **A status transition must supply `institutionId` via `.composite()`.** `status` is a composite
  of two GSI partition keys and `institutionId` is not in the primary key, so ElectroDB cannot
  re-format them on its own — it throws `Incomplete composite attributes` and the write fails
  outright. This shipped broken because every test mocked the entity and could only agree about
  which methods were called; `class-session/keys.test.ts` now exercises the real one. Supply the
  session's **true** institution (the router derives it from the program): ElectroDB folds the
  value into the ConditionExpression, so a wrong one is refused rather than mis-keyed, but it
  cancels as `ConditionalCheckFailed` and reads as "already confirmed".
- **Every status transition is guarded on being `pending`, not on the button press.** The
  auto-confirm cron and the guru's thumb race for the same row every week; without the condition
  the loser takes a second credit. `applied: false` is an ordinary outcome — the caller says
  nothing happened rather than erroring. Bulk confirm is a *loop* of transactions (cap 50, per-row
  results), because `BatchWrite` cannot carry a condition.
- **`sessionDate` is `YYYY-MM-DD` in the teacher's zone and it is the ledger key; `startsAt` is
  the instant.** Storing only UTC relocates the off-by-one to a third zone wrong for both parties
  — an 8am Chennai class is 02:30Z, which the student in New York experienced the previous
  evening. `shared/timezone.ts` does the zone arithmetic through `Intl`; `startOfDayInstant`
  corrects its offset *twice* because a single pass reads the zone at the wrong instant and lands
  an hour out around a DST change. The institution holds the zone, because a session's date must
  be decided before the session row exists.
- **No index here is sparse, so no composite is optional** (CLAUDE.md rule 9). `groupSessionId` is
  required and defaults to the row's own id — a solo class is a group of one, which also makes
  fan-out and solo the same code path. `autoConfirmAt` is required for the same reason.
  `classSession` carries `status` in two of its three GSI partition keys so the review queue and
  the cron each read only rows they are about to act on.

Two shapes that look like modelling accidents and are not. A learner is **not a user account** —
children have no email and one parent manages several, so `classLearnerAccess` maps Google
accounts to learners, and a young adult gets a *second* row (`self`) beside the guardian's rather
than a migration. A `self` row may not remove a `guardian` row (`checkRevokeLearnerAccess`),
because otherwise a fifteen year old locks out the parent who is paying. And a learner on both a
weekly class and a workshop has **two independent balances**, shown as two cards, never merged.

`classLearner` holds a first name, an optional last initial and a guru-set `isMinor` flag. No DOB,
photo, address, phone or notes field — India's DPDP Act treats under-18 data as needing verifiable
parental consent, and the cheapest way to stay clear is to hold nothing. Do not add fields here.

Balances go negative on purpose (`creditBalanceLabel` renders "3 classes over"). A workshop sold
as ten routinely runs to thirteen, and a tool that blocks the eleventh is one the guru stops
opening. `nominalCount` is reference only, never a constraint.

Three places the built model departs from the plan document, each for a reason worth keeping:
`byPending` became `byInstitutionStatus` plus a separate `byDue` (the plan's key was dense over
every session ever taught, so the queue would read thousands of confirmed rows to find three
pending ones, and the cron had no way to sweep across institutions); `groupSessionId` and
`autoConfirmAt` became required; and `classInstitution` gained a `timezone`.

### Rasika Classes: the app (`packages/classes`, `packages/ui`)

The whole product runs on **one shared sign-in**. `rasika_session` now carries an explicit
`Domain` (`SESSION_COOKIE_DOMAIN`, set by infra from the stage root) — without it the cookie is
host-only and every visitor to `classes.rasika.life` looks signed out, whatever the app does.
Both apps must keep the cookie's name, secret and domain identical or they are two auth systems
wearing the same clothes. Changing the secret signs everybody out of both at once.

- **Authorisation is membership, never role.** A student signs in with Google and stays `editor`,
  the ordinary default. `assertClassAccess` (`packages/trpc/src/routers/classes-access.ts`) is
  the single gate: a teacher holds a `classTeacher` row for the institution; a learner viewer
  holds a `classLearnerAccess` row for the named learner. A learner viewer is **never** admitted on a
  `programId` alone — a program is a roster, so that would hand one family another's notes. The
  institution is resolved *from* whichever handle was passed, and a supplied `institutionId` that
  disagrees is refused rather than ignored: the mismatched pair is exactly what an attacker sends
  to have the check run against one institution while the write lands in another.
- **Every read and write goes through a loader or an action.** There is deliberately **no** tRPC
  handler route inside `packages/classes`, though the plan's §3.3 asked for one. Its reasoning
  was CORS on browser calls, and with loaders and actions the browser never calls tRPC at all —
  mounting the router here would be a second database-linked endpoint that nothing uses. Add it
  if a genuine client-side call ever appears.
- **`sessionDate` is never taken from the client.** `markAttended` computes it server-side in the
  institution's zone. A teacher may name a date (she is reconstructing last Tuesday); a student
  may not.
- **Nothing on this origin is cacheable.** Every document is somebody's ledger, so the root
  loader sends `private, no-store` unconditionally rather than deciding per request the way the
  main site must. `noindex` on every route, `X-Robots-Tag`, and `robots.txt` disallowing the
  whole origin.
- **`packages/ui` is where visual consistency comes from**, not shared components. Both apps use
  `tailwind-preset.cjs`; `tokens.css` is a copy of the `@layer base` block in web's `globals.css`,
  because `contrast.test.ts` parses that file directly and moving the values would disarm it.
  `token-drift.test.ts` in web asserts all **three** blocks agree — light, the `.dark` class, and
  the `prefers-color-scheme` block that only ui has.
- **Classes follows the OS theme; web has a toggle.** Classes is an installed phone app opened at
  7am and 10pm, so `tokens.css` carries a `@media (prefers-color-scheme: dark)` block and there is
  no switch. Web deliberately has no such block — a media query would fight its cookie-backed
  toggle. `theme-color` is two media-scoped meta tags, because a single light value paints a cream
  status bar above a dark app.
- **Contrast is only tested for shapes the test can see.** `contrast.test.ts` reads *solid* token
  pairs, which is exactly how the badges shipped broken: they were alpha composites
  (`bg-primary/15 text-primary`) at 3.46:1 in light and 1.31:1 in dark. `badge-contrast.test.ts`
  now parses the tone map out of `card.tsx` and composites any alpha back over both surfaces, so a
  new tone is checked automatically and a reintroduced tint cannot slip through. Extracting web's component library into
  `packages/ui` is explicitly not a prerequisite for anything.
- **Tailwind `content` globs must include `../ui/src/**/*.{ts,tsx}`** or every class used only
  inside a shared primitive is purged and the buttons render unstyled.
- **The service worker caches static assets only — never a document, never an API response.**
  Hand-written rather than generated (`packages/classes/public/sw.js`) so the omission is visible
  at a glance. There are no offline writes: a queued "mark attended" replayed an hour later can
  lose the conditional-transition race, and there is nothing honest to show the student then.
- **Navigation changes place, not shape.** `AppShell` renders the same `nav` node into two slots
  — a bottom tab bar below `md`, the header at `md` and above — each hidden at the other
  breakpoint. Two copies in the DOM, one in the accessibility tree, because `display: none` is not
  exposed. `navItemClasses` styles both placements in one responsive string, which works only
  because exactly one container is ever visible. A bar pinned to the bottom of a 1200px window is
  a phone convention applied to something that is not a phone.
- **The header carries the product name, not the page's.** Every screen opens with an `<h1>`, so a
  page title there said the same word twice. Wayfinding lives in the document title instead, and
  every route emits it through `~/lib/meta`'s `pageMeta` — a child `meta` export **replaces** the
  root's rather than merging, so a route that set only a title would silently drop `noindex` from
  a page showing a child's attendance record.
- **PWA icons are placeholders.** `pnpm icons` in `packages/classes` regenerates the whole set
  from one SVG in `scripts/generate-icons.mjs`; swap the mark when real brand assets arrive.

**A person here may teach, learn, or both**, and that is the ordinary case rather than an edge —
gurus study under a senior vidwan for decades while running their own class. Role is a property of
a *relationship*, so it can be neither a field on the user nor a separate subdomain. `/` is a
**resolver**: it reads `classes.getMyContexts`, redirects server-side, and renders nothing. Doing
it on the server matters because the manifest's `start_url` is `/`, so it runs on every cold start
from the installed icon, where a flash of the wrong context reads as breakage. `app/lib/context.ts`
holds the pure table and is tested against the §A7 matrix directly.

The last-used context is a **cookie** (`rl_ctx_v1`), not `localStorage`, which is a departure from
§A1 and the reason is in that file: the server cannot read `localStorage`, so a both-contexts user
would have to land on `/teaching` and bounce — the exact flash the same paragraph forbids.

**Who may teach lives in the `classTeacher` junction, not a list attribute.** It replaced
`classInstitution.teacherIds`, which could not answer "which institutions does this user teach at"
— a list is not indexable, so a co-teacher who owns nothing would have been sent to the "do you
teach?" screen for ever. `institutionName` is denormalized onto it because the context switcher
renders it on every page load; `cascadeInstitutionNameUpdate` is the obligation that buys.

**The guru's screens are tables; the learner's are sections.** A guru is comparing rows — who has
run out, who has not paid, who has not been in for a fortnight — and cards put one learner per
screenful, making every one of those a scroll. So `/teaching` is tiles, `/teaching/:id` is a
roster table (name, last class, last paid, left), and the ledger is two tables with the settle
control inline. `packages/ui`'s `TableScroll` is not optional on any of them: without it a wide
table scrolls the *document* sideways, which on iOS drags the whole app shell. The learner's home
is the other shape — one section per program with its last few classes inline, because "what did
we do last week" is what a student opens the app for and it used to be a navigation away.

**Every form that adds something is a `FormDialog`, and `<details>` is for disclosing, not for
forms.** On a phone an expanding disclosure pushes the page around underneath the thumb reaching
for it; a modal takes the screen, which is what filling in a form is. The two remaining
`<details>` are a real disclosure (the review queue's group expansion) and a menu (the context
switcher), which is what the element is for.

`FormDialog` renders its form **once**. A `<noscript>` copy would duplicate every field `id`, so
every `<label for>` in the fallback would bind to the modal's hidden inputs instead. Rather than
that, the `<noscript>` stylesheet in `root.tsx` changes what a `<dialog>` *is*: `.js-only` hides
the trigger, and `dialog.form-dialog` becomes a static block, so the modal degrades into an
inline form. Both paths are verified in a browser, not reasoned about.

(Superseded, kept because `<details>` is still used: a fragment link into a `<details>` must
target a **descendant**. The browser auto-expands only then, and merely scrolls when the fragment
names the element itself — which is how three "+ Add" buttons shipped looking broken.)

**`classEnrollment.lastSessionDate` / `lastPaidAt` are display-only.** They exist so the roster
table is one query rather than two per learner, they are written where the row they summarise is
written, and nothing decides anything from them — a stale value costs a wrong date on a screen,
never a wrong credit.

**A learner may backdate a mark by up to a month, and never into the future.** `markAttended` used
to compute the date server-side and refuse a client one, which is right about the future and wrong
about the past: "I forgot to mark Tuesday" is the ordinary case, and refusing it left marking the
wrong day as the student's only option. What makes the past safe is the review queue — the row
lands `pending` with its date on it and the guru decides. The bound is longer than the seven-day
auto-confirm window, so anything older is a conversation rather than a form.

**`autoConfirmAt` counts from the day a class was *marked*, not from `sessionDate`.** Those were
the same thing until backdating shipped, and then they were not: a class named three weeks ago was
written with a deadline a fortnight in the past, so `listSessionsDueForAutoConfirm` — which is
simply `autoConfirmAt <= now` — swept it up on the next run and spent the credit before the guru
had opened the app. The review queue is the only thing that makes backdating safe, and it was
being skipped for exactly the classes least likely to be remembered right. `autoConfirmDeadline`
therefore takes a third argument and anchors on the **later** of the class and the marking day, so
the seven days are a promise about *her* reviewing time rather than about the class's age. A class
marked the day it happened is unaffected, which is nearly all of them. Do not reintroduce a
`sessionDate`-only deadline; `index.test.ts` fails if you do.

**A guru may record a class for a learner too, and it lands `confirmed`, not `pending`.**
`markClassForLearner` exists beside `markAttended` because she is the one recording it — leaving
it `pending` would put her own entry in her own review queue. It still writes through
`markClassSession` then `confirmClassSession` as two calls rather than one, so the credit still
moves inside the guarded transaction every other confirmation uses; a create that wrote
`confirmed` directly would be a second, unguarded way to spend a credit. She may backdate but
never postdate, same as the student's path, and one class per learner per day still holds — a
second attempt returns the existing row rather than duplicating it.

**`classLearner.email` is required at creation, not merely encouraged.** A learner created
without one had no `classLearnerAccess` row and no invite — a roster row the guru could grant
packs against, and a family with no way to ever see them, with nothing to say so. Once a family
has signed in, `changeLearnerEmail` corrects a typo by withdrawing the outstanding invite and
sending a new one; it refuses once the invite is **claimed**; because that means a real person
already holds access, and silently revoking it because a guru retyped an address would take a
family's session notes away without saying so — adding a new account and removing the old one are
two deliberate acts, not one. `ClassInvite.byInstitution` (gsi1, keyed on `institutionId` +
`createdAt`) is what lets a guru see what is still outstanding; it could not key on `learnerId`
instead because that attribute is optional (an invite may carry a name for a learner that does
not exist yet), and rule 9 applies.

**Session notes are optional for everyone**, including the guru confirming. They were required
of a person once, on the reasoning that the note is the durable value of the product — still
true, and still the wrong trade: a required field on a Sunday-evening catch-up buys "ok" and
"done", which is noise in the one column meant to be worth reading, and a reason to leave the
queue to the cron. An empty note is never written (rule 8 drops it), so the student's own note
survives. Revisit with a prompt rather than a requirement if the column turns out empty.

**A "back" link has to know who is looking.** The learner ledger is reached by a guardian from
their own card and by a guru from the program roster — and the guru has no `classLearnerAccess`
row for her student, so sending her to `/home` showed her her own empty learner list. The page
branches on whether the viewer follows *that* learner, not on whether they are a learner at all.

**Guru onboarding is `/welcome/teaching`, three steps, one mutation each** — never one submit at
the end. Which step to show is read from the records (`classes.onboardingState`), not from a
progress flag, so abandoning halfway resumes rather than restarting. **Learners have no
onboarding and must never self-provision**: a `classLearner` with no institution has no guru to
confirm sessions and no source of credits, and there is no merge tooling to clean up the orphan.
`/welcome` shows them their signed-in address to forward instead.

Payment screenshots use `PrivateImage` (`domain/image/private-s3.ts`), a separate namespace from
`Image` on purpose — different bucket, no CDN, and it returns a **key** rather than a URL, so
nothing stored would resolve if it leaked. Reads go through `classes.screenshotUrl`, which reads
the key off the pack row after the access check; a key accepted from the client would sign a GET
for any object in the bucket.

`packages/trpc` now has two vitest configs. `pnpm test` is the integration suite and needs
`sst shell`; `pnpm test:unit` (`*.unit.test.ts`, `vitest.unit.config.ts`) has no setup file,
because the integration setup imports `@rasika/core` before any test file's `vi.mock` applies.

### GA4 on Classes and Talapettige

Each app has its own GA4 stream (Classes `G-ZL00N9T3C6`, Talapettige `G-4PQ1H7Y008`) and loads gtag
through `components/analytics.tsx`, not the Firebase SDK that web uses. It sends only when
`VITE_STAGE` is `prod` and the browser is not driven (`navigator.webdriver`), and sends `page_view`
by hand on each route change. Classes paths hold learner and program ids, so they reach GA4;
keep ledger content out of any event parameter added there.

### Talapettige (`packages/talapettige`)

A practice tool: a tanpura drone and a tala metronome, synthesised in the browser by two
AudioWorklets (`hooks/useFaustDSP.ts`, `hooks/useTalaDSP.ts`). Moved in from its own repo in
2026-10. The `dsp/*.dsp` files are the Faust sources the worklets were ported from; nothing
compiles them and the app does not load Faust.

- **No server.** `ssr: false` with every route prerendered, deployed as an `sst.aws.StaticSite`
  (`infra/talapettige.ts`). Settings and practice history live in `localStorage`, so there is
  no session, no tRPC and no database link. Keep it that way: a server would end offline use.
- **It is offline-first, unlike Classes.** Nothing here is private, so `public/sw.js` precaches
  the whole build at install. `scripts/build-sw.mjs` runs after `react-router build` and writes
  the file list and a content hash into `build/client/sw.js`; the hash names the cache, so a
  deploy replaces it. Pages are network-first, hashed assets cache-first, and Google Fonts are
  cached on first use. The build fails if a placeholder is left unfilled, because a worker that
  does not evaluate shows up in a browser only as "registration failed".
- **Cache headers carry the update path.** Only `assets/` is immutable. `sw.js` and the pages
  must revalidate, or a browser keeps the old worker and never sees a deploy.
- **The look comes from `@rasika/ui`**: the preset, `tokens.css` (so it follows the OS theme),
  `AppShell` with the bottom tab bar, `Card`, `Button`, `Field`/`Select`/`Input`,
  `EmptyState`. Nav items are `Link`s styled with `navItemClasses`, because `NavItem` is a plain
  `<a>` and would reload the page. Only the slider and the switch are local, since `@rasika/ui`
  has neither. Settings sections are `<details>` (`components/settings-section.tsx`).
- Icons come from `pnpm icons` (`scripts/generate-icons.mjs`), as in Classes.

### Event listings: filters, city pages, WhatsApp text, distance

`/events`, its date pages (`/events/today`, `/events/this-weekend`, `/events/this-week`),
`/events/<city>` and the city date pages (`/events/<city>/today|this-weekend|this-week`) are one page (`components/events/event-listing.tsx`) over one loader
(`lib/event-listing.server.ts`), which loads **every** upcoming event (`event.upcomingListings`,
23 in Oct 2026, projected fields) and filters in memory. Revisit with a pre-built snapshot past
~1,000 upcoming events. Plan: `docs/plans/261023-01-listing-features.md`.

- **Every filter is a query parameter or a path segment, never client state.** The page works
  without JavaScript and each view is its own cached, shareable URL (the CloudFront policy keys on
  all query strings). Build links with `listingHref`. The three date presets are pages of their
  own, for the whole listing and for a city; every other filter (month, day, free, sort, view,
  cal) is a query parameter. The city page `/events/<city>` is the one that ranks (Keyword
  Planner, Oct 2026: "carnatic concerts in bangalore" 260/month); its canonical is itself, and a
  `?when=` on it is a view of it. The city date pages are for sharing (WhatsApp), since "… this
  weekend" and "… this week" have 0 searches: `noindex, follow`, a self canonical, **not in the
  sitemap** (`lib/city-listing-meta.ts`).
- **`/events/<x>` is an event or a city, told apart in `routes/events.$eventid.tsx`.** React
  Router cannot rank two `$param` routes at one path, so that one route's loader asks
  `resolveEventsSegment` (`lib/events-route.ts`): a segment ending in a 27-character KSUID
  (`parseSlug`) is an event, anything else goes to `cityListingLoader`, which 404s for an unknown
  city. The id test runs first, so a city slug can never shadow an event; static segments
  (`today`, `new`, `tags`, ...) are their own route files and outrank `$eventid`. The route's
  `meta`, `headers` and default export dispatch on `kind: 'city'` in the loader data; the event
  branch is unchanged and sets no Cache-Control. `/events/<city>/<preset>` is
  `events.$city.$preset.tsx` (`/events/<id>/edit` is static and wins). Non-event junk such as
  `/events/foo` is now 404, not 410.
- **Old `/<city>/concerts` is a permanent 301 to `/events/<city>`**, query string kept, an old
  city name folded in the same hop (`legacyConcertsRedirect`; route `$city.concerts._index.tsx`).
  Keep it forever: the URL is indexed and was shared, and stored short links still point at it.
- **Date-relative pages are cached until midnight in India** (`cacheUntilMidnight`), not for the
  week. Otherwise a quiet day serves yesterday's "Today".
- **An event's city is its venue's** (`EventListings.listUpcomingListings`). `event.venueCity`
  was empty on 22 of 23 upcoming events; nothing is written back. City slugs fold old names
  (`bangalore` → `bengaluru`, `shared/city.ts`) and the route 301s to the stored one; a city no
  venue is in is a 404, and a city with nothing upcoming carries `noindex`. The list of cities
  comes from the search index (`Search.listVenueCities`, venue documents carry `city`), not a
  venue-table scan per request.
- **"Free only" means `entryType === 'free'`.** Missing is unknown, not free.
- **Filters are buttons, not chips** (DESIGN.md: a chip never toggles), and reach 44px on mobile.
- **Distance needs an account.** The reader saves a PIN or their device location in
  `/settings/location` (`user.homeLocation`, never more precise than ~1 km: `resolveHomeLocation`
  rounds a device point to two decimals), and the listing loader computes "≈ 6 km away" on the
  server for that private page. Signed-out readers see a sign-in prompt. Clearing uses
  `.remove()` (rule 8). PIN centroids are `core/src/shared/pin-centroids.json`, built by
  `pnpm cli pin-centroids` from Nominatim (GeoNames was rejected: it puts Bengaluru PINs at the
  district centre). Venue `lat`/`lng`/`geoSource` come from `pnpm cli geocode-venues [--apply]`
  (map link first, else PIN centroid; fill-only, dry by default, `domain/venue/geo.ts`). A stated
  city that disagrees with the PIN places nothing.
- **A PIN-centroid venue point is for distance only.** Directions links and the venue's JSON-LD
  `geo` use `exactVenueCoordinates`, which accepts `map-link` and `manual` and nothing else.
- **WhatsApp text** is `?view=whatsapp` on any listing, plus a panel on the festival page, open to
  everyone (every paste is distribution). The heading carries actual dates (`digestHeading`:
  "Concerts in Bengaluru · This weekend, Sat, 24 Oct – Sun, 25 Oct"), because a forwarded text
  outlives the day it was written. "Open in WhatsApp" is a plain `wa.me` link, shortened or hidden
  past ~3500 encoded characters (`whatsAppOpenLink`), since long `?text=` links fail on some
  Android builds; Copy always has the whole list. It stops at 30 events and ends with the
  listing's own URL. Each event carries its own short link unless `links=0`; it was off while
  the links were full length, because they doubled the text. Every rasika.life link in it carries `utm_source=whatsapp&utm_medium=social`,
  `utm_campaign` (`listing_share`/`festival_share`) and `utm_content` (`listing`/`event`); ticket
  links are left alone. Copy/share/open fire `whatsapp_digest` (mark it a key event in GA4).
- **rasika.life links in the text are short: `rasika.life/l/<code>`** (`ShortLink` domain,
  `routes/l.$code.tsx`). The stored target is the path with its UTM tags, so the short link
  carries them and GA4 sees them on the page it lands on. The code is the first seven base36
  digits of the target's SHA-256: the same link always gets the same code, so building a text
  twice writes nothing, and a collision moves the newcomer to a longer code. Lowercase only,
  because ElectroDB lowercases key values. `shortLink.ensure` is a public mutation, since the
  text is built for signed-out readers; `isShortLinkTarget` keeps it from being an open
  redirect (a site path only, known query keys only). It is in `PRIVATE_ROUTERS`, so it does
  not clear the site cache: it runs while a page renders. The redirect is a 301 cached for a
  year. If the lookup fails the text prints the long links (`shortLinksFor`).
- **Dates are chosen two ways only: the presets and the calendar.** The month-button row was
  removed (a 2026-10 critique counted three overlapping date pickers). The calendar's arrows set
  `cal=YYYY-MM`, which moves the calendar and never filters the list; only the month title
  (`when=YYYY-MM`) and the days do. Arrows stop at this month and at the last month holding an
  event. Presets show their count, muted at zero, so "Today (0)" is honest.
- **Nearest first** (`sort=near`) is offered only to a signed-in reader with a saved location. It
  orders strictly by distance and starts a new date header wherever the day changes
  (`groupConsecutiveByDate`), so a day can appear twice: grouping whole days would put a far
  concert ahead of a near one.
- **A failed PIN save comes back to the listing** as `pin_error=<reason>` (the location form's
  action redirects to its `redirectTo`). It is read only for signed-in readers, is not part of
  `ListingState`, and `listingHref` never writes it, so it cannot leak into a shared link.
- **Events render as rows, not cards** (`EventCard` and `EventList`, DESIGN.md "a list of rows
  is a list"): a leading date/time column, title, venue, cast, badge and distance, and a 64×88
  top-cropped poster with `alt=""` because the row link already names the event. Ticketed and By
  invitation badges are neutral; the raga and tala colours mean those things only. Stored credits
  are shown through `roleLabel` ("chief-guest" → "chief guest"). **The row lives in
  `packages/ui`** (`src/components/event-list.tsx`), with `castLine`, `venueLine`,
  `formatDistance`, the event-time helpers and `EventTime` beside it in `src/lib`. Web's
  `components/EventCard.tsx` is a thin wrapper that injects the React Router `<Link>` to
  `generateEventUrl` and `PosterImage`; `lib/event-time.ts`, `venue-line.ts`, `distance.ts`,
  `artist-display.ts` (cast) and `events/event-time.tsx` re-export from `@rasika/ui`, so there is
  one copy. Links and posters are injected (`renderLink`, `renderPoster`); the defaults are a
  plain `<a href="/events/<id>">` and a lazy `<img>`. `renderAfter` puts content under a row,
  outside its link (sabha's Edit link). `showVenue={false}` hides the venue where every row is
  one venue (the scan page, the sabha venue dashboard). The scan page and the sabha Events
  screen use it; sabha links each row to `${SITE_URL}/events/<id>` (`mainSiteUrl`, `SITE_URL`
  set in `infra/sabha.ts`), and an event still in review is not a link.
- **Artists "Popular" and "Verified"** are ranked from the search index (`artist.browse`):
  `artistPopularity` (credited approved events + RSVPs + attendance) and `verified` are written
  onto each artist document at index time, so they refresh every 6 hours. The Verified filter
  renders only when at least one artist is verified (none were in Oct 2026).
- **Sign-in returns to the page that asked.** `/auth/login?redirectTo=` keeps the path in the
  session and the callback sends the reader there; it used to drop it and land everyone on `/`.
  Both ends go through `safeRedirectPath`, which refuses anything but a same-site path.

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

**What clears it.** `invalidateSiteCache` (`@rasika/core/site-cache`) invalidates `/*`, never a
single URL: one composition shows on its raga's, its composer's and every list page. It never
throws; the week is the backstop. It is called from:

- **every successful tRPC mutation** (`middleware/site-cache.ts`, on the base procedure, so no
  procedure can skip it), except the `classes`, `concertLog` and `user` routers, which change no
  rasika.life page. A new router whose writes are private belongs in `PRIVATE_ROUTERS`;
- **`VenueOrganiserEnrichCron`**, only when a run wrote something;
- **`pnpm cli reindex`**, which every data script ends with, and `pnpm cli clear-page-cache` for
  a hand edit that runs no reindex.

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

### Admin: bulk CSV export/import (all domains)

An admin-only tool to export any domain to CSV, edit it in a spreadsheet, and re-upload to update the database. It is registry-driven — one config per domain, not per-domain routes.

- **Core `src/admin/`** (the source of truth):
  - `csv.ts` — browser-safe RFC 4180 `toCsv` / `parseCsv` (quoting, embedded newlines, CRLF/LF, BOM).
  - `columns.ts` — browser-safe. `ADMIN_CSV_DOMAINS` maps each domain slug (`artist`, `raga`, `tala`, `composition`, `venue`, `organiser`, `festival`, `award`, `event`) to an ordered column list. `domainToCsv(domain, entities)` and `parseDomainCsv(domain, text)` serialize/parse. Encoding: lists → pipe-joined; closed-set lists → one `yes`/blank column per allowed value via `flags()` (venue `amenities_*`, organiser `tags_*`), so the headers document the legal values and a spreadsheet editor never types a slug; `address` → `address_*` columns; `socialLinks` → `platform:url` pairs; linked entities → the linked entity's **name** (a new name is created on import); deeply nested objects (lyrics, ticketing, tala structure, sponsors) → JSON in one cell. Exposed to web via the `@rasika/core/admin/columns` subpath.

    `flags()` import semantics follow the registry's "blank = leave alone" rule: the field is written only when at least one of its columns is non-blank. Ticked cells accept `yes`/`y`/`true`/`1`/`x`; an explicit `no`/`n`/`false`/`0` in any one column both opts the row in and clears the rest, which is the only way to empty an existing list from CSV. Enum constants powering both the form and the CSV live in the domain schema, re-exported from `client.ts` — never redeclare them in a route. Today: `VENUE_AMENITIES`/`VENUE_TYPES` (`domain/venue/schema.ts`) and `ORGANISER_TAGS`/`ORGANISATION_TYPES` (`domain/organiser/schema.ts`). Those two closed-set lists are the only `z.array(z.enum(...))` fields in the codebase; `tags` on **festival** and **event** is free text (`z.array(z.string())`) despite the shared name, so `list()` stays correct there.
  - `bulk-data.ts` — Node-only registry wiring each domain's entity (export scan), client create/update/get, and Zod schemas. `listAllForDomain(domain)` and `bulkUpsertForDomain(domain, rows, userId)`. A domain `prepare` hook resolves linked names → ids via cached get-or-create before validation. Rows with an `id` update; blank-`id` rows create; each row is validated independently so one bad row never aborts the batch. Exported as the `AdminData` namespace from `@rasika/core`.
  - `BULK_DOMAIN_KEYS` (bulk-data) and `ADMIN_CSV_DOMAIN_KEYS` (columns) must stay in sync — a test asserts it.
- **tRPC** `adminData.export` / `adminData.import` (`adminProcedure`, in `routers/admin-data.ts`).
- **Web** `routes/admin.data._index.tsx` (domain list) and `routes/admin.data.$domain.tsx` (`/admin/data/<domain>`, `requireAdmin`): the page shows the count and an upload form whose action parses the CSV and calls `adminData.import`. The CSV download is a separate **resource route** `routes/admin.data.$domain_.export.tsx` (`/admin/data/<domain>/export`, no component) — a UI route can't return a raw file Response for a document request (the browser saves the rendered HTML instead), so the download link points here. Nav link "Manage Data" → `/admin/data`.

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

### Venue QR Follow: data layer

A printed QR code turns a concert attendee into a follower of a venue, organiser or artist. Spec,
copy, build notes and owner decisions: `docs/plans/261112-01-venue-qr-follow/` (`decisions.md` wins
where the tabs disagree). This section covers phase 1 only: entities and core operations, no
routers, routes or UI.

Domains in `packages/core/src/domain/`, each with `/client` and index subpaths in `package.json`:
`venue-qr` (`VenueQr`, `QrScanDay`, `constants.ts`), `qr-batch`, `follow`, `venue-space`,
`partner-member`, `partner-invite`, `push-subscription`. `notification` is phase 5.

- **Rule 9 on `VenueQr.byVenue`.** `venueId` is optional, so the index is keyed on a required
  `venueRef` instead: the venue id once assigned, `batch#<batchId>` before (`venueRefFor`). An
  unassigned code sits in a partition of its own batch, and no venue id can address it. Every
  other index key in these domains is built from required attributes. `venue-qr/keys.test.ts`
  reads the real keys off `.params()`.
- **Rule 7 on `VenueQr` patches.** A patch that changes `venueRef` also sets `createdAt`, and one
  that changes `status` also sets `batchId`, or ElectroDB skips the GSI sort key. So `createdAt`
  and `batchId` are not `readOnly`. Clearing `spaceId` uses `.remove` (rule 8).
- **Counters.** `followerCount` is on `Venue`, `Organiser` and `Artist`, read as `?? 0`. Follow and
  unfollow are one raw `TransactWrite`: the `Follow` put (condition not exists) or delete
  (condition exists) plus `ADD followerCount` on the target, guarded by `attribute_exists` so a
  missing target is refused, not created. A second follow cancels the whole transaction, so the
  counter cannot move twice. The target key comes from `keyOfEntity`. The follow put and delete
  come from `FollowEntity.create(...).params()` so keys and conditions are ElectroDB's own. A raw
  transaction is used, not `Service.transaction`, so a follow does not bump the target's
  `updatedAt`.
- **Targets.** `resolveFollowTarget` follows `mergedIntoId` (up to 5 hops). Missing or
  soft-deleted with no pointer is `FOLLOW_TARGET_NOT_FOUND`. Merges move follows with
  `moveFollows`: write under the canonical and delete the loser's in one transaction, drop the
  loser's row for a user who already follows the canonical, then recompute both counters from the
  rows. The merge cascades in `cascade.ts` call it, move `PartnerMember` grants (higher role
  wins), and for venues also repoint codes and move spaces (ids kept). Rename cascades refresh
  `targetName` and `venueName`.
- **Share.** Never on by default. `share` is refused for an artist (`FOLLOW_SHARE_NOT_ALLOWED`),
  even `share: false`. Consent stores `shareConsentAt` and `CONSENT_VERSIONS.share`.
- **Scans.** `recordScan` counts retired codes too (decisions.md). The code row is patched first
  (condition: exists), then `QrScanDay` is written with `update().add()`, which creates the row.
  Days are `yyyy-mm-dd` in `DEFAULT_TIMEZONE`. `bulkSetFollows` adds only new follows to
  `followCount` and `QrScanDay.follows`.
- **Codes.** `generateQrCode` takes the low 5 bits of CSPRNG bytes (unbiased). `mintQrCodes` does
  a conditional create per code and retries on collision (`QR_CODE_COLLISION` after 8 tries).
  `assignQr` is conditional on `status = unassigned`, so two moderators cannot both win. Assign,
  relabel, reassign and retire write `ChangeHistory` (`venueQr`; `organiser` and `venue` are added
  to `ChangeEntityType` for phase 8).
- **User.** New notification and WhatsApp fields. The model version stays `2`: ElectroDB filters
  by version, so a bump would hide every existing user. Defaults apply at create, and
  `effectiveNotifyPrefs` applies them to older rows on read.
- **Invites.** `acceptInviteForUser` accepts one invite on an explicit tap (sign-in no longer does; see the sabha section): membership
  first, then `verifiedAt` (only for an owner, only if unset), then the invite is marked accepted.
  Each step is safe to repeat.
- **Account deletion.** There is no user-deletion path yet. `cascadeUserDeleteToFollowData(userId)`
  removes follows (each decrements once), push subscriptions and memberships. Whatever adds
  deletion must call it.
- Open questions are marked `TODO(spec)` in code: no cursor on the unfiltered code list, and
  organiser-owner verification of managed venues. Phase 8 added `shareWithdrawnAt` (see the sabha
  section) and left the managed-venues question open.

### Venue QR Follow: follow everywhere

Phase 2: the `follow` router, Follow buttons and `/me/following`. No scan page, notifications or
admin yet.

- **Router** `packages/trpc/src/routers/follow.ts`: `bulkSet`, `toggle`, `status`, `mine`,
  `setShare`, all `protectedProcedure`, inputs are the core `follow/schema.ts` schemas.
  `bulkSet` calls `bulkSetFollows`, which already adds new follows to the QR code's `followCount`
  and `QrScanDay.follows`. `toTrpcError` maps `FOLLOW_TARGET_NOT_FOUND` to NOT_FOUND and
  `FOLLOW_SHARE_NOT_ALLOWED` to BAD_REQUEST, keeping the `ApplicationError` as `cause`.
  `mine` and `setShare` return only `targetType`, `targetId`, `targetName`, `shareWithTarget`,
  `createdAt`.
- **Cache.** `follow.toggle`, `follow.bulkSet` and `follow.setShare` are in `PRIVATE_PATHS`
  (`middleware/site-cache.ts`), so a follow never purges `/*`: a concert with hundreds of QR
  follows would purge the whole CDN hundreds of times. `toggle` and `bulkSet` instead call
  `Follow.purgeFollowedPages` (`domain/follow/purge.ts`), which resolves the target through a
  merge and purges only that entity's page paths with `invalidateSitePaths`
  (`core/src/site-cache.ts`, never throws): `/venues|organisers|artists/<slug>-<id>*` and
  `/<segment>/<id>*`. The trailing `*` covers the `.data` request and query strings. CloudFront
  allows a wildcard only at the end, so an older slug from before a rename is not reached; the
  route redirects it and the week-long TTL covers the rest. It is debounced to once per 30
  minutes per target by `claimPurgeWindow`: a conditional update on a marker item
  (`pk PURGE#<type>#<id>`, `sk MARKER`, `lastPurgedAt`), so it holds across Lambdas. If the
  marker cannot be written, no purge happens. The public `followerCount` can lag by up to 30
  minutes. `bulkSet` purges only targets whose outcome was `followed` or `unfollowed`.
- **Button** `components/FollowButton.tsx`, placed through the new `actions` prop of
  `DetailPageHeader`. Signed in: a form posting to `/api/follow` (`routes/api.follow.tsx`). A
  browser form post (Accept has `text/html`) gets a redirect back; a fetcher gets data. The state
  flips at once (`optimisticFollow`). Signed out: a link to
  `/auth/login?redirectTo=<page>?follow=1`. On return the page loader calls
  `completePendingFollow` (`lib/follow.server.ts`), which follows (idempotent) and redirects to
  the page without `follow`. A failure is logged and the page still loads.
- **No leak between readers.** A signed-out page always renders "Follow" and is cached for
  everyone. `isFollowing` is read only for a signed-in viewer, whose document is `private`
  (the cache key holds `rasika_session`). The count is a number, never names.
- **`/me/following`** (`routes/me.following.tsx`, `noindex`): groups Artists, Sabhas and
  organisers, Venues (`groupFollows`). Unfollow shows the toast with Undo; Undo re-follows and
  restores the share choice (`refollowTarget`). Turning sharing off asks first in a dialog;
  without JavaScript the form posts directly. Linked from the header menu.
- **`/me/following` looks like X's following list.** One `max-w-xl` column of flat rows with
  `border-b` dividers and the three group labels. Each row: a 48px round avatar (artist or venue
  `photoUrl`, organiser `logoUrl`, else up to two initials, `followInitials`, in
  `bg-accent text-accent-foreground`; `alt=""`), the name in bold linking to the page, a muted
  line from `followSecondLine` (type label, or the artist's instrument via `artistTagline`, then
  the city), and a pill that reads "Following" and turns to "Unfollow" in destructive tokens on
  hover or keyboard focus. Its aria-label is `unfollowLabel(name)`. A tap on a touch screen
  unfollows at once; the Undo toast is the safety net. The share switch (venue and organiser rows)
  sits small under the lines.
- **`/me/following` has tabs, not stacked groups.** `followingTabs(groups, requested)` (`lib/follow.ts`)
  returns one tab per non-empty group, labelled with the group heading and its count ("Venues
  (1)"), and the selected key. The selected tab is `?tab=artists|organisers|venues`, a query
  parameter and not client state, so it works without JavaScript and is linkable. A missing or
  invalid value, or a tab with no follows, selects the first non-empty group. With one group there
  is no tab bar. Tabs are `Link`s in a row that scrolls sideways (`overflow-x-auto`), 44px tall,
  with a 2px `primary` bottom border and `aria-current="page"` on the active one. The unfollow,
  Undo and share forms post to `followingTabHref(selected)`, so they return to the same tab. The
  group heading stays as an `sr-only` `h2`.
- **Row data is one batch read.** `follow.mine` calls `Follow.getFollowTargetCards(follows)`
  (`core/domain/follow`): one `batchGetAll` per type, so unprocessed keys are retried, never
  dropped. It returns image, city and instrument only. A missing or soft-deleted target has no
  card, so its row shows the stored name and initials. The router adds `imageUrl`, `city` and
  `instrument` (each `null` when unknown) through `toMyFollowRow`; it never returns a record.
- The public follower count label (`followerCountLabel`) is from Copy; it is hidden at 0.

### Venue QR Follow: scan page

Phase 3: `/q/:code`, its follow screen, sign-in carryover, confirmation, add a concert, privacy
page. Copy strings are in `lib/qr-scan.ts` (`QR_COPY`), verbatim from `copy.md`.

- **Resolution is core and pure.** `venue-qr/resolve.ts` classifies events (live, later today,
  upcoming) from `LIVE_WINDOW_*`. Live is an instant window, so a concert that crosses midnight
  still resolves, and "later today" is the date in the event's own zone. With a code `spaceId`,
  events of that space plus events with no space are candidates. `venue-qr/scan.ts` (`resolveScan`)
  reads the code, follows a merged venue, reads events (`listEventsByVenue` now takes `range` or
  `from`) and returns a trimmed view. `qr.resolve` is public and returns a state, never an error,
  for an unknown, unassigned or retired code.
- **Scans.** `resolveScan` counts every existing code, retired ones too. The count starts first,
  runs beside the other reads and is awaited with errors swallowed (a Lambda can freeze after the
  response, so a truly detached promise may never run). Only a call with `count: true` counts:
  the `/q/:code` document loader sends it, and the add-a-concert page reads without it.
- **Route** `routes/q.$code.tsx`. Always `Cache-Control: private, no-store`, redirects too. No
  site header or footer on `/q/` (`root.tsx`). An unassigned code sends a moderator to
  `admin.rasika.life/qr/{code}/assign` (`adminAssignUrl`, built from the request host, so a stage
  gets `admin.dev.rasika.life`). A retired code redirects to the venue page, else `/events`.
  `?event=<id>` opens one event's follow screen from the picker or the later list, `?venue=1`
  opens the venue-only screen.
- **Follow form works without JavaScript.** Toggles are checkboxes, the share box of a venue or
  organiser shows through the CSS `peer-checked` rule, and "Follow all" is a submit button that
  JavaScript turns into "tick every row". `buildSelection` makes the `follow.bulkSet` targets:
  nothing is followed or shared unless ticked, "Follow all" never ticks a share box, share is sent
  only for a followed venue or organiser and only when it changed (so an old consent is not
  stamped again), and a followed row that is now unticked is an unfollow. A signed-in reader who
  already follows every row goes straight to confirmation.
- **"Share with all of these"** (decisions.md 19) is a client-only shortcut above the rows. It
  renders after hydration, so it is absent without JavaScript. It shows only when two or more
  venue or organiser rows are toggled on, and is never pre-ticked. Ticking it ticks every visible
  share box, unticking clears them, and its state follows the boxes (`indeterminate` for some).
  It has no `name`, so it posts nothing: consent is still per target. The rules are pure in
  `lib/qr-scan.ts` (`shareEligibleKeys`, `shareAllState`, `showShareAll`). The label is not in
  the Copy tab yet.
- **Sign-in carryover.** A signed-out submit stores `qr_intent` (`lib/qr-intent.server.ts`,
  react-router cookie signed with the `QrIntentSecret` SST secret, `exp` inside the payload,
  HttpOnly, SameSite Lax, 15 minutes) and goes to `/auth/login?redirectTo=/q/{code}`.
  `auth.callback.tsx` calls `finishQrIntent`: it applies `follow.bulkSet` with the new access
  token and lands on `/q/{code}/done`. A missing or expired cookie falls back to
  `post_login_redirect`, which is `/q/{code}`. A cancelled sign-in goes to
  `/q/{code}?signin=cancelled`, a failed save to `?error=save`; the scan page reads the cookie
  once to put the ticks back and clears it. **The cookie is bound to the sign-in attempt**: it
  holds a random `nonce`. The openauth client makes its own OAuth `state` and cannot take ours,
  so `/auth/login` copies the cookie's nonce into the session it already writes for the PKCE
  challenge (`qr_nonce`), and the callback applies the intent only when the two match. The
  callback clears the cookie at the end of every sign-in, applied or not. **CloudFront forwards only whitelisted cookies**, so `qr_intent` is in the cache
  policy list (`infra/site.ts`). That adds it to the cache key. `/q` is `no-store`, so no cached
  page depends on it; only a reader who is mid sign-in gets a separate cache key for 15 minutes.
  Set the secret with `sst secret set QrIntentSecret <random>` on each stage before deploy.
- **Confirmation** `routes/q.$code_.done.tsx`. What was followed travels as `?t=type:id,...`
  (ids only; names are read from `follow.mine`). Concert book calls `concertLog.upsert`. The
  WhatsApp card has its own unticked consent (`whatsapp-v1`), validates 10 digits, and "Not now"
  calls `notify.dismissWhatsappPrompt` so it never shows again. `notify.ts` holds only
  `setWhatsapp` and `dismissWhatsappPrompt` for now. `notify` is in `PRIVATE_ROUTERS`. Phase 7
  has a marked slot for the push button.
- **In-app browsers** (`lib/in-app-browser.ts`): a signed-out reader in WhatsApp, Instagram,
  Facebook and similar sees "Open in your browser to continue". The WhatsApp webview on iOS sends
  a plain Safari agent and cannot be detected.
- **Add a concert** `routes/q.$code_.add.tsx`, `event.submitFromQr`. Needs sign-in. Creates a
  draft, submits it, and approves it only for an owner grant on the named organiser when the
  organiser has `verifiedAt` (`mayAutoApprove`). The organiser is matched by exact name; an
  unknown name stays as text on the event. The poster option links to `/events/new`, which cannot
  take a venue, space or date yet.
- **Rate limit** is in the app, not at the edge (decisions.md 17; the WAF was dropped for cost).
  `qr.resolve` takes an optional `clientIp`. On a call with `count: true` and an IP it counts
  `scan-ip#<ip>` through `hitRateLimit` (`core/src/shared/rate-limit.ts`, an atomic `ADD` on a
  per-key per-minute item, `expiresAt` set for TTL, fails open): over `SCAN_RATE_LIMIT_PER_MIN`
  (300 a minute; carrier-grade NAT puts a hall's phones behind one IP) it returns
  `{ state: 'rate-limited' }`, and the `/q/:code` loader sends HTTP 429 with `Retry-After: 60` and
  the "Too many scans" state. No IP means no limit. `/done` and `/add` read without `count`, so
  they are never counted. The web server reads the IP with `clientIpFromHeaders`
  (`lib/client-ip.ts`): `x-rasika-client-ip`, then `CloudFront-Viewer-Address`, then the first
  `X-Forwarded-For` entry. The first header is set by the CloudFront viewer-request function from
  `event.viewer.ip` (`infra/site.ts`, `tagClientIp`), which overwrites any client value and is
  forwarded without joining the cache key (the origin request policy sends all viewer headers
  but Host). A caller of the public tRPC URL can lie about `clientIp`; that only moves their own
  requests to another bucket. **Trade-off:** a flood still invokes the web Lambda and tRPC before
  it is refused, so this caps DynamoDB writes and scan counts, not Lambda cost. A WAF rule would
  stop it at the edge; it is on the backlog.
  `follow.bulkSet` is also limited to 30 calls a minute per user (`FOLLOW_BULK_LIMIT_PER_MIN`),
  over the limit it is `TOO_MANY_REQUESTS`. The page's `headers` export forwards the loader's
  headers (`Retry-After`, the cleared `qr_intent` cookie) and forces `no-store`.
- `TODO(spec)`: "Publish concert" for a verified owner cannot be shown before submit; the button
  always reads "Submit for review" and the result page says which happened.
### Venue QR Follow: email

Phase 5: the weekly digest, the day-before reminder, preferences and unsubscribe. Email only.
Push is phase 7 (next section).

- **Matching** is pure, in `domain/notification/match.ts`; `run.ts` loads data and builds plans
  (`planDigests`, `planReminders`), with every read injected (`NotifyDeps`) so tests need no
  table. Events in the window come from `byStatus` (`data.ts`, a day wider each way, cut on
  instants). Targets per event are venue, organiser and each `EventArtist`. Followers are read
  once per distinct target per run. RSVPs come from the `Rsvp` primary index. Users, concert-book
  rows and artists are batch reads. Nothing runs once per follower.
- **Rules.** `REASON_WEIGHTS` score an event. Digest: next 14 days, at most 15 events (highest
  score kept, then sorted by date), "See all N" link past that, nothing sent when empty, and a
  user mailed in the last 5 days is skipped so a retried run cannot send twice. Reminder: events
  that start tomorrow by the event's own clock (`startsTomorrow`, never Lambda time), at most 3
  by score, RSVPed events always sent outside the cap. A concert-book event is dropped before the
  cap, **for reminders only** (the Spec asks for it there). Preferences: `notifyDigest` or
  `notifyReminder`, and `notifyEmail`.
- **Push seam.** `reminderChannel(user, hasPushSubscription)` is the one place that picks
  `email` or `push`. `NotifyDeps.loadPushUserIds` and `deliverReminders` handle push since phase 7.
- **Sender.** `NotifyEmail` in `infra/notify.ts` is a second `sst.aws.Email` on the root domain
  (`rasika.life`, or `<stage>.rasika.life`), with its own configuration set and SNS topics for
  bounce and complaint. Mail is `rasika.life <concerts@rasika.life>`, reply-to
  `hello@rasika.life`. `Email.sendBulk` (core) uses SESv2 `Content.Simple.Headers` for
  `List-Unsubscribe` (https only, no mailto: nothing processes one) and `List-Unsubscribe-Post: List-Unsubscribe=One-Click`.
  The SES suppression list is per AWS account, so a complaint on a digest also suppresses that
  address for Classes and approval mail. `infra/email.ts` says so.
- **Bounce and complaint.** `notifyCrons.emailEventsHandler` reads the SNS message
  (`addressesToSuppress`: permanent bounces and complaints only) and sets `notifyEmail = false`
  for the user with that address.
- **Crons** (`infra/notify.ts`, handlers in `packages/scripts/src/notifyCrons.ts`): digest
  `cron(30 14 ? * SUN *)` (20:00 IST, owner's choice 2026-12-03), reminder `cron(30 12 * * ? *)`
  (18:00 IST), both UTC. Each batch
  of 5 sends in parallel, one failure never stops the run, and `digestLastSentAt` is set after a
  send.
- **Templates** `packages/email/emails/weekly-digest.tsx`, `day-before-reminder.tsx`, built by
  `weeklyDigestEmail` and `dayBeforeReminderEmail`. Event links are `/events/<id>` with UTM
  (`utm_source=email`, `utm_campaign=weekly_digest` or `day_before_reminder`, `utm_content` the
  event id). Dates are `Sat 16 Nov`, times `6:00 pm`, in the event's zone.
- **Unsubscribe token** (decisions.md #3). The link is `/unsubscribe/<base64url(userId.kind.token)>.<hmac>`,
  signed with `UnsubscribeSecret`. The HMAC binds the kind, so a digest link cannot become an "all"
  link. `User.unsubscribeToken` is rotated on use, so a used link, and the other links in the
  same email, stop working. The user id is in the link, so no index on the token is needed.
  Verification runs in tRPC (`notify.checkUnsubscribe`, `notify.unsubscribe`, both public),
  because web has no database access. So `UnsubscribeSecret` is linked to tRPC and the two crons,
  not to web.
- **GET shows, POST acts.** Link scanners open links before the reader does, so a GET that
  unsubscribed would unsubscribe people who did nothing. `/unsubscribe/:token` shows a button on
  GET and does the work on POST. Gmail's one-click is a POST to that same URL with
  `List-Unsubscribe=One-Click`: it lands in the route action, needs no session or CSRF token and
  gets a plain page back. The response is `private, no-store`.
- **`/me/notifications`** (`routes/me.notifications.tsx`): four toggles, the WhatsApp row (Add,
  "{number} (not yet confirmed)", Remove number) and the "Settings saved." toast. The push toggle
  subscribes or unsubscribes this device (phase 7). `notify` is in `PRIVATE_ROUTERS`.
  The Add form calls `notify.setWhatsapp`, which phase 3 builds; the route casts the client until
  the two `routers/notify.ts` files are merged.
- **Owner runbook** (before the first send):
  1. Deploy. SST writes the DKIM CNAMEs and `_dmarc.rasika.life` for the root domain. If a
     `_dmarc.rasika.life` record already exists, remove it first or the deploy fails.
  2. Check in the SES console that the `rasika.life` identity shows Verified and DKIM Successful.
  3. Request SES production access (us-east-1). In the sandbox mail goes only to verified
     addresses.
  4. `sst secret set UnsubscribeSecret <long random value> --stage prod`, then redeploy.
  5. Send a test digest to a Gmail address and check the Unsubscribe button in Gmail.
- The "reminders" unsubscribe clears `notifyReminder`, which stops push reminders too; Copy says
  "You won't get day-before reminders any more." Turning push on (`setNotifyPrefs` with
  `notifyPush: true`, which `notify.subscribePush` calls) turns `notifyReminder` back on, so
  nobody is stuck (owner decision 16).

### Venue QR Follow: web push

Phase 7: the day-before reminder goes by web push for users who subscribed, else by email.

- **Service worker.** `packages/web/public/sw.js` gained `push` and `notificationclick` handlers
  and nothing else. The payload is `{title, body, url, tag}`; a click opens `url` on our own
  origin only. Caching is unchanged. The pre-commit hook bumps `CACHE_NAME`.
- **Payload** (`domain/notification/push.ts`, `buildReminderPush`). Copy strings. One event: title
  `Tomorrow at {time}`, body `{title}, {venue}`, opens `/events/<id>` with `utm_source=push`. Two
  or more: `{count} concerts tomorrow`, `{t1}, {t2} and more`, opens `/me/following`. Times are
  in the event's own zone. The same `tag` replaces an earlier reminder on the device.
- **Sending** (`sendPushToUser`, all outside calls injected). It sends to every subscription the
  user has. `410 Gone` and `404` delete that `PushSubscription`. Any other error keeps the row
  and counts as failed. The cron handler (`notifyCrons.ts`) supplies `web-push`, TTL 12 hours.
  If the VAPID keys are missing, push is off and reminders go by email.
- **Channel.** `reminderChannel` is unchanged. `loadPushUserIds` now reads `PushSubscription`
  rows (one query per user, 8 at a time). `deliverReminders` sends a `push` plan by push. If no
  device took it (all failed, or the last one was just deleted) it falls back to email when the
  user has `notifyEmail` on and an address. If email is off, nothing is sent and the run counts a
  failure. This is a decision, not in the Spec: a dead subscription should not cost the reminder.
- **tRPC.** `notify.subscribePush` stores the endpoint (`put`, so the same browser stays one row)
  and sets `notifyPush = true`. Bad endpoint or keys is `PUSH_SUBSCRIPTION_INVALID`, returned as
  BAD_REQUEST. `notify.unsubscribePush` deletes this endpoint. If the user then has no
  subscription left, it sets `notifyPush = false`; with other devices left it stays on. The
  preference means "push on my devices", so it must not read on with nothing to send to.
  "Reminders" unsubscribe from an email link clears `notifyReminder`, which also stops push.
- **UI.** `components/push/push-button.tsx` on `/q/:code/done` and `PushToggle` on
  `/me/notifications`. Permission is asked only on a tap. `lib/push.ts` has the pure parts
  (`pushUiState`, iOS detection, key decoding, tested); `lib/push-client.ts` touches `navigator`.
  States: hidden (no key or no browser push), iOS not installed (Home Screen helper, no button),
  blocked, available, enabled. The state is read after mount, because the server cannot know it.
  The loaders pass `VAPID_PUBLIC_KEY` (public by design); unset hides the push UI.
- **Secrets** (`infra/notify.ts`). `VapidPublicKey` goes to RasikaWeb and the reminder cron as
  environment. `VapidPrivateKey` is linked only to the reminder cron.
- **Owner steps** (once per stage, before the first push):
  1. `npx web-push generate-vapid-keys`.
  2. `sst secret set VapidPublicKey <public key> --stage prod` and
     `sst secret set VapidPrivateKey <private key> --stage prod`.
  3. Deploy. Changing the keys later orphans every stored subscription (they are bound to the
     old public key). They then fail and are deleted, and users fall back to email.
  4. Subscribe on your own phone from a scan confirmation and check the next 18:00 IST reminder.

### Venue QR Follow: admin

Phase 4: the admin app, batch minting, PDF rendering, the `qr` and `space` routers, and the venue
QR panel. Copy is in `packages/admin/app/lib/copy.ts` (`ADMIN_COPY` is verbatim from `copy.md`;
`ADMIN_EXTRA_COPY` is copy.md's "Strings added after the build (12 Nov)").

- **`packages/admin`** is a React Router v7 app at `admin.rasika.life` (`admin.<stage>.rasika.life`
  off prod), `infra/admin.ts`. Same setup as Classes: fs-routes, `@rasika/ui` preset and tokens,
  the shared `rasika_session` cookie (`SESSION_COOKIE_DOMAIN`), `noindex`, `private, no-store`,
  `robots.txt` that disallows all. Every route calls `requireModerator` first: signed out goes to
  sign-in, any role below moderator gets a plain 403 page. That gate is a convenience. The tRPC
  procedures are `moderatorProcedure` and refuse the call themselves. The issuer already allows any
  `*.rasika.life` redirect, so it needed no change. The app is linked to tRPC and auth only, not the
  table or the bucket (same reasoning as Classes: one write path, one authorisation story). Existing
  admin routes stay in `packages/web`.
- **Routes.** `/qr` (codes, filters, "Assign code" box, batches), `/qr/batches/new`,
  `/qr/batches/:id` (polls every 3 s while `pdfStatus` is `pending`), `/qr/batches/:id/assign` (bulk,
  up to 50, a label per code), `/qr/:code/assign`, `/qr/:code/edit?intent=label|reassign`,
  `/qr/:code/retire` (a confirm page, so it works without JavaScript). The venue typeahead loads
  every venue once (`loadVenueOptions`) and filters in the browser (`filterVenues`); spaces load per
  venue from `/api/spaces`. Pure helpers are in `lib/qr-admin.ts` with tests.
- **Bulk assign takes a label per code** (owner decision 18). The label is what a rasika reads as
  "You're at ...", and one batch is spread over several spots. `qr.bulkAssign` and
  `bulkAssignQr` take `items: [{ code, label }]` (1 to `QR_BULK_ASSIGN_MAX`, codes unique), and
  core checks every code before the first write as before. The page shows a label input beside each
  checkbox. Submit refuses a ticked row with no label and marks that row. "Fill labels" gives
  empty labels of ticked rows `${text} 1`, `${text} 2` (`fillLabels`, numbered by position among
  ticked rows; typed labels stay). It works without JavaScript: the button posts `intent=fill` and
  the action returns the rows, which seed the form state. With JavaScript it fills in the page.
- **`qr` router** adds `createBatch`, `rerenderBatch`, `listBatches`, `getBatch` (with a 5 minute
  presigned PDF url when ready), `list`, `get`, `assign`, `bulkAssign`, `updateLabel`, `reassign`,
  `retire`, `statsByVenue`; the `space` router has `list`, `create`, `update`. All are
  `moderatorProcedure`, except that `statsByVenue` and `space.*` also admit a member of the venue
  since phase 8 (see the sabha section). Core
  `ApplicationError`s map to NOT_FOUND, CONFLICT or BAD_REQUEST (`toQrTrpcError`). The `cause` does not
  cross HTTP, so the admin app branches on the loaded code status and shows the tRPC message.
  `rerenderBatch` and `qr.get` are not in the spec table: the "PDF failed. Try again" button and the
  assign form need them.
- **Cache.** `qr` and `space` are in `PRIVATE_ROUTERS`. The scan page is `no-store` and the only
  cached page that shows a code is the venue panel, which is moderator only. Assigning 50 stickers
  must not clear the CDN 50 times.
- **PDF rendering is `packages/qr`**, its own Lambda behind an SQS queue (`infra/qr.ts`,
  `QrRenderQueue`, batch size 1, visibility 6 minutes, 2 GB, 5 minutes). `createBatch` writes the
  batch and codes, then queues `{ batchId }` (`trpc/src/qr-render-queue.ts`, env
  `QR_RENDER_QUEUE_URL`). The renderer reads the codes from the table, writes
  `qr-batches/{batchId}.pdf` to the private bucket and sets `pdfStatus` and `pdfKey`. A failure sets
  `failed` and is not rethrown (SQS would retry a stable fault). A re-render keeps every code.
  The private bucket is new, `PrivateFiles` in `infra/qr.ts`, with a 7 day rule on `exports/`. It is
  not the public posters bucket and not the Classes uploads bucket. Presigned reads go through
  `getQrBatchPdfUrl` in core, which checks the `qr-batches/` prefix.
- **Kannada shaping.** pdf-lib has no shaping. `@pdf-lib/fontkit` was tried first and its Indic
  shaper throws `regeneratorRuntime is not defined` on the Kannada line in Node. So text is shaped
  by HarfBuzz (`harfbuzzjs`, WASM) and drawn as vector outlines (`src/typesetter.ts`). Conjuncts
  (ಲ್ಲಿ, ಸ್ಕ್ಯಾ) were checked on a rasterised page. The PDF holds paths, not text, so a printer cannot
  substitute a font. Cost: the text cannot be selected, and the files are large (200 table tents is
  about 22 MB). Fonts are Noto Sans and Noto Sans Kannada, variable TTFs from the google/fonts repo
  (OFL, licences beside them, `fetch-fonts.sh`), read from `QR_FONTS_DIR` (`/var/task/fonts`).
  `harfbuzzjs` is `nodejs.install`ed because `hb.js` reads `hb.wasm` from disk.
- **Layouts** (`src/layout.ts`): sticker 100 mm, four to a sheet in a 2 by 2 block; table tent is
  one A4 trim folded across, the upper half turned 180 degrees so both faces read upright; poster
  is A4. QR is error correction M with a 4 module quiet zone, drawn as one path (`qr-path.ts`).
  Strings are verbatim from copy.md (`src/copy.ts`). A test decodes every code back from its
  matrix with `jsqr`.
- **Look** (`src/palette.ts`, the DESIGN.md tokens): the whole face is `hall-light`, full bleed. A
  `fired-earthenware` band runs to the top and side edges and is sized to the headline, which is
  `warm-white`. Body, Kannada line and "Free. No app needed." are `ink`. "Code ..." and
  `rasika.life` are `fired-earthenware`. The QR sits on a `warm-white` panel (the quiet zone is
  inside it) with `lamp-black` modules, never coloured. No gradients, no ornaments. A test checks
  QR contrast (ratio 15 or more) and text contrast. On the tent, the top of each face is the fold,
  so the two bands meet there as one band and the fold carries no white line.
- **Bleed**: every face runs 3 mm past trim on every side. Text and the QR panel stay at least
  5 mm inside trim. Each page sets `TrimBox` and `BleedBox`, so a vendor reads the trim from the
  file. Pages have a 9 mm slug outside the bleed with crop marks (1.5 mm clear of the bleed, 4 mm
  long). Tent and poster pages are 228 x 315 mm (A4 trim plus slug); the tent also has fold ticks.
  The sticker sheet is 224 x 224 mm, not A4: two 100 mm stickers with 3 mm bleed on the outer
  sides need 206 mm plus a 6 mm gutter, so four bleeding stickers cannot fit A4 width (212 mm
  before any mark). Trims sit at 9 to 109 mm and 115 to 215 mm on both axes; the 6 mm gutter lets
  neighbouring bleeds meet without overlap; marks sit on all four trim lines of each axis.
- **Colour for the vendor**: the PDF is RGB, as the design tokens are. A vendor converts to CMYK,
  and the orange may shift slightly. Order a proof print before a big run.
- **Measured locally** (Apple silicon, 200 codes): sticker 3.1 s (7.6 MB), table tent 10.4 s
  (22 MB), poster 5.1 s (11 MB). The limit is 60 s.
  `pnpm --filter @rasika/qr sample <format> <count> <out.pdf>` renders a sample.
- **Venue QR panel** on `/venues/:venueid` (`components/VenueQrPanel.tsx`), moderators only. The
  loader asks `qr.statsByVenue` only for a moderator, so the signed-out page that is cached for
  everyone carries no panel data. A moderator's document is `private` already. Actions link to the
  admin forms (`panelActionUrl`). Columns follow the spec table. Retired codes are listed, muted.
- **ChangeHistory** is written by core on assign, bulk assign (one per code), relabel, reassign and
  retire (`venue-qr/index.test.ts`).

Owner steps:

1. Deploy creates the `admin.` site, the queue, the renderer and the `PrivateFiles` bucket. The new
   site needs DNS: the stage domain helper already points `admin.<stage>` at the zone, so no manual
   record is expected. Check `admin.rasika.life` loads and that a moderator account is let in.
2. First print run checklist. Have a native Kannada speaker review both Kannada lines (`copy.md`,
   `packages/qr/src/copy.ts`). Print one sticker sheet and one tent at 100 percent, no "fit to
   page", and check the Kannada at sticker size, the crop marks and the fold. Scan from 1 m on a
   mid-range Android phone. The sticker QR has a 61 mm box (`mm(61)` in `packages/qr/src/layout.ts`;
   it was 64 mm before the bleed margins of 2026-11-12) and about 48 mm of data area, so 1 m is
   the limit. If it fails, use the tent or poster at counters and keep stickers for close doors.
   Download the batch PDF only through the admin page (the link lasts 5 minutes).

### Venue QR Follow: sabha dashboard

Phase 8: `sabha.rasika.life`, the `partner` router, invite acceptance, the Verified badge and the
follower export. Copy is in `packages/sabha/app/lib/copy.ts` (`SABHA_COPY` verbatim from
`copy.md`; `SABHA_EXTRA_COPY` is copy.md's "Strings added after the build (12 Nov)").

**Owner decisions made by the orchestrator for this phase** (not in the Spec):

- "Stopped sharing this month" needs data the model lacked. `Follow.shareWithdrawnAt` is optional.
  `setFollowShare` sets it when sharing goes from true to false, and removes it with `.remove()`
  when sharing is granted again (rule 8). Switching off what was already off writes nothing, so it
  cannot start a new month's count. The count is the follows of that target whose
  `shareWithdrawnAt` is in the current IST month. It is a number, never names. An unfollow deletes
  the row, so that follower drops out of the count. `moveFollows` carries the field on a merge.
- The per-organiser review switch is `Organiser.requireEventReview` (optional boolean). Only
  moderators set it (`partner.setEventReview`, on the admin partners page). With it on, an
  owner's new events wait for a moderator. `mayAutoApprove` reads it, so the scan page's "Add a
  concert" follows the same rule.
- **Only the invited target is verified** (owner decision 12, 2026-11-12). `Organiser.venueId` is
  the usual hall, often rented, and proves no ownership. A sabha that owns its hall gets a second
  invite for the venue. The Spec's "and on each venue it manages" is dropped.

**Access** (`packages/trpc/src/partner-access.ts`, `trpc.ts`). `checkPartnerAccess` is one pure
function, tested as a matrix (owner, viewer, non-member, moderator, admin, signed out). Three
procedures wrap it, and each reads `targetType` and `targetId` from the call's input
(`getRawInput`), so a procedure that names no target is a BAD_REQUEST:

| Procedure | Admits |
|---|---|
| `partnerProcedure` | a member (viewer or owner), or a moderator or admin |
| `partnerOwnerProcedure` | an owner, or a moderator or admin |
| `partnerStrictOwnerProcedure` | an owner only. Not a moderator |

`PARTNER_FORBIDDEN` is the error code, on a FORBIDDEN error (the formatter copies it from the
`cause`). `partner.exportFollowers` and `partner.updateProfile` use the strict variant: followers
consented to share with the sabha, not with staff, and "verified owners edit". This refusal is deliberate (owner decision 11, 2026-11-12): consent named the sabha, so
moderators get no export and no profile edit here. They edit through the existing admin and Edit
paths, and a sabha that wants help invites a moderator as a viewer. `qr.statsByVenue`
and `space.*` take a `venueId` and not a target pair, so they call `requireVenueAccess`
(`partner-guard.ts`): `space.list` and `statsByVenue` admit any member, `space.create` and
`space.update` an owner. A member of an organiser has no right to a venue's halls.

**`partner` router.** Moderators: `invite`, `revoke`, `members`, `setEventReview`,
`ownerPublishedEvents`. Any signed-in user: `mine`, `pendingInvites`, `acceptInvite`. Members: `overview`,
`profile`, `events`, `spacesForVenue`. Owners: `createEvent`, `updateEvent`. Strict owner:
`updateProfile`, `exportFollowers`. Not in the Spec table, added because a screen needs them:
`members`, `pendingInvites`, `acceptInvite`, `profile`, `events`, `spacesForVenue`, `createEvent`, `updateEvent`,
`setEventReview`, `ownerPublishedEvents`.

- **Invite email** (`packages/email/emails/partner-invite.tsx`, `partnerInviteEmail`,
  `trpc/src/partner-invite-email.ts`). One person's invite from the transactional identity
  ("Rasika.life" from `noreply@mail.rasika.life`), like the approval email, not the digest
  sender. Strings are verbatim from Copy. The button opens `SABHA_URL/invite?email=<invitee>`.
  A failed send is logged and returned as `emailSent: false`. The invite row is stored first, and
  sending again renews it for 14 days. There is no list of pending invites per target (invites
  are keyed by email), so the admin page shows the result of the send and the members.
- **Acceptance is an explicit tap** (owner decision 20, 2026-11-13). Sign-in never accepts an
  invite: the auth issuer (`packages/auth/src/issuer.ts`) does not touch `PartnerInvite`, so it
  never creates a `PartnerMember` or sets `verifiedAt`, and `infra/auth.ts` gives the issuer no
  site-cache permissions. Before this, every sign-in made an existing user an owner, and the
  first owner turned on the public Verified badge, unseen. Core (`partner-invite`):
  `listInvitesForUser` returns `pending` (unexpired, not accepted) and `expired`, found by the
  user's email, and skips a deleted target. `acceptInviteForUser(user, {targetType, targetId})`
  accepts one invite and returns `{member, verified}`. It finds the invite by the user's own
  email, so another address's invite is `PARTNER_INVITE_NOT_FOUND`; an accepted invite is not
  found either, so a revoked member cannot rejoin by replay. `acceptPartnerInvite` still
  checks the email (`PARTNER_INVITE_EMAIL_MISMATCH`) and expiry (`PARTNER_INVITE_EXPIRED`),
  follows `mergedIntoId`, and sets `verifiedAt` for the first owner. The `partner` router has
  `pendingInvites` (query, adds `inviterName`) and `acceptInvite` (mutation, `{targetType,
  targetId}`). The `/invite` page (`routes/invite.tsx`) lists each pending invite with its
  name, type, role and inviter, and a plain form post "Accept invite" per row; after it, "You now
  manage {name}." and "Open dashboard". With the link's address different from the signed-in one
  it shows the mismatch line (`inviteOutcome`) and no list. Expired invites show the Copy
  expired line. No invite: "There is no invite waiting for this account." `/` sends a user with
  no dashboard but an invite (pending or expired) to `/invite`. There is no Decline in v1; an
  unwanted invite expires after 14 days.
- **Verified badge** (`web/app/components/VerifiedBadge.tsx`, `lib/verified.ts`) on the public
  organiser and venue pages: "Verified", tooltip "Managed by {name} on rasika.life". It reads the
  stored `verifiedAt`, so the cached page is the same for every reader. The writes that set it
  clear the site cache: `partner.acceptInvite` calls `invalidateSiteCache` when its accept set
  `verifiedAt`.
- **Cache.** `partner` is not a private router: `updateProfile`, `createEvent`, `updateEvent` and
  `setEventReview` change public pages and clear the cache. `partner.invite`, `revoke`,
  `inviteViewer`, `revokeViewer`, `withdrawInvite`, `exportFollowers` and `acceptInvite` are in `PRIVATE_PATHS` (`acceptInvite` clears it itself,
  only when it set `verifiedAt`).
- **Profile** (`core/src/domain/sabha/profile.ts`). Verified owners only (`PARTNER_FORBIDDEN`
  when the target has no `verifiedAt`). The input is checked against
  `PartnerOrganiserProfileSchema` or `PartnerVenueProfileSchema`, both `.strict()`: a field outside
  the schema is refused, not dropped. The organiser's `venueId` and `venueName` are left out,
  because they decide which venue's QR numbers an organiser dashboard shows. Only changed fields
  are written (compared as JSON, so an unchanged address is not a change), and each real save
  writes one `ChangeHistory` row (`computeDiff` over the changed fields; entity type `organiser`
  or `venue`). A save that changes nothing writes nothing. The form cannot clear a field: a blank
  is left alone (core has no way to blank an optional field from it; rule 8).
- **Events.** `createOwnerEvent` and `updateOwnerEvent` are for an organiser's own events. A
  venue dashboard lists events and cannot add them. The event is stored with the venue and space
  chosen, in the hall's zone (`concertStart`, default `Asia/Kolkata`), under the organiser. It
  publishes at once through `approveEvent` when `mayAutoApprove` says so (owner, organiser has
  `verifiedAt`, review switch off), and then carries `Event.ownerPublishedAt`, which is what the
  moderator spot-check feed lists (`events/spot-check` in the admin app, `listOwnerPublishedEvents`:
  approved events from the last 30 days on, newest publish first). Otherwise it is `submitted`
  for the normal queue. A billed artist is linked only when one with that exact name exists; an
  artist is never created here. An event is edited only through its own organiser (a foreign id is
  `EVENT_NOT_FOUND`). **Edits while review is on** (owner decision 13,
  2026-11-12): when the organiser has `requireEventReview` and the event is already approved,
  `updateOwnerEvent` writes nothing to the live event. It returns `{ event, sentToReview: true }`
  after creating and submitting an `Edit` (`edit/service.ts`, the wiki path). An earlier edit of
  that owner still waiting is withdrawn first. The edit cannot express a cleared field (`updateEvent`
  drops nulls, rule 8), so a cleared space or city travels as `clearFields` in `proposedValues`, and
  the event handler in `edit/registry.ts` (`splitEventClears`, only `spaceId`, `spaceName`,
  `venueCity`) removes them with `.remove()` after `updateApprovedEvent`, which also applies the
  merged cast. The sabha form redirects with `?done=review`, which shows `eventsSubmitted`. Switch
  off, or event not yet approved: edits stay instant. Before an auto publish, `findLikelyDuplicatesOfEvent` runs (also in
  `submitFromQr`); a likely duplicate stays `submitted` for the moderator queue.
- **Hall renames** (owner decision 14, 2026-11-12). `updateSpace` (used by `space.update`) calls
  `cascadeSpaceNameUpdate` (`cascade.ts`) only when the name really changed. Events in that space
  whose start is still in the future take the new `spaceName`; past events keep the name the hall
  had then. Starts are compared as instants. It reads `byVenue` (no space in the key) and writes
  with `Event` patch (rule 7). A failure is logged and does not undo the rename.
- **Overview numbers** (`core/src/domain/sabha/rules.ts`, pure, tested). Months and days are IST
  (`istMonth`). Followers: total, new this month, sharing now, stopped sharing this month. The
  30 day trend is read from the follows that exist, so it is a view of today's followers and an
  unfollow lowers every day's total. Scans this week and the code table come from
  `statsByVenue`. A venue dashboard shows its own codes. An organiser dashboard shows the codes
  at its home venue (`Organiser.venueId`) and none without one, by owner decision 15: codes belong
  to venues, so a sabha renting a hall never sees other sabhas' scans there.
- **Export** (`core/src/domain/sabha/dashboard.ts`, `exportFollowers`). Reads follows of the
  target, keeps only `shareWithTarget = true`, loads those users, and writes
  `exports/{targetType}/{targetId}/{timestamp}.csv` (timestamp like `20261116T093000Z`) to the
  `PrivateFiles` bucket. Header exactly
  `name,email,whatsapp_number,whatsapp_verified,followed_at,source,followed`.
  `whatsapp_number` is `+91` and the stored 10 digits. `whatsapp_verified` is `Yes` or
  `Unverified`, blank with no number. `followed_at` is the IST date. `followed` is `venue` or
  `organiser`. A name or email that starts with `=`, `+`, `-`, `@`, a tab or CR gets a leading `'`
  so a spreadsheet does not run it as a formula. The link is a 5 minute presigned GET with
  `attachment` disposition. The audit row is written after the file is stored and before the link
  is returned. **Audit store:** a small entity, `PartnerExport` (pk `PARTNER_EXPORT#type#id`, sk
  `createdAt#userId`; user, row count and key; no GSI), not `ChangeHistory`. That log is read
  back as field diffs by rollback and state-at-time, and an export changes no field. The object
  expires after 7 days (lifecycle rule in `infra/qr.ts`); the audit row stays. There is no
  screen for the audit rows yet (`listExportAudit` reads them). Artists get no export.
- **Admin app.** `/sabhas` (labelled "Sabhas") searches organisers and venues by name (GET form, no JavaScript
  needed). `/sabhas/:targetType/:id` has the invite form (Email, Role (Owner, Viewer), Send
  invite, verbatim), the member list with revoke, the verified status, and for an organiser the
  review switch. `/events/spot-check` is the owner-events feed. Its strings are in Copy (12 Nov).

**`packages/sabha`.** React Router v7, same setup as `packages/admin`: fs-routes, `@rasika/ui`,
the shared `rasika_session` cookie, `noindex`, `private, no-store` on every document,
`robots.txt` that disallows all. Not linked to the table or the bucket: every read and write goes
through `RasikaTRPC`. Routes: `/` resolves (no dashboard shows "No access", one redirects into
it, several list), `/switch` (the header "Managing" select posts here), `/invite`,
`/:targetType/:id` (layout: one `partner.overview` call is also the access check, 403 or 404 on
failure) with `/profile`, `/events` (`/new`, `/:eventId`), `/spaces` (venue only), `/codes`,
`/followers`, `/export` and `/team`. Tabs and what a person may change come from `lib/sabha.ts`. An
organiser has no Spaces tab. A viewer and a moderator see every screen read-only; Export shows
"Only owners can download followers." to anyone but an owner. The export button is a form
posted with `reloadDocument`, so the browser follows the redirect to the file.

**Team tab and invites link** (owner request 2026-11-13, decision 21). The Spec says owners can
invite viewers, and until now only moderators could invite.

- **Header "Invites (n)"** (`components/shell.tsx`). The root loader reads `partner.pendingInvites`
  once per document and again after any action, and the header reads it with
  `useRouteLoaderData('root')`. The link shows only at one or more and goes to `/invite`. A
  signed-out visitor or any failure gives 0, so the link hides and the page still renders.
- **`/:targetType/:id/team`** is a tab for everyone. Members and invites waiting (unaccepted,
  unexpired, with the expiry date in IST). An owner also sees the invite form (Email, Send invite)
  and Revoke and Withdraw buttons. A viewer or a moderator reads it with a note. `lib/sabha.ts`
  decides which buttons show (`canRevokeMember`, `canWithdrawInvite`); the server decides again.
- **Procedures** (`partner` router, all three in `PRIVATE_PATHS`): `teamForTarget`
  (`partnerProcedure`), `inviteViewer`, `revokeViewer`, `withdrawInvite` (all
  `partnerStrictOwnerProcedure`: an owner of this target, not a moderator, who uses the admin app).
- **Core rules.** `inviteViewer` always writes a viewer invite, so an owner cannot create an owner.
  It refuses to overwrite a pending owner invite for the same email (a `put` would downgrade it).
  `revokeViewerMember` removes a viewer of this target only: never an owner, never the caller,
  never a member of another target. `withdrawPartnerInvite` removes an unaccepted invite only, and
  leaves an owner invite to a moderator. Same 14 day expiry and the same invite email as a
  moderator's invite (`sendPartnerInviteEmail`, transactional identity).
- **New index.** `PartnerInvite.byTarget` (gsi1, pk `targetType` + `targetId`, sk `email`, both
  required, rule 9) lists a target's invites. Rows written before it have no gsi1 keys and do not
  show until renewed. Nothing is deployed yet, so there are none in prod.
- **Focus rings.** The sabha and admin apps showed the browser's blue box on a clicked link. Both
  `globals.css` base layers now remove the outline on focus and draw a `ring` token ring on
  `:focus-visible` for links, buttons, selects and inputs. The header links, tabs and buttons also
  carry the same classes.
- The Team strings are in `SABHA_EXTRA_COPY`, marked "Not in the Copy tab yet".

Owner steps:

1. Deploy. This creates `sabha.<stage domain>` (`infra/sabha.ts`; prod `sabha.rasika.life`) and
   gives the tRPC function `SABHA_URL`. The issuer function is redeployed with the site cache
   permissions. Check `sabha.rasika.life` loads and a signed-in moderator sees "No access" (a
   moderator manages nothing until invited).
2. No new secret and no new bucket. `PrivateFiles` and its 7 day `exports/` rule came with the
   admin phase.
3. Invite yourself as an `owner` of one organiser from `admin.rasika.life/sabhas`, open the
   link in the email, and check: the dashboard opens, the Verified badge shows on the public
   organiser page (the cache clears on acceptance), a profile save writes a history row, a
   concert you add appears on `/events` and in the spot-check feed, and Export downloads a file
   with the right header.
4. A moderator can see an owner's profile edit in the entity's change history. There is no
   automatic undo.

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
### Venue QR Follow: review fixes

Fixes from the review after all eight phases.

- **Scan rate limit moved from WAF to the app (decision 17).** `infra/scan-rate-limit.ts` is
  gone and the distribution carries no web ACL. See "Venue QR Follow: scan page" for the per-IP
  limit and its Lambda-cost trade-off.

- **Owner links must be http or https.** `httpUrlSchema` (`core/src/shared/http-url.ts`) is used
  for `website`, `logoUrl`, `photoUrl` and `mapLink` in the partner profile schemas, because
  `z.string().url()` accepts `javascript:`. Public venue and organiser pages also pass these
  values through `safeHttpUrl` (`web/app/lib/safe-http-url.ts`), since older data or another write
  path may hold a bad value.
- **Reminders are idempotent and isolated (orchestrator decision).** `User.reminderLastSentOn`
  (optional `YYYY-MM-DD`, IST) holds the target day of the last reminder sent, the way
  `digestLastSentAt` holds the digest. `planReminders` puts `targetDay` (tomorrow in IST) on each
  plan and skips a user whose `reminderLastSentOn` equals it. `deliverReminders` records it
  through `markReminderSent` after a push or an email goes out; a failed record is logged and
  does not fail the send. Event times use `event.timezone || DEFAULT_TIMEZONE`. One bad stored
  event is logged and skipped in `planReminders` and `planDigests`, never aborting the run.
- **Owner event edit.** `updateOwnerEvent` sends `artists` only when the form sent the field and
  its names differ from the stored cast (`mergeOwnerCast`, `sabha/cast.ts`). Stored entries keep
  their id, role and title, new names are added, and only names the owner removed are dropped.
  The sabha form sends a blank field as `''` (cast emptied) and a missing one as absent (cast
  untouched). A cleared space and a city the new venue lacks are removed with `.remove()`
  (rule 8).
- **Batch gets.** `batchGetAll` (`core/src/shared/batch-get.ts`) retries `unprocessed` keys with
  backoff and throws if any remain. The follower export and the notification user and
  concert-book reads use it, so a consented row is never dropped silently.
- **Push endpoints** must be on `fcm.googleapis.com`, `*.push.apple.com`,
  `updates.push.services.mozilla.com` or `*.notify.windows.com` (https, no port, no credentials).
  Anything else is `PUSH_SUBSCRIPTION_INVALID`, so a stored endpoint cannot aim the sender at an
  internal address.
- **Merges** (`cascadeVenueMerge`, `cascadeOrganiserMerge`) copy `verifiedAt` (and an
  organiser's `requireEventReview`) onto the canonical when it lacks them, blanks only.
  `acceptPartnerInvite` follows `mergedIntoId` to the canonical target (up to 5 hops).
- **Follow attribution.** `bulkSetFollows` drops `qrCode` unless the code exists and is active,
  so `followCount` cannot be inflated for an arbitrary code. The follows still go through.
- **Dates.** `CalendarDateSchema` and `ClockTimeSchema` (`venue-qr/add-concert.ts`) check a real
  calendar day and a 24 hour time. The owner event, partner router and add-a-concert schemas use
  them, so `2026-02-31` is a validation error.
- **User records in API responses.** `unsubscribeToken` is a bearer secret and never appears in a
  response. `user.me` returns `withoutSecrets(ctx.user)`. `user.list` and `user.updateRole` return
  `toAdminListRow` (an explicit shape, WhatsApp masked as `+91 ••••• •2345` by `maskWhatsapp`).
  The full number leaves the server only through `user.adminDetail` (admin role), shown on
  `/admin/users/:userid`. Each call writes an audit row first, in the existing `ChangeHistory`
  store (`entityType: 'user'`, `action: 'view'`, the admin as `userId`), and a failed audit write
  means nothing is served. All in `core/src/domain/user/admin-view.ts`.

### Venue QR Follow: `/for-sabhas`

A public page where a sabha secretary asks for free QR codes. Route `routes/for-sabhas.tsx`.

- **Indexable.** Real title and description, canonical to itself, listed in
  `sitemap-static.xml` (`STATIC_SITEMAP_PAGES` in `lib/sitemap-static.ts`). No JSON-LD: the page
  claims nothing about a real organisation. A commented slot holds the future pilot photo and scan
  count; leave it empty until both are real.
- **Strings.** `FOR_SABHAS_COPY` (`lib/for-sabhas.ts`) holds all of them. The headline, three
  points, the labels "Sabha or venue name", "Role" and "WhatsApp number", and the next-step line
  are the owner's. "Email", the message template and the rest are plain wording marked "Not in
  the Copy tab yet (owner request 2026-11-13)". The file has no imports, so the footer and
  organiser pages can use it at no cost. Form reading is in `lib/for-sabhas-form.ts`.
- **The form opens WhatsApp. It sends no email and stores nothing.** Four fields: sabha or venue
  name (required), role (optional), WhatsApp number (required) and email (required, `z.string().email()`).
  The route action runs `parseSabhaRequestForm`. A bad form comes back as 400 with field errors.
  A good one answers 303 to `https://wa.me/<HELP_WHATSAPP_NUMBER>?text=<message>`
  (`sabhaWhatsAppUrl`; the number lives only in `lib/help-request.ts`). It is a plain form post, so
  it works without JavaScript, and it is a normal navigation, not `window.open`, which mobile
  browsers block. The visitor sends the message from their own WhatsApp. Responses are
  `private, no-store`. The number may carry `+91`, spaces or a leading 0 (`normaliseWhatsapp`),
  then is held to `WhatsappNumberSchema` (`core/src/domain/user/schema.ts`).
- **The message** is built by `buildSabhaMessage` (pure, tested): "Hello, I'd like free QR codes
  for {sabha}.", then "Role: {role}" (only if given), "WhatsApp: +91 {number}", "Email: {email}"
  and "From rasika.life/for-sabhas". The limits in `SABHA_FORM_LIMITS` (100, 60, 100) keep the
  link under 2,000 characters even for a name in Tamil, where each letter escapes to nine
  characters. "We'll message you on WhatsApp within two days" shows under the button, since no
  thank-you screen can show after the redirect. There is no honeypot and no rate limit: nothing
  is sent or stored on our side, so there is nothing to abuse.
- **Caching.** Signed out, the page is the shared document cached for a week. Signed in,
  `rasika_session` is in the cache key and the response is `private`, so the "Go to your
  dashboard" link (shown when `partner.mine` is not empty) never reaches another reader. The page
  never redirects. The form's responses are `private, no-store`.
- **Links.** "Already invited? Sign in" goes to `sabha.<domain>` (`sabhaOrigin`, built from the
  request host like `adminOrigin`). The footer's Community list and each organiser page carry a
  muted "For sabhas" link. The sabha app's "no access" screen (where an uninvited signed-in
  visitor lands) links back here. The app has no signed-out screen of its own: `requireUser`
  sends a visitor straight to Google.
