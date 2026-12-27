# Events, venues and organisers: crawl, dates, listings, enrichment, dedup, text card

Moved out of `CLAUDE.md` on 2026-12-10 unchanged (headings one level down). `CLAUDE.md` keeps an index; read this file before working in the area.

#### Poster-less events: text card and share image

An event with no poster shows a text card in the poster slot, and its share image is a generated card. Both are built from one pure function, `buildEventCardContent` (`@rasika/core/shared/event-card`): title (generic titles become the lead artist, then the venue), up to 4 artists with roles, `+N more`, date and time in the event's own zone, `venue, city`. An empty field is absent, never guessed.

- **Page**: `components/EventTextCard.tsx` is HTML (bordered card, labelled "Concert details"), not an image. The moderator "Replace Poster" uploader stays under it. Listing rows are unchanged.
- **Share image**: `/og/event/{id}` redirects to the og-image Lambda, which renders 1200x630 with `src/event-card.ts` (DejaVu Sans, which has the IAST diacritics; DESIGN.md dark tokens, AA checked in `event-card.test.ts`). S3 key `og-images/event/{id}-{hash of CARD_VERSION + card content}.jpg`, so an unchanged event costs one HEAD and a title, cast, time or venue edit gets a new key. The city comes from the venue record.
- **og:image order** (`eventOgImage`, `lib/og.ts`): `posterOgUrl`, `posterUrl`, festival poster, the text card, the generic `og-image.png`. Change `CARD_VERSION` in `card.ts` when the card's look changes.

#### Reading a poster is a background job

Gemini took 80 to 170 seconds a poster on 2026-12-11, and CloudFront gives up on a request at 30, so the page showed 504s while the drafts were still being made. `event.startPosterExtraction` now stores a `PosterJob` (`domain/event/poster-job.ts`) and invokes the `PosterExtract` Lambda (`trpc/src/poster-extract.ts`, no retries). `/events/new` asks `event.posterExtractionStatus` every 3 s (`web/app/lib/poster-job.ts`). The job id is the user and the file hash, so uploading the same file again while it is being read joins that job. The share target starts the jobs and redirects to `/events/new?job=…`, which waits for them. Re-extract and the Instagram URL path still call Gemini inside the request.

#### A poster the extractor cannot read

A failed extraction used to leave no record. Now, for an editor (not a moderator or admin), a failure calls `Event.queuePosterForRetry`: a draft titled `POSTER_PENDING_TITLE` with the poster, `posterUploadId` and `createdBy`. It shows in `/moderator/draft-events`, where **Re-extract** reads the poster again. The job ends as `queued`, and `/events/new` tells the user the poster "will be re-processed soon" and not to upload it again. The placeholder also saves the poster's file hash, and a re-upload of the same file reuses the live placeholder instead of adding another. (`checkPosterHash` still reports a duplicate only when a linked event is approved, so the upload itself is not blocked.) Events made by the poster pipeline keep that hash in `posterHash`, so Re-extract saves it again for the new events (drafts from before this have none and save nothing). A moderator's job ends as `failed` with a message, and they retry by hand. Gemini 500/502/503/504 errors are retried inside `gemini.ts` (`generateWithRetry`: two retries after 1 s and 3 s on `gemini-flash-latest`, then one try on `gemini-2.5-flash-lite`); a 429 is not retried there, because `crawl-extract` reads it. If all of that fails, there is no automatic retry: the "soon" is a moderator action. The Instagram URL path is unchanged.

Moderators see who contributed an event. `listSubmittedEvents` and `listDraftEvents` add `contributorName` (the user's name, from `createdBy`) and both screens show it in a "Contributed by" column.

#### Crawling event listing sites for posters and events (`crawl-*`)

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
   the upload's job runs `extractFromPoster(url, hint)` (Gemini, `domain/event/gemini.ts`),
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

#### Filling venues and organisers (`pnpm cli enrich-venues-organisers`)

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
`admin.rasika.life/data/<domain>/export`, edit the sheet, upload it back. Reindex search after a run.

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

#### Event dates: the year a poster does not print, and the form that could not save one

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

#### Deduplicating venues and organisers (`pnpm cli dedup-places`, two steps)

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

#### Event listings: filters, city pages, WhatsApp text, distance

`/events`, its date pages (`/events/today`, `/events/this-weekend`, `/events/this-week`),
`/events/<city>` and the city date pages (`/events/<city>/today|this-weekend|this-week`) are one page (`components/events/event-listing.tsx`) over one loader
(`lib/event-listing.server.ts`), which loads **every** upcoming event (`event.upcomingListings`,
23 in Oct 2026, 400 to 800 in the December season, projected fields) and filters in memory. A warm
Lambda keeps the list for 5 minutes (`event-listing.ts`). Revisit with a pre-built snapshot past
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
  branch is cached until midnight while the concert is ahead and for the week after it. `/events/<city>/<preset>` is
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
