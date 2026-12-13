import { InvokeCommand, LambdaClient } from '@aws-sdk/client-lambda';
import {
  Artist,
  Auth,
  Event,
  EventArtist,
  EventListings,
  Festival,
  Organiser,
  PartnerMember,
  Search,
  User,
  Venue,
  VenueQr,
  VenueSpace,
} from '@rasika/core';
import { ApplicationError, ErrorCode } from '@rasika/core/constants';
import { TRPCError } from '@trpc/server';
import { z } from 'zod';
import { collectFound } from '../collect-found';
import { sendEventApprovedEmail } from '../event-approved-email';
import { assertNoLikelyDuplicates, likelyDuplicatesOfDrafts } from '../event-duplicates';
import { triggerReindex } from '../reindex';
import { createTRPCRouter, editorProcedure, moderatorProcedure, publicProcedure } from '../trpc';

const lambdaClient = new LambdaClient({});

/** Adds `contributorName` (who uploaded or submitted it) to each row, one lookup per person. */
async function withContributors<T extends { createdBy: string }>(
  items: T[]
): Promise<Array<T & { contributorName: string | null }>> {
  const ids = [...new Set(items.map(i => i.createdBy))];
  const names = new Map<string, string | null>(
    await Promise.all(
      ids.map(async id => {
        const user = await User.getUser(id).catch(() => null);
        return [id, user?.name ?? null] as const;
      })
    )
  );
  return items.map(i => ({ ...i, contributorName: names.get(i.createdBy) ?? null }));
}

export const eventRouter = createTRPCRouter({
  // === QUERIES ===

  get: publicProcedure.input(z.object({ id: z.string().min(1) })).query(async ({ input, ctx }) => {
    const event = await Event.getEvent(input.id);
    if (!event || event.status !== 'approved') {
      const h = ctx.event.headers;
      console.warn(
        `event.get not found [id=${input.id}] status=${event?.status ?? 'missing'} ua="${h['user-agent'] ?? '-'}" referer="${h.referer ?? '-'}"`
      );
      throw new TRPCError({
        code: 'NOT_FOUND',
        message: 'Event not found',
        cause: new ApplicationError(ErrorCode.EVENT_NOT_FOUND, 'Event not found'),
      });
    }
    return event;
  }),

  getDraft: editorProcedure.input(z.object({ id: z.string().min(1) })).query(async ({ input }) => {
    const event = await Event.getEvent(input.id);
    if (!event) {
      throw new TRPCError({
        code: 'NOT_FOUND',
        message: 'Draft event not found',
        cause: new ApplicationError(ErrorCode.EVENT_NOT_FOUND, 'Draft event not found'),
      });
    }
    return event;
  }),

  listUpcoming: publicProcedure
    .input(
      z
        .object({
          limit: z.number().min(1).max(100).optional(),
          nextToken: z.string().optional(),
        })
        .optional()
    )
    .query(({ input }) => Event.listUpcomingEvents(input)),

  // Every upcoming event with its venue's city and coordinates, for the listing pages, which
  // filter in memory. `from` is the start of the reader's day, so "Today" keeps a concert
  // that began this morning.
  upcomingListings: publicProcedure
    .input(z.object({ from: z.string().datetime({ offset: true }).optional() }).optional())
    .query(({ input }) =>
      EventListings.listUpcomingListings(input?.from ? new Date(input.from) : undefined)
    ),

  listPast: publicProcedure
    .input(
      z
        .object({
          limit: z.number().min(1).max(100).optional(),
          nextToken: z.string().optional(),
        })
        .optional()
    )
    .query(({ input }) => Event.listPastEvents(input)),

  byFestival: publicProcedure
    .input(
      z.object({
        festivalId: z.string().min(1),
        limit: z.number().min(1).max(100).optional(),
        nextToken: z.string().optional(),
      })
    )
    .query(({ input }) => Event.listEventsByFestival(input.festivalId, input)),

  byVenue: publicProcedure
    .input(
      z.object({
        venueId: z.string().min(1),
        limit: z.number().min(1).max(100).optional(),
        nextToken: z.string().optional(),
      })
    )
    .query(({ input }) => Event.listEventsByVenue(input.venueId, input)),

  byOrganiser: publicProcedure
    .input(
      z.object({
        organiserId: z.string().min(1),
        limit: z.number().min(1).max(100).optional(),
        nextToken: z.string().optional(),
      })
    )
    .query(({ input }) => Event.listEventsByOrganiser(input.organiserId, input)),

  byArtist: publicProcedure
    .input(
      z.object({
        artistId: z.string().min(1),
        limit: z.number().min(1).max(100).optional(),
        nextToken: z.string().optional(),
        // Omitted, this returns every event ascending — the whole run, which is what the
        // wizard's performances section lists. The profile and /events pass a side.
        when: z.enum(['upcoming', 'past']).optional(),
      })
    )
    .query(({ input }) => Event.listEventsByArtist(input.artistId, input)),

  // Batched by design: the artist profile needs posterUrl for its event teaser, and the
  // junction it reads does not carry one. Capped at 24 so a caller cannot turn this into a
  // scan of the table one id at a time.
  byIds: publicProcedure
    .input(z.object({ ids: z.array(z.string().min(1)).max(24) }))
    .query(({ input }) => Event.getEventsByIds(input.ids)),

  listByMonth: publicProcedure
    .input(z.object({ yearMonth: z.string().regex(/^\d{4}-\d{2}$/) }))
    .query(({ input }) => Event.listApprovedEventsByMonth(input.yearMonth)),

  byArtForm: publicProcedure
    .input(
      z.object({
        artForm: z.string().min(1),
        limit: z.number().min(1).max(100).optional(),
        nextToken: z.string().optional(),
      })
    )
    .query(({ input }) => Event.listEventsByArtForm(input.artForm, input)),

  byTag: publicProcedure
    .input(
      z.object({
        tag: z.string().min(1),
        limit: z.number().min(1).max(200).optional(),
      })
    )
    .query(({ input }) => Event.listEventsByTag(input.tag, input)),

  checkPosterHash: editorProcedure
    .input(z.object({ hash: z.string().min(1) }))
    .query(async ({ input }) => {
      const record = await Event.getPosterByHash(input.hash);
      if (!record) return { duplicate: false } as const;

      // Only consider as duplicate if at least one linked event is approved
      const events = await Promise.all(record.eventIds.map(id => Event.getEvent(id)));
      const approvedIds = record.eventIds.filter((_, i) => events[i]?.status === 'approved');
      if (approvedIds.length === 0) return { duplicate: false } as const;

      return {
        duplicate: true,
        posterUrl: record.posterUrl,
        festivalId: record.festivalId,
        eventIds: approvedIds,
      } as const;
    }),

  matchEntities: editorProcedure
    .input(
      z.object({
        artistNames: z.array(z.string()).default([]),
        venueNames: z.array(z.string()).default([]),
        organiserNames: z.array(z.string()).default([]),
      })
    )
    .query(async ({ input }) => {
      type Suggestion = { id: string; name: string; score: number };

      async function resolveArtist(name: string): Promise<[string, Suggestion[]]> {
        const [exact, fuzzy] = await Promise.all([
          Artist.getArtistByName(name),
          Search.search(name, { filters: ['name'], limit: 3 }),
        ]);
        const suggestions: Suggestion[] = [];
        if (exact) suggestions.push({ id: exact.id, name: exact.name, score: 0 });
        for (const r of fuzzy.items.filter(item => item.type === 'artist')) {
          if (!suggestions.some(s => s.id === r.id)) {
            suggestions.push({ id: r.id, name: r.name, score: r.score });
          }
        }
        return [name.toLowerCase(), suggestions.slice(0, 3)];
      }

      async function resolveVenue(name: string): Promise<[string, Suggestion[]]> {
        const [exact, fuzzy] = await Promise.all([
          Venue.getVenueByName(name),
          Search.search(name, { filters: ['name'], limit: 3 }),
        ]);
        const suggestions: Suggestion[] = [];
        if (exact) suggestions.push({ id: exact.id, name: exact.name, score: 0 });
        for (const r of fuzzy.items.filter(item => item.type === 'venue')) {
          if (!suggestions.some(s => s.id === r.id)) {
            suggestions.push({ id: r.id, name: r.name, score: r.score });
          }
        }
        return [name.toLowerCase(), suggestions.slice(0, 3)];
      }

      async function resolveOrganiser(name: string): Promise<[string, Suggestion[]]> {
        const [exact, fuzzy] = await Promise.all([
          Organiser.getOrganiserByName(name),
          Search.search(name, { filters: ['name'], limit: 3 }),
        ]);
        const suggestions: Suggestion[] = [];
        if (exact) suggestions.push({ id: exact.id, name: exact.name, score: 0 });
        for (const r of fuzzy.items.filter(item => item.type === 'organiser')) {
          if (!suggestions.some(s => s.id === r.id)) {
            suggestions.push({ id: r.id, name: r.name, score: r.score });
          }
        }
        return [name.toLowerCase(), suggestions.slice(0, 3)];
      }

      const [artistEntries, venueEntries, organiserEntries] = await Promise.all([
        Promise.all(input.artistNames.map(resolveArtist)),
        Promise.all(input.venueNames.map(resolveVenue)),
        Promise.all(input.organiserNames.map(resolveOrganiser)),
      ]);

      return {
        artists: Object.fromEntries(artistEntries.filter(([, s]) => s.length > 0)),
        venues: Object.fromEntries(venueEntries.filter(([, s]) => s.length > 0)),
        organisers: Object.fromEntries(organiserEntries.filter(([, s]) => s.length > 0)),
      };
    }),

  // === MUTATIONS ===

  /**
   * "Is this the same concert?" on the verify step: listed events at the same venue within
   * three hours, for each draft that has a resolved venue. Read-only.
   */
  /** The signed-in user's own events, every status, for "My events". */
  mine: editorProcedure
    .input(z.object({ nextToken: z.string().optional() }).optional())
    .query(({ input, ctx }) =>
      Event.listEventsByCreator(ctx.user.id, { nextToken: input?.nextToken })
    ),

  nearDuplicates: editorProcedure
    .input(
      z.object({
        drafts: z
          .array(
            z.object({
              id: z.string().min(1),
              venueId: z.string().min(1),
              startDateTime: z.string().min(1),
              // With a title, the rule that blocks a submission is run too, and the matches it
              // finds come back with `likely: true`. Without one, only the 3-hour warning.
              title: z.string().optional(),
              artists: z.array(z.object({ id: z.string().nullish(), name: z.string() })).optional(),
              notDuplicateOf: z.array(z.string()).optional(),
            })
          )
          .max(50),
      })
    )
    .query(async ({ input }) => {
      const excludeIds = input.drafts.map(d => d.id);
      const found = await Promise.all(
        input.drafts.map(async d => {
          const matches = await Event.findNearDuplicateEvents({
            id: d.id,
            venueId: d.venueId,
            startDateTime: d.startDateTime,
            excludeIds,
          });
          const likely = new Set(
            d.title === undefined
              ? []
              : (await Event.findLikelyDuplicateEvents({ ...d, title: d.title, excludeIds })).map(
                  m => m.id
                )
          );
          // Likely first: the blocking matches must not fall off the three shown.
          const ordered = [...matches].sort(
            (a, b) => Number(likely.has(b.id)) - Number(likely.has(a.id))
          );
          return [
            d.id,
            ordered.slice(0, 3).map(m => ({
              id: m.id,
              title: m.title,
              startDateTime: m.startDateTime,
              timezone: m.timezone,
              venueName: m.venueName,
              status: m.status,
              likely: likely.has(m.id),
            })),
          ] as const;
        })
      );
      return Object.fromEntries(found.filter(([, matches]) => matches.length > 0));
    }),

  /**
   * "Is this festival already listed?" for the verify step: approved or submitted festivals with
   * a similar name and overlapping dates. Read-only; the submitter chooses.
   */
  similarFestivals: editorProcedure
    .input(
      z.object({
        id: z.string().optional(),
        name: z.string().min(1),
        startDate: z.string().min(1),
        endDate: z.string().min(1),
      })
    )
    .query(async ({ input }) => {
      const found = await Festival.findSimilarFestivalsFor(input);
      return found.slice(0, 3).map(f => ({
        id: f.id,
        name: f.name,
        startDate: f.startDate,
        endDate: f.endDate,
        status: f.status,
      }));
    }),

  getUploadUrl: editorProcedure
    .input(z.object({ fileName: z.string(), contentType: z.string() }))
    .mutation(({ input }) => Event.getUploadUrl(input.fileName, input.contentType)),

  // Reading a poster outlives a web request, so this only starts the job. The page asks
  // `posterExtractionStatus` until it ends.
  startPosterExtraction: editorProcedure
    .input(
      z.object({
        posterUploadId: z.string(),
        posterUrl: z.string().url(),
        posterOgUrl: z.string().url().optional(),
        posterHash: z.string().optional(),
        existingFestivalId: z.string().optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const { jobId, isNew } = await Event.createPosterJob({
        ...input,
        userId: ctx.user.id,
        isModerator: ctx.user.role === Auth.ROLE.MODERATOR || ctx.user.role === Auth.ROLE.ADMIN,
      });
      if (isNew) {
        try {
          await lambdaClient.send(
            new InvokeCommand({
              FunctionName: process.env.POSTER_EXTRACT_FUNCTION_NAME,
              InvocationType: 'Event',
              Payload: Buffer.from(JSON.stringify({ jobId })),
            })
          );
        } catch (error) {
          await Event.failPosterJob(jobId);
          throw error;
        }
      }
      return { jobId };
    }),

  posterExtractionStatus: editorProcedure
    .input(z.object({ jobId: z.string().min(1) }))
    .query(async ({ ctx, input }) => {
      const job = await Event.getPosterJob(input.jobId);
      if (!job || job.createdBy !== ctx.user.id) {
        throw new TRPCError({ code: 'NOT_FOUND', message: 'Upload not found' });
      }
      return {
        status: job.status,
        festivalId: job.festivalId,
        eventIds: job.eventIds ?? [],
        error: job.error,
      };
    }),

  extractFromInstagramUrl: editorProcedure
    .input(
      z.object({
        instagramUrl: z.string().url(),
        existingFestivalId: z.string().optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const match = input.instagramUrl.match(/instagram\.com\/(?:p|reel)\/([A-Za-z0-9_-]+)/);
      if (!match) {
        throw new TRPCError({ code: 'BAD_REQUEST', message: 'Invalid Instagram post URL' });
      }
      const shortcode = match[1];

      // Invoke the dedicated Puppeteer Lambda — keeps Chromium out of the tRPC bundle.
      const fetcherName = process.env.INSTAGRAM_IMAGE_FETCHER_FUNCTION_NAME;
      if (!fetcherName) throw new Error('INSTAGRAM_IMAGE_FETCHER_FUNCTION_NAME is not set');
      const fetcherResult = await lambdaClient.send(
        new InvokeCommand({
          FunctionName: fetcherName,
          Payload: Buffer.from(JSON.stringify({ postUrl: input.instagramUrl })),
        })
      );
      type FetchResult =
        | { ok: true; imageBase64: string; contentType: string; altText?: string }
        | { ok: false; error: string };
      const fetched = JSON.parse(
        Buffer.from(fetcherResult.Payload ?? []).toString()
      ) as FetchResult;
      if (!fetched.ok) {
        throw new TRPCError({ code: 'BAD_REQUEST', message: fetched.error });
      }
      const { uploadId, posterUrl } = await Event.uploadPosterFromBuffer(
        Buffer.from(fetched.imageBase64, 'base64'),
        fetched.contentType
      );

      const result = await Event.extractAndCreateDrafts(
        uploadId,
        posterUrl,
        ctx.user.id,
        undefined,
        input.existingFestivalId,
        { platform: 'instagram', postId: shortcode, postUrl: input.instagramUrl },
        fetched.altText
      );
      return { ...result, posterUrl };
    }),

  // "Add a concert happening here" on the scan page. A submitted event at the code's venue,
  // approved at once only for a verified owner of the named organiser (venue-qr/add-concert).
  submitFromQr: editorProcedure.input(VenueQr.AddConcertSchema).mutation(async ({ ctx, input }) => {
    const qr = await VenueQr.getQr(input.code);
    if (!qr || qr.status !== 'active' || !qr.venueId) {
      throw new TRPCError({ code: 'NOT_FOUND', message: 'QR code is not active' });
    }
    const venue = await Venue.getVenue(qr.venueId);
    const canonical = venue?.mergedIntoId ? await Venue.getVenue(venue.mergedIntoId) : venue;
    if (!canonical || canonical.deletedAt) {
      throw new TRPCError({ code: 'NOT_FOUND', message: 'Venue not found' });
    }
    const space = input.spaceId ? await VenueSpace.getSpace(canonical.id, input.spaceId) : null;
    if (input.spaceId && !space) {
      throw new TRPCError({ code: 'NOT_FOUND', message: 'Space not found' });
    }
    const organiser = input.organiserName
      ? await Organiser.getOrganiserByName(input.organiserName)
      : null;
    const startDateTime = VenueQr.concertStart(input.date, input.startTime);

    const draft = await Event.createEvent(
      {
        title: input.title,
        startDateTime,
        timezone: VenueQr.DEFAULT_TIMEZONE,
        venueId: canonical.id,
        venueName: canonical.name,
        ...(canonical.city ? { venueCity: canonical.city } : {}),
        ...(space ? { spaceId: space.spaceId, spaceName: space.name } : {}),
        ...(organiser
          ? { organiserId: organiser.id, organiserName: organiser.name }
          : input.organiserName
            ? { organiserName: input.organiserName }
            : {}),
        artists: VenueQr.parseArtistNames(input.artists),
        ...(input.notes ? { description: input.notes } : {}),
        tags: [],
        entryType: 'free',
      },
      ctx.user.id,
      { status: 'draft' }
    );
    const submitted = await Event.submitEvent(draft.id, {}, ctx.user.id);

    const membership = organiser
      ? await PartnerMember.getPartnerMember(ctx.user.id, 'organiser', organiser.id)
      : null;
    // A likely duplicate stays `submitted`; the moderator queue shows it with the usual
    // "Possible duplicate" line.
    if (
      VenueQr.mayAutoApprove(membership, organiser) &&
      (await Event.findLikelyDuplicatesOfEvent(submitted)).length === 0
    ) {
      const approved = await Event.approveEvent(submitted.id, ctx.user.id);
      triggerReindex();
      return { eventId: approved.id, published: true as const };
    }
    return { eventId: submitted.id, published: false as const };
  }),

  submitVerified: editorProcedure
    .input(
      z.object({
        festivalId: z.string().optional(),
        festivalData: Festival.CreateFestivalSchema.optional(),
        // The submitter chose "add these events to the existing festival" instead of creating
        // the draft one. The draft festival is retired into it.
        intoFestivalId: z.string().optional(),
        events: z.array(
          Event.CreateEventSchema.extend({
            id: z.string().min(1),
          })
        ),
      })
    )
    .mutation(async ({ ctx, input }) => {
      // Auto-create venues/organisers/artists that don't have IDs
      const venueCache = new Map<string, string>();
      const organiserCache = new Map<string, string>();
      const artistCache = new Map<string, string>();

      const resolveVenue = async (name?: string, id?: string) => {
        if (id) {
          const venue = await Venue.getVenue(id);
          if (venue?.mergedIntoId) {
            const canonical = await Venue.getVenue(venue.mergedIntoId);
            if (canonical)
              return {
                venueId: canonical.id,
                venueName: canonical.name,
                venueCity: canonical.city,
              };
          }
          return { venueId: id, venueName: name, venueCity: venue?.city };
        }
        if (!name) return { venueId: undefined, venueName: undefined, venueCity: undefined };
        if (venueCache.has(name))
          return { venueId: venueCache.get(name), venueName: name, venueCity: undefined };
        const existing = await Venue.getVenueByName(name);
        if (existing) {
          venueCache.set(name, existing.id);
          return { venueId: existing.id, venueName: existing.name, venueCity: existing.city };
        }
        const created = await Venue.createVenue({ name });
        venueCache.set(name, created.id);
        return { venueId: created.id, venueName: name, venueCity: undefined };
      };

      const resolveOrganiser = async (name?: string, id?: string) => {
        if (id) {
          const organiser = await Organiser.getOrganiser(id);
          if (organiser?.mergedIntoId) {
            const canonical = await Organiser.getOrganiser(organiser.mergedIntoId);
            if (canonical) return { organiserId: canonical.id, organiserName: canonical.name };
          }
          return { organiserId: id, organiserName: name };
        }
        if (!name) return { organiserId: undefined, organiserName: undefined };
        if (organiserCache.has(name))
          return { organiserId: organiserCache.get(name), organiserName: name };
        const existing = await Organiser.getOrganiserByName(name);
        if (existing) {
          organiserCache.set(name, existing.id);
          return { organiserId: existing.id, organiserName: existing.name };
        }
        const created = await Organiser.createOrganiser({ name });
        organiserCache.set(name, created.id);
        return { organiserId: created.id, organiserName: name };
      };

      // Fetched once for the whole batch. Dedup matching needs every artist as
      // candidates, so leaving the fetch inside resolveArtist would sweep the artist
      // list once per new name rather than once per import.
      //
      // The *promise* is memoized, not the value. The artists of a single event are
      // resolved concurrently through Promise.all, so `candidates ??= await fetch()`
      // let every one of them observe `undefined` and start its own full-table sweep —
      // the exact cost this exists to avoid, multiplied by cast size. Awaiting one
      // shared promise also means they all append to, and see, the same list.
      let artistCandidatesPromise: Promise<Artist.Artist[]> | undefined;

      const resolveArtist = async (artist: { id?: string; name: string; title?: string }) => {
        if (artist.id) {
          const a = await Artist.getArtist(artist.id);
          if (a?.mergedIntoId) return a.mergedIntoId;
          return artist.id;
        }
        // Key on the normalized form so "Sri T M Krishna" and "T M Krishna"
        // share a cache entry instead of each resolving separately.
        const key = Artist.normalizeArtistName(artist.name);
        const cached = artistCache.get(key);
        if (cached) return cached;
        artistCandidatesPromise ??= Artist.listAllArtistsForMatching();
        const artistCandidates = await artistCandidatesPromise;
        const { artist: resolved, created } = await Artist.findOrCreateArtist(artist.name, {
          title: artist.title,
          candidates: artistCandidates,
        });
        if (created) artistCandidates.push(resolved);
        artistCache.set(key, resolved.id);
        return resolved.id;
      };

      const isModerator =
        ctx.user.role === Auth.ROLE.MODERATOR || ctx.user.role === Auth.ROLE.ADMIN;

      // Venues are resolved for the whole batch first, so a venue matched or created here is
      // the one the duplicate check reads, and a refusal comes before anything is written.
      // The caches make the second look in the loop below free.
      const venues = await Promise.all(
        input.events.map(e => resolveVenue(e.venueName ?? undefined, e.venueId ?? undefined))
      );
      assertNoLikelyDuplicates(
        await likelyDuplicatesOfDrafts(
          input.events.map((e, i) => ({
            id: e.id,
            venueId: venues[i].venueId,
            startDateTime: e.startDateTime,
            title: e.title,
            artists: e.artists,
            notDuplicateOf: e.notDuplicateOf,
          }))
        )
      );

      const festivalId = input.intoFestivalId ?? input.festivalId;
      if (input.intoFestivalId) {
        const target = await Festival.getFestival(input.intoFestivalId);
        if (!target || target.deletedAt || target.mergedIntoId) {
          throw new TRPCError({ code: 'NOT_FOUND', message: 'Festival not found' });
        }
        if (input.festivalId) await Festival.retireDraftFestival(input.festivalId, target.id);
      } else if (input.festivalId && input.festivalData) {
        await Festival.updateFestival(input.festivalId, {
          ...input.festivalData,
        } as Festival.UpdateFestivalInput);
        await Festival.submitFestival(input.festivalId).catch(() => {});
      }

      // Update each draft event with verified data and submit for review.
      // Outer loop is sequential to keep venueCache/organiserCache/artistCache consistent.
      const results = [];
      for (const eventInput of input.events) {
        const { id, ...eventData } = eventInput;

        // Venue and organiser are independent — resolve in parallel
        const [venue, organiser] = await Promise.all([
          resolveVenue(eventData.venueName ?? undefined, eventData.venueId ?? undefined),
          resolveOrganiser(
            eventData.organiserName ?? undefined,
            eventData.organiserId ?? undefined
          ),
        ]);

        // Resolve artist IDs in parallel with deduplication guard to prevent cache races
        const seen = new Map<string, Promise<string | undefined>>();
        const resolvedArtists = await Promise.all(
          (eventData.artists || []).map(artist => {
            const normalised = {
              ...artist,
              id: artist.id ?? undefined,
              title: artist.title ?? undefined,
            };
            const key = normalised.id ?? Artist.normalizeArtistName(artist.name);
            if (!seen.has(key)) seen.set(key, resolveArtist(normalised));
            // biome-ignore lint/style/noNonNullAssertion: seen.set() ran on the line above when the key was missing
            return seen.get(key)!.then(artistId => ({ ...artist, id: artistId }));
          })
        );

        await Event.submitEvent(
          id,
          {
            ...eventData,
            festivalId,
            ...venue,
            ...organiser,
            artists: resolvedArtists,
          },
          ctx.user.id
        );

        // Moderators and admins can publish directly without a separate review step
        const event = isModerator
          ? await Event.approveEvent(id, ctx.user.id)
          : await Event.getEvent(id);
        results.push(event);
      }
      triggerReindex();
      return collectFound(results);
    }),

  // === MODERATOR PROCEDURES ===

  approveEvent: moderatorProcedure
    .input(
      z.object({
        eventId: z.string().min(1),
        // Likely duplicates the moderator confirmed are different events. Without it an event
        // with a likely duplicate is refused; with it, the answer is stored on the event.
        notDuplicateOf: z.array(z.string()).optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const existing = await Event.getEvent(input.eventId);
      // An approved event is an idempotent retry, not a new listing: nothing to check.
      if (existing && existing.status === 'submitted') {
        assertNoLikelyDuplicates(
          await likelyDuplicatesOfDrafts([
            {
              id: existing.id,
              venueId: existing.venueId,
              startDateTime: existing.startDateTime,
              title: existing.title,
              artists: existing.artists,
              notDuplicateOf: [...(existing.notDuplicateOf ?? []), ...(input.notDuplicateOf ?? [])],
            },
          ])
        );
        await Event.acknowledgeNotDuplicate(existing.id, input.notDuplicateOf ?? []);
      }
      const result = await Event.approveEvent(input.eventId, ctx.user.id);
      triggerReindex();
      await sendEventApprovedEmail(result, ctx.user.id);
      return result;
    }),

  // The artist wizard's "add a performance" path. A moderator records a known
  // performance directly rather than through the poster/extraction flow: create
  // the event as submitted, then approve it — approval is what builds the
  // EventArtist junction and recomputes collaborators, so this reuses that path
  // rather than hand-rolling the side effects. The artist is tagged and, if
  // asked, its participation is featured.
  createPerformance: moderatorProcedure
    .input(
      z.object({
        title: z.string().min(1).max(300),
        startDateTime: z.string().datetime({ offset: true }),
        // 'year' when only the year of startDateTime is known.
        datePrecision: z.enum(['exact', 'year']).optional(),
        timezone: z.string().optional(),
        venueName: z.string().max(300).optional(),
        artistId: z.string().min(1),
        artistName: z.string().min(1).max(200),
        role: z.string().max(200).optional(),
        featured: z.boolean().optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      if (
        input.datePrecision === 'year' &&
        !Event.isEventYear(Number(input.startDateTime.slice(0, 4)))
      ) {
        throw new TRPCError({ code: 'BAD_REQUEST', message: 'That year is out of range' });
      }
      // Resolve the venue to a real entity, get-or-create by name, exactly as
      // the poster flow does at approval — otherwise this event would carry a
      // free-text venue name that never links to a venue page or dedupes.
      let venueId: string | undefined;
      let venueName = input.venueName;
      if (venueName) {
        const existing = await Venue.getVenueByName(venueName);
        const venue = existing ?? (await Venue.createVenue({ name: venueName }));
        venueId = venue.id;
        venueName = venue.name;
      }

      const draft = await Event.createEvent(
        {
          title: input.title,
          startDateTime: input.startDateTime,
          datePrecision: input.datePrecision,
          timezone: input.timezone ?? 'Asia/Kolkata',
          venueId,
          venueName,
          artists: [{ id: input.artistId, name: input.artistName, role: input.role }],
          tags: [],
          entryType: 'free',
        },
        ctx.user.id,
        { status: 'submitted' }
      );
      // If approval fails the draft is left submitted, and it would surface in
      // the moderation queue as if someone had submitted it. Soft-delete it so
      // a failure leaves no trace, then surface the error.
      try {
        await Event.approveEvent(draft.id, ctx.user.id);
      } catch (error) {
        await Event.softDeleteEvent(draft.id).catch(() => {});
        throw error;
      }
      // Featuring runs after the event is created and approved, so a failure here
      // must NOT bubble up: the event already exists as a public, approved record,
      // and reporting the whole call as failed would make a moderator retry and
      // create a *second* approved event for the same performance. Tolerate it and
      // report the true outcome — a moderator can toggle the flag from the modal.
      let isFeatured = false;
      if (input.featured) {
        try {
          await EventArtist.setEventArtistFeatured(draft.id, input.artistId, true);
          isFeatured = true;
        } catch (error) {
          console.error(`createPerformance: featuring event ${draft.id} failed`, error);
        }
      }
      triggerReindex();
      return {
        eventId: draft.id,
        eventTitle: input.title,
        eventStartDateTime: draft.startDateTime,
        eventDatePrecision: draft.datePrecision,
        role: input.role,
        isFeatured,
      };
    }),

  rejectEvent: moderatorProcedure
    .input(
      z.object({
        eventId: z.string().min(1),
        moderatorNote: z.string().min(1),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const result = await Event.rejectEvent(input.eventId, ctx.user.id, input.moderatorNote);
      triggerReindex();
      return result;
    }),

  listSubmittedEvents: moderatorProcedure
    .input(
      z
        .object({
          limit: z.number().min(1).max(100).optional(),
          nextToken: z.string().optional(),
        })
        .optional()
    )
    .query(async ({ input }) => {
      const page = await Event.listSubmittedEvents(input);
      // "Possible duplicate of ..." on each waiting event that has one. Events with an
      // acknowledgement already stored find nothing, so the flag clears once a person answered.
      const items = await Promise.all(
        page.items.map(async event => {
          const found = await Event.findLikelyDuplicatesOfEvent(event).catch(() => []);
          return {
            ...event,
            likelyDuplicates: found.map(f => ({
              id: f.id,
              title: f.title,
              startDateTime: f.startDateTime,
              status: f.status,
            })),
          };
        })
      );
      return { ...page, items: await withContributors(items) };
    }),

  /**
   * Retire `loserId` into `keeperId`. The loser's page then answers 301 to the keeper.
   * See `Event.mergeEvent` for what moves and what is filled.
   */
  merge: moderatorProcedure
    .input(z.object({ loserId: z.string().min(1), keeperId: z.string().min(1) }))
    .mutation(async ({ input }) => {
      await Event.mergeEvent(input.loserId, input.keeperId);
      triggerReindex();
      return { merged: true };
    }),

  getForReview: moderatorProcedure
    .input(z.object({ id: z.string().min(1) }))
    .query(async ({ input }) => {
      const event = await Event.getEvent(input.id);
      if (!event) {
        throw new TRPCError({
          code: 'NOT_FOUND',
          message: 'Event not found',
          cause: new ApplicationError(ErrorCode.EVENT_NOT_FOUND, 'Event not found'),
        });
      }
      return event;
    }),

  getMergeSuggestion: moderatorProcedure
    .input(z.object({ idA: z.string().min(1), idB: z.string().min(1) }))
    .query(async ({ input }) => {
      const [entityA, entityB, scoreA, scoreB] = await Promise.all([
        Event.getEvent(input.idA),
        Event.getEvent(input.idB),
        Event.getEventMergeScore(input.idA),
        Event.getEventMergeScore(input.idB),
      ]);
      return {
        entityA: entityA ? { id: entityA.id, name: entityA.title, score: scoreA } : null,
        entityB: entityB ? { id: entityB.id, name: entityB.title, score: scoreB } : null,
        suggestedCanonicalId: scoreA >= scoreB ? input.idA : input.idB,
      };
    }),

  listDraftEvents: moderatorProcedure
    .input(
      z
        .object({
          limit: z.number().min(1).max(100).optional(),
          nextToken: z.string().optional(),
        })
        .optional()
    )
    .query(async ({ input }) => {
      const page = await Event.listDraftEvents(input);
      return { ...page, items: await withContributors(page.items) };
    }),

  forceSubmitDraft: moderatorProcedure
    .input(z.object({ eventId: z.string().min(1) }))
    .mutation(async ({ input }) => {
      const result = await Event.forceSubmitEvent(input.eventId);
      triggerReindex();
      return result;
    }),

  deleteDraftEvent: moderatorProcedure
    .input(z.object({ eventId: z.string().min(1) }))
    .mutation(async ({ input }) => {
      const result = await Event.softDeleteEvent(input.eventId);
      triggerReindex();
      return result;
    }),

  reExtractDraft: moderatorProcedure
    .input(z.object({ eventId: z.string().min(1) }))
    .mutation(async ({ input }) => {
      const existing = await Event.getEvent(input.eventId);
      if (!existing || existing.status !== 'draft') {
        throw new TRPCError({
          code: 'NOT_FOUND',
          message: 'Draft event not found',
          cause: new ApplicationError(ErrorCode.EVENT_NOT_FOUND, 'Draft event not found'),
        });
      }
      if (!existing.posterUrl) {
        throw new TRPCError({ code: 'BAD_REQUEST', message: 'No poster URL on this draft' });
      }

      await Event.softDeleteEvent(input.eventId);

      const { eventIds } = await Event.extractAndCreateDrafts(
        existing.posterUploadId ?? existing.id,
        existing.posterUrl,
        existing.createdBy,
        existing.posterHash
      );
      return { eventIds };
    }),

  updatePoster: moderatorProcedure
    .input(
      z.object({
        id: z.string().min(1),
        posterUrl: z.string().url(),
        posterOgUrl: z.string().url().optional(),
        posterUploadId: z.string(),
      })
    )
    .mutation(async ({ input }) => {
      const result = await Event.updateApprovedEvent(input.id, {
        posterUrl: input.posterUrl,
        posterOgUrl: input.posterOgUrl,
        posterUploadId: input.posterUploadId,
      });
      triggerReindex();
      return result;
    }),
});
