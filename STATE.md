# STATE

Open items only, newest first. History moved to `docs/plans/state-archive-2026-10.md` on
2026-10-21; runbooks live in `docs/research/`.

## 2026-12-10: Admin migration done in code, not deployed

Users and bulk CSV Data moved from `rasika.life/admin/*` to `admin.rasika.life/users` and `/data`
(admin role only). Old `/admin/*` URLs on the site 301 to the new origin; the header's Manage
links point there. The moderator screens (`/moderator/*`) stay in `packages/web`. Typecheck,
tests and both builds pass; nothing deployed or pushed.

Next step: deploy, then as an admin open `admin.rasika.life/data/raga`, download the CSV, and
open `/users` and one user. Check a moderator gets "No access" on both.

## 2026-11-26: Design critique fixes, merged to `main` and deployed

Ten commits: Indic fonts and `lang`, swara strip scroll, floating buttons, Concerts nav, lyrics
script switch, raga page names and order, artist concert rows, Badge span, error page copy,
organiser events first. Merged as `de06ade8e` and deployed to prod by hand on 2026-11-26 (GitHub CI minutes ran out). Checked live: the CSS has
Noto Sans Tamil, and "Concerts" is in the nav.

Next step: on a phone, open a raga page, a composition page and an artist page. Check the swara
strip scroll, the Lyrics script switch and the artist rows.

Left from the critique (`~/codes/critiques-2026-11-26/rasikalife.md`): Bindumaalini spelling in the
description text (data), home hero (P2-15), footer links focusable while hidden (P2-16), footnote tap
targets (P2-9), composition "unknown" rows (P2-6), logged performances move (P2-7), side stripe on
sloka quotes (P3-1).

## 2026-11-12: Venue QR Follow, all phases built

Deployed to prod by 2026-11-13 (admin, sabha and the /for-sabhas form are live; redeployed
2026-11-16 with the design audit fixes). The steps below are kept until each is confirmed done.

Spec, copy, build notes and owner decisions: `docs/plans/261112-01-venue-qr-follow/`. Each phase has
a `### Venue QR Follow` section in `CLAUDE.md`. Checked 2026-11-26: `admin.rasika.life`,
`sabha.rasika.life` and `/for-sabhas` answer 200, so the secrets are set and the deploy ran. SES:
`rasika.life` is verified, DKIM passes, and the account has production access. Tests pass (core 2239, web 518, trpc unit 115,
admin 27, sabha 32, qr 10, email 19). Typecheck counts are unchanged (core 7, web 21). The web,
admin and sabha builds succeed.

Next, in order (steps 1 to 3 of the old list are done: secrets, deploy, SES):
1. Smoke test in this order:
   - In admin, make a batch of 4 stickers and check the PDF, including the Kannada line at
     sticker size.
   - Assign a code and scan it signed out: Google, then the confirmation screen.
   - Check `/me/following` and `/me/notifications`.
   - Invite yourself as an owner and open the sabha dashboard. Run an export.
   - Check the untested query paths named in the sabha section of `CLAUDE.md`.
2. Done 2026-12-03: **Digest time** is Sunday 20:00 IST (owner). Not deployed yet.
3. Before the first print run: a native speaker reviews the Kannada, and you scan a sticker from
   1 m (the QR box is 61 mm; it was 64 mm before the bleed margins).
4. Monetisation waits until sabhas use the QR codes (owner, 2026-11-26).

Backlog:
- **One search-select component across apps.** Three variants today: web `SearchSelect`
  (`components/SearchSelect.tsx`, single and multi; wiki edit forms, event verify), web
  `CompositionSearch` (concert log, also takes free text), and admin `VenuePicker`
  (`admin/app/components/venue-picker.tsx`, a search box plus a separate select). The sabha event
  form uses a plain select. Move `SearchSelect` into `packages/ui` (browser-only, no
  `@rasika/core`), let each app pass its own search function or endpoint, rebuild the other two
  on it, and retest every form that uses one.
- **WAF on `/q/*`**, dropped for the pilot on cost (decision 17). Pricing as of 2026-11-12: $5 a
  month per web ACL, $1 per rule, $0.60 per million requests, and every request to the
  distribution is billed, not only `/q/`. That is about $7 to $10 a month here. The scan page
  now uses an app-level per-IP limit (`hitRateLimit`), but a flood still invokes Lambda. Bring
  WAF back if `/q` sees abuse: the rule was `infra/scan-rate-limit.ts` (in git history, 1,500
  requests per 5 minutes per IP, 429 with the "Too many scans" body). Also compare CloudFront's
  flat-rate plans, which include WAF (Pro is $15 a month for 10M requests).

## 2026-11-26: SEO fixes, branch `seo/season-links-2026-11`, pushed to main

Built: 301 for old slugs (own commit, revert alone), season links to `/events/chennai` and
`/events/bengaluru`, `/chennai` and `/bengaluru` redirects, artist description with the next
concert, upcoming concerts at the top of the artist page, 10-raga description experiment,
sitemap index without empty alphabet letters, NUL bytes dropped from the HTML stream (a React bug, not data).
Details: CLAUDE.md (`stale-slug-redirect.ts`, `season-links.ts`, `html-stream.server.ts`).

Next, in order:
1. 2026-12-24: read the raga experiment (`docs/seo/raga-description-experiment-2026-11.md`).
   Then keep it or remove `OFFER_LED_RAGA_IDS`.
2. In Search Console, watch the old-slug URLs drop out and the canonical ones take the
   impressions (kapi first). Ask for a sitemap re-read.
3. Mid-January: the Chennai season wording turns itself off on 16 Jan. Nothing to do.
4. Open: three Gayana Samaja venue records (duplicates, not merged); events and festivals month
   sitemaps still list empty months; an artist's upcoming list is capped at 4, so the count
   reads "4+".

## 2026-11-11: SEO backlog branch `seo/backlog-2026-11`, not pushed or deployed

Built: `/carnatic/ragas/melakarta`, `/carnatic/ragas/janya`, `/carnatic/compositions/varnams`, composer
compositions title "<Name> Compositions and Lyrics", fixed the artist "View all compositions" link, static
sitemap entries. GA4 bot tag (`traffic_type = suspected_bot`, `bot-fingerprint.ts`).

Next, in order:
1. Merge and deploy. Open the three list pages and Purandara Dasa's `/artists/<slug>/compositions` in a
   browser. `janya` and `varnams` scan the whole table on a cold cache; check the response time.
2. Owner: GA4 data filter, Testing state first (CLAUDE.md, "GA4 bot traffic"). Check Testing data after a few days.
3. Not done: composer compositions pages are not in the sitemap; varnam type is only as complete as the data.

## 2026-10-27: raga sources and depth, deployed to prod 2026-11-11, not yet checked in a browser

Plan: `docs/plans/261027-01-raga-depth.md`. Built: the `source` domain, `citations` on raga,
the show-only-cited rule (rasa, time and season hide until cited), the new raga fields, phrase
validation, relatives, composition ranking by search volume, the search-volume CLI, the
WhatsApp request for help, and `research-ingest` keeping sources. Not tried in a browser.

Next, in order:
1. Deploy, then open a raga page with no citations (e.g. Kalyani) and check the request for
   help and the relatives. Mark `raga_help_request` a key event in GA4.
2. Import `docs/research/sources-2026-10.csv` (domain `source`), then
   `docs/research/bhairavi-ssp-2026-10.csv` (domain `raga`), dry run first. Open Bhairavi.
3. Run search volume for ragas, then compositions (CLAUDE.md, "Raga sources"). Reindex.
4. SSP ragas: DONE in prod 2026-11-03 for the 103 exact matches (sources sheet imported, melas
   and janyas applied, reindexed). Manifests and held items: `docs/research/ssp-ragas-2026-11.csv.*`.
   Undo: `ssp-undo --manifest <applied json>`. Not yet visible: deploy first (item 1).
   **Do not import `bhairavi-ssp-2026-10.csv` as is**: admin-csv-import replaces `citations` whole and
   would drop the 9 English citations SSP just wrote to Bhairavi. Merge its Tamil citations instead.
   Left: review the 16 held exact rows and 52 variant rows in `ssp-ragas-2026-11.csv`, the 47 held
   items, and the `movement` writing pass over `sspMovementFacts`.
5. SSP people: DONE in prod 2026-11-03. 23 artists created (Subbarama Dikshitar, Venkatamakhi,
   Ramaswami Dikshitar and 20 lesser composers), 10 updated (Tyagaraja, Muttuswami Dikshitar,
   Syama Sastri…), reindexed. Files: `docs/research/ssp-people-2026-11.csv.*`; undo with
   `ssp-people-undo --manifest <applied json>`. Left: the 94 blank rows in that sheet (Swati
   Tirunal, Ramadasa, Ponnayya and the loose matches), then Phase C, compositions.
   Compositions and people (phases B and C of `docs/plans/261103-01-ssp-import.md`) are not built.

## 2026-10-24: self-serve event listing, deployed to prod 2026-11-11, not yet checked in a browser

Built: the after-submit page, "List your event" entry points, the same-venue ±3h duplicate
check, `/my-events`, the approval email, and the verify step's "Please check" list. None of
it has been tried in a browser. Before deploying, submit one poster as a normal user and one
as a moderator, then approve the first and check the email arrives. SES may still be in
sandbox, which would send only to verified addresses. Check that first.

Deferred by the owner on 2026-10-24, each until real submitters exist:
- Auto-approve on `user.trustLevel` (exists, nothing sets it). Approval does not record
  whether a moderator edited the event, so "3 approved without edits" cannot be measured
  yet. Decide whether arangetrams and student recitals are in scope first.
- Upload before sign-in: needs an unauthenticated Gemini call, a per-IP limit and a way to
  attach drafts after sign-in.
- Organiser claim (`OrganiserMember`, like `ArtistClaim`): seed the top sabhas' events first.
- "Clone from last" on My events, for recurring series.

## 2026-10-24: venue addresses from posters, applied to prod

68 venues got address parts read off their own event posters
(`docs/research/venue-addresses-2026-10.csv`, one row per venue with the poster text), then
2 `venueType` fills, 35 PIN-centroid points, reindex. Prod now: city 126/150, PIN 92, coords 88.
Open, each needing a person's call:
- Merge: Ramanamaharshi Auditorium → Ramana Maharshi Heritage Auditorium; SRLKM Concert Hall ↔
  Sri Rama Lalitha Kala Mandir Hall; the two "Lecture Theatre 1" (St. John's). Check: Sri Vani
  Vidya Kendra / Sri Vanikala Kendra, MLR Convention / Cultural Centre, the two Mudaliar Sangam
  halls, the two Aksharam rows. Plus the pending rows in `venue-merge-2026-10-23.csv`.
- Do not merge: Bhairavi Sabha (Puducherry) into Indiranagar Sangeetha Sabha; the Shankarapura
  and JP Nagar Sringeri Maths. `dedup-places` proposes both.
- Re-point events: the Chennai concerts on Geri Care and Hamsadhwani (Bengaluru records);
  Samanwaya Dance Academy's event (poster says ADA Rangamandira); the events at JSS Chintana
  Mantapa, Bhagavatha Keerthi Dhama and Indian Heritage Academy Hall carry a shared schedule
  screenshot as their poster.
Next step: mark the merges in a `dedup-places` CSV and dry-run it.

Deployed 2026-10-24: approval now copies a poster's printed address onto a venue that has
none (`event.venueAddress`, verify-page address block, `cascadeEventAddressToVenue`). Not
tried with a real poster yet. Deferred: a weekly Gemini pass over older venues' posters
that writes a review list, not the record; build it only if venues still arrive empty.

## 2026-10-23: listing features (Kalaverse review), deployed 2026-10-24

Built: event times in the event zone with a zone label; /events with date pages
(`/events/today`, `/this-weekend`, `/this-week`), month calendar and "Free only";
`/<city>/concerts`; WhatsApp text with UTM tags; "≈ km away" for signed-in readers with a saved
location; artists Popular/Verified; accompanists on cards; "Listen on"; directions; sign-in now
returns to the page that asked. Plan: `docs/plans/261023-01-listing-features.md`.
In prod already: 53 of 145 venues geocoded (`geocode-venues --apply`, 6 map link, 47 PIN).

Live check 2026-10-24: all listing pages return 200 with Brotli, `/bangalore/concerts` 301s to
`/bengaluru/concerts`, the city list and the Popular sort already read the new index fields.
Next step: mark `whatsapp_digest` a key event in GA4, then check the new rows on a phone.

## Backlog (listing features)

- Artist and venue event lists grouped by month, with "show more months".
- Home page "Carnatic today" section from the upcoming listing.
- Follow artists and venues. Needs a delivery channel (an email digest) before it means anything.
- Venue "what's on" 14-day strip, once venues hold more than a few events.
- City naming: people search "bangalore" (260/month), not "bengaluru" (0); consider titling the
  city page "Bangalore" or making `/bangalore/concerts` canonical.
- A pre-built listing snapshot (S3, rebuilt on approval) once upcoming events pass ~1,000.

## Done 2026-10-21: tala, lyrics and content cleanup in prod

Talas 75 → 20 (record: `docs/research/tala-cleanup-2026-10.csv.applied.json`); 145 compositions
cleaned of scraped navigation, ashtapadi indexes and karnatik.com headers, with the 34 refused
bhajan sections respelled (`data/lyrics-junk/`); 74 English lines moved to `meaning` in 12
compositions; 14 duplicate content pages deleted; search reindexed (12,494 documents). Reader notes
worth a look (kept close to the source where unsure): Ambe Gauri aarti lines 2–4 follow the
standard aarti text; `jaya jaya narasimha` line 1 is Malayalam and a Panini line was guessed;
`nandAtmajAnanda`, `sAvaLE sundar` and `gurumUrti pAdamulE` hold guessed readings.

## Waiting on the owner's review

- **Venue merges that unlock the city pages:** `docs/research/venue-merge-2026-10-23.csv`. The
  venues 16 of 23 upcoming events use are name-only duplicates (The Gayana Samaja, a bare PCPA),
  so those concerts show no city or distance. Write `merge` in `decision`, then
  `pnpm prod-cli dedup-places --apply --file <csv> --dry-run`, then without `--dry-run`, reindex.
  The PCPA row is deliberately reversed from the report's suggestion: `mergeVenue` copies no
  fields, and the report would have kept the record without an address.
- **MLR Convention Centre** (venue `3KHmLJubyhp3S7RrEWyRd5pylsp`, 30 Oct concert) has no address.
  Brigade runs two (JP Nagar 7th Phase 560078, and Whitefield); confirm which before filling it.

- **Raga dedupe:** `docs/research/raga-dedupe-2026-10.csv` (67 suggested merges). Write `merge` in
  `decision`, then the commands in `docs/research/raga-dedupe-2026-10.md`: dry run, apply,
  reindex, `generate-melakarta-links`, commit the map, deploy. Also settle the two melakartas
  stored twice under different words (`tODi`/`hanumatODi`, `kAmavardhani`/`kAshIrAmakriya`) and
  the 184 janyas pointing at a merged-away parent; see the archive.
- **Lyrics respelling review:** five word swaps (`vArAmE`, `nAvalar`, `maDam`, `jAnAmitE`,
  `kamsAdi`) and `docs/research/lyrics-respelling-w10-review.md`.
- **carnatic-circle.com held rows:** blank `decision` in
  `docs/research/carnatic-circle-matches-2026-10.csv` (16 from the bhajan pass, ~60 title matches
  whose lyrics disagree). Then `source-csv`, `source-apply`, reindex. Raga scale disagreements:
  `docs/research/carnatic-circle-raga-report-2026-10.csv`.

## Open, needs a person

- **Records holding another song.** `data/lyrics-junk/report.csv` rows marked `other-song` (7)
  carry a karnatik.com header naming a different title; `ra~Ngamma mAjhI` holds a second song
  after "Some Variations to the above song". Split or retitle by hand.
- **Lyrics damage still stored:** 33 compositions with `�`; languages outside
  `LYRICS_LANGUAGES` (Sourashtra, Gujarati, Braj); a few karuNa ceyvAn entu / vanajAkSa notes.
- **Wrong cast roles on events:** Neyveli Venkatesh credited `vocal`, Shashank `tabla` on the
  `EventArtist` rows; fix in the event edit screen.
- **Artist records that are not people:** "Karnataka Kalashri", "Disciples of Mowna
  Ramachandra"; possible duplicate Bangalore Arjun Kumar / Arjun Kumar.
- **Stored scale damage:** `varies`, `M3`, `PN3`, subscript digits in a few raga scales
  (`research-ingest` prints them).
- **GA4 bot filter:** only in the GA4 UI; see the archive.

## Done, not yet verified after deploy

- **Talapettige** is live at talapettige.rasika.life (2026-10-22). Headers checked. Still
  untested on a real phone: install from the browser, then airplane mode, reopen and press Play.
- **Artist profile redesign** is live. Never confirmed: the backfills (`rebuild-repertoire`,
  `rebuild-featured`, `rebuild-collaborators`), `ArtistDenormRebuildCron` duration and memory,
  and junction rows with malformed `gsi1sk` (scan for values not starting `$eventartist_`).
  The deferred review items are in the archive.
- **Rasika Classes** is live at classes.rasika.life. No Google console change is needed: Google
  only redirects to `auth.rasika.life`, and the issuer already allows any `*.rasika.life`
  callback. Still untested: sign-in from the installed iPhone icon.
