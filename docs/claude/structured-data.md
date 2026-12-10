# Structured data (JSON-LD)

Moved out of `CLAUDE.md` on 2026-12-10 unchanged (headings one level down). `CLAUDE.md` keeps an index; read this file before working in the area.

#### Structured data (JSON-LD)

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
