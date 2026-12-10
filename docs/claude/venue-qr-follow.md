# Venue QR Follow (phases 1 to 8, admin, sabha dashboard, `/for-sabhas`)

Moved out of `CLAUDE.md` on 2026-12-10 unchanged (headings one level down). `CLAUDE.md` keeps an index; read this file before working in the area.

#### Venue QR Follow: data layer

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

#### Venue QR Follow: follow everywhere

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

#### Venue QR Follow: scan page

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

#### Venue QR Follow: email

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

#### Venue QR Follow: web push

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

#### Venue QR Follow: admin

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
  table or the bucket (same reasoning as Classes: one write path, one authorisation story). The old
  `/admin/users` and `/admin/data` screens moved here on 2026-12-10 (admin role only, `requireAdmin`);
  the moderator queues stay in `packages/web` under `/moderator/*`.
- **The Users list is paged and searchable.** `user.list` takes `{ q?, page? }` and returns one page of 50 (`pageAdminUsers`, `@rasika/core/domain/user`): filtered by name or email, newest sign-in first, never-signed-in last. It still scans the whole user table on each call, since no index holds names; revisit if users pass a few thousand.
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

#### Venue QR Follow: sabha dashboard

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

#### Venue QR Follow: review fixes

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
  `admin.rasika.life/users/:userid`. Each call writes an audit row first, in the existing `ChangeHistory`
  store (`entityType: 'user'`, `action: 'view'`, the admin as `userId`), and a failed audit write
  means nothing is served. All in `core/src/domain/user/admin-view.ts`.

#### Venue QR Follow: `/for-sabhas`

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
