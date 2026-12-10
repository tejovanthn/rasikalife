# Composition data: lyrics respelling and outside sources

Moved out of `CLAUDE.md` on 2026-12-10 unchanged (headings one level down). `CLAUDE.md` keeps an index; read this file before working in the area.

#### Respelling lyrics (`lyrics-batches` → reader → `lyrics-ingest`)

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

#### Composition sources, and importing an outside source (`source-*`)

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
