# Rasika Classes and Talapettige

Moved out of `CLAUDE.md` on 2026-12-10 unchanged (headings one level down). `CLAUDE.md` keeps an index; read this file before working in the area.

#### Rasika Classes: the credit ledger (`class-*` domains)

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

#### Rasika Classes: the app (`packages/classes`, `packages/ui`)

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

#### GA4 on Classes and Talapettige

Each app has its own GA4 stream (Classes `G-ZL00N9T3C6`, Talapettige `G-4PQ1H7Y008`) and loads gtag
through `components/analytics.tsx`, not the Firebase SDK that web uses. It sends only when
`VITE_STAGE` is `prod` and the browser is not driven (`navigator.webdriver`), and sends `page_view`
by hand on each route change. Classes paths hold learner and program ids, so they reach GA4;
keep ledger content out of any event parameter added there.

#### Talapettige (`packages/talapettige`)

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
