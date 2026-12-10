# Raga data: sources, thin pages, SSP import, dedup, research, tala cleanup

Moved out of `CLAUDE.md` on 2026-12-10 unchanged (headings one level down). `CLAUDE.md` keeps an index; read this file before working in the area.

#### Raga sources: a fact shows only when it is cited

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

#### Importing SSP into ragas (`ssp-*`)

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

#### Thin raga pages: `noindex`, decided from the record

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

#### Handing bulk research to an outside agent (`research-batches` → `research-ingest`)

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

#### Cleaning the tala table (`pnpm cli tala-cleanup`, two steps)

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

#### Deduplicating ragas (`pnpm cli dedup-ragas`, two steps)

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
