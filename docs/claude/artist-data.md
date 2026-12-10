# Artist data: structure, historical artists, bios, enrichment, research

Moved out of `CLAUDE.md` on 2026-12-10 unchanged (headings one level down). `CLAUDE.md` keeps an index; read this file before working in the area.

#### Importing SSP people (`ssp-people-*`)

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

#### Artist structured sections, and why affiliations are a junction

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

#### Historical artists (people from published sources, such as SSP)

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

#### Extracting fields from one bio, in the wizard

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

#### Media kit: generating flowery copy *from* the fields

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

#### Bio structuring pipeline (`pnpm cli`, three steps, in order)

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

#### Filling artists (`pnpm cli enrich-artists`)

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

#### Researching artists (`research-batches --domain artist`)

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
