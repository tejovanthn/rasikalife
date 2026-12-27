import type { z } from 'zod';
import { generateId } from '../../utils';
import {
  cascadeEventMerge,
  cascadeEventMergeToSetlist,
  cascadeEventMetadataToArtists,
} from '../cascade';
import { deleteEventArtist } from '../event-artist';
import { EventArtistEntity } from '../event-artist/entity';
import { createFestival } from '../festival';
import { createFailedError, notFoundError } from '../helpers';
import { printedVenueAddress } from '../venue/address';
import { normaliseStart, precisionAfterUpdate } from './date-precision';
import { duplicateSearchRange, findLikelyDuplicates, nearDuplicates } from './duplicates';
import type { LikelyTarget } from './duplicates';
import { EventEntity } from './entity';
import type { Event } from './entity';
import type { ExtractionResult } from './extraction';
import { extractFromPoster } from './gemini';
import { eventMergeFillPatch } from './merge-fill';
import { moveConcertLogs, moveRsvps } from './merge-junctions';
import { getPosterByHash, savePosterHash } from './poster-hash';
import { runPosterJob } from './poster-job';
import type { CreateEventSchema, UpdateEventSchema } from './schema';

// The scraper adds extraction metadata after validation. The public schema leaves it out,
// so API clients cannot set it.
export type ExtractionMeta = {
  extractionConfidence?: number;
  extractionRawResponse?: string;
  extractionTimestamp?: string;
};
export type CreateEventInput = z.infer<typeof CreateEventSchema>;
// createEvent takes the schema's input shape: the entity fills defaults such as timezone.
export type CreateEventDraft = z.input<typeof CreateEventSchema> & ExtractionMeta;
export type UpdateEventInput = z.infer<typeof UpdateEventSchema>;

import { COLLABORATOR_INLINE_CAP } from '../artist/client';
import { ART_FORMS } from './client';

export { ART_FORM_LABELS, ART_FORMS } from './client';
export { isEventYear } from './date-precision';

function deriveArtForm(tags?: string[]): string | undefined {
  return tags?.find(t => ART_FORMS.has(t.toLowerCase()))?.toLowerCase();
}

// Strip null values from an object — ElectroDB only accepts undefined, not null
function stripNulls(obj: Record<string, unknown>): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(obj)) {
    if (value !== null) {
      result[key] = value;
    }
  }
  return result;
}

// Typed variant of stripNulls: top-level null fields are removed, so their type loses null.
function withoutNulls<T extends object>(obj: T): { [K in keyof T]: Exclude<T[K], null> } {
  // Cast: TS cannot see that the filtered entries keep the keys of T.
  return stripNulls(obj as Record<string, unknown>) as { [K in keyof T]: Exclude<T[K], null> };
}

export async function createEvent(
  rawInput: CreateEventDraft,
  userId: string,
  options?: { status?: string }
): Promise<Event> {
  const input = normaliseStart(rawInput);
  const id = generateId();
  const artForm = input.artForm || deriveArtForm(input.tags);
  const status = options?.status ?? 'approved';
  // The form can send null for an empty field ("no festival", no poster). ElectroDB takes only a value or undefined.
  const { artists, ...fields } = input;
  const result = await EventEntity.create({
    id,
    ...withoutNulls(fields),
    ...(artists ? { artists: artists.map(a => withoutNulls(a)) } : {}),
    ...(artForm ? { artForm } : {}),
    status: status as 'draft' | 'approved' | 'submitted',
    createdBy: userId,
  }).go();

  if (!result.data) {
    throw createFailedError('event', input.title);
  }

  // Create EventArtist junction records only for approved events
  if (status === 'approved' && input.artists?.length) {
    await createEventArtistJunctions({ ...input, id }, input.artists);
  }

  return result.data as Event;
}

async function createEventArtistJunctions(
  event: { id: string; title: string; startDateTime: string; datePrecision?: string | null },
  artists: Array<{ id?: string | null; name: string; title?: string | null; role?: string | null }>
) {
  if (!artists?.length) return;

  // Deduplicate by artistId — same artist can appear with different roles
  const seen = new Set<string>();
  const unique = artists.filter(a => {
    if (!a.id || seen.has(a.id)) return false;
    seen.add(a.id);
    return true;
  });

  // Use upsert instead of create to be idempotent (no conditional check failure)
  await Promise.all(
    unique.map(artist =>
      EventArtistEntity.upsert({
        eventId: event.id,
        artistId: artist.id as string,
        eventTitle: event.title,
        eventStartDateTime: event.startDateTime,
        eventDatePrecision: event.datePrecision ?? undefined,
        artistName: artist.name,
        artistTitle: artist.title ?? undefined,
        role: artist.role ?? undefined,
      }).go()
    )
  );
}

export async function submitEvent(
  id: string,
  inputData: UpdateEventInput,
  userId: string
): Promise<Event> {
  const existing = await getEvent(id);
  if (!existing) {
    throw notFoundError('event', id);
  }
  if (existing.status !== 'draft') {
    throw createFailedError('event', `Event ${id} is not a draft`);
  }
  if (existing.createdBy !== userId) {
    throw createFailedError('event', `Event ${id} does not belong to user`);
  }

  const artForm = inputData.artForm || deriveArtForm(inputData.tags);
  const result = await EventEntity.update({ id })
    .set({
      ...stripNulls(inputData as Record<string, unknown>),
      ...(artForm ? { artForm } : {}),
      status: 'submitted',
      submittedAt: new Date().toISOString(),
    })
    .go({ response: 'all_new' });

  return result.data as Event;
}

/**
 * Refresh each performer's collaborator list after a cast change.
 *
 * Rebuilding beats incrementing here: the same call then serves approval,
 * un-approval and repair, and a re-approval cannot double-count.
 *
 * Skipped above `COLLABORATOR_INLINE_CAP` performers because the work is
 * quadratic in cast size — a 40-artist festival is 1,560 pairs, which has no
 * business running inside a moderator's approval request. Those events are
 * picked up by `pnpm cli rebuild-collaborators`, which reads the junction
 * regardless of cast size. Approval must not fail over this, so a rebuild
 * error is logged rather than thrown: a stale collaborator list is a smaller
 * problem than an event that cannot be approved.
 */
async function recomputeCollaboratorsForCast(
  artists: Array<{ id?: string | null }>
): Promise<void> {
  // Deduplicate the way createEventArtistJunctions does — the same artist can
  // appear twice with different roles, and counting them twice would both trip
  // the cap early and race two rebuilds on one row.
  const artistIds = [...new Set(artists.map(a => a.id).filter((id): id is string => !!id))];
  if (artistIds.length > COLLABORATOR_INLINE_CAP) {
    console.warn(
      `Skipping inline collaborator recompute for ${artistIds.length} artists ` +
        `(cap ${COLLABORATOR_INLINE_CAP}); run: pnpm cli rebuild-collaborators`
    );
    return;
  }

  const { rebuildArtistCollaborators } = await import('../artist/collaborators');
  const results = await Promise.allSettled(artistIds.map(rebuildArtistCollaborators));
  results.forEach((result, i) => {
    if (result.status === 'rejected') {
      console.error(`Failed to rebuild collaborators for artist ${artistIds[i]}:`, result.reason);
    }
  });
}

export async function approveEvent(id: string, moderatorId: string): Promise<Event> {
  const existing = await getEvent(id);
  if (!existing) {
    throw notFoundError('event', id);
  }

  // Allow idempotent retry if already approved
  let approved: Event;
  if (existing.status === 'approved') {
    approved = existing;
  } else if (existing.status !== 'submitted') {
    throw createFailedError('event', `Event ${id} is not submitted (status: ${existing.status})`);
  } else {
    const result = await EventEntity.update({ id })
      .set({
        status: 'approved',
        moderatorId,
        processedAt: new Date().toISOString(),
      })
      .go({ response: 'all_new' });
    approved = result.data as Event;
  }

  // Create EventArtist junction records now that event is approved
  if (approved.artists?.length) {
    await createEventArtistJunctions(approved, approved.artists);
    await recomputeCollaboratorsForCast(approved.artists);
  }

  // Auto-approve festival if linked
  if (approved.festivalId) {
    const { approveFestival } = await import('../festival');
    await approveFestival(approved.festivalId, moderatorId).catch(() => {});
  }

  // Seed the organiser's empty contact fields from the poster. Approval is the earliest point
  // this is safe: submission is open to any editor, so seeding there would let anyone set an
  // organisation's website. Swallowed like the festival approval above — the event is approved
  // either way, and a failure here costs a field, not the moderator's action.
  if (approved.organiserId && approved.contactInfo) {
    const { cascadeEventContactToOrganiser } = await import('../cascade');
    await cascadeEventContactToOrganiser(approved.organiserId, approved.contactInfo).catch(
      error => {
        console.error(
          `[approveEvent] contact seed failed for organiser ${approved.organiserId}`,
          error
        );
      }
    );
  }

  // Seed an empty venue's address from the one this poster printed, at the same point and with
  // the same swallow. A venue a poster introduced is created holding only its name; the address
  // that poster printed is on this event.
  if (approved.venueId && approved.venueAddress) {
    const { cascadeEventAddressToVenue } = await import('../cascade');
    await cascadeEventAddressToVenue(approved.venueId, approved.venueAddress).catch(error => {
      console.error(`[approveEvent] address seed failed for venue ${approved.venueId}`, error);
    });
  }

  // Seed each cast member's empty `instrument` from the role on this poster, for the same
  // reason and with the same swallow: an artist created by `findOrCreateArtist` holds nothing
  // but a name, and the credit that names their instrument is right here.
  if (approved.artists?.length) {
    const { cascadeEventRolesToArtists } = await import('../cascade');
    await cascadeEventRolesToArtists(approved.artists).catch(error => {
      console.error(`[approveEvent] instrument seed failed for event ${id}`, error);
    });
  }

  return approved;
}

export async function rejectEvent(
  id: string,
  moderatorId: string,
  moderatorNote: string
): Promise<Event> {
  const existing = await getEvent(id);
  if (!existing) {
    throw notFoundError('event', id);
  }
  if (existing.status !== 'submitted') {
    throw createFailedError('event', `Event ${id} is not submitted`);
  }

  const result = await EventEntity.update({ id })
    .set({
      status: 'rejected',
      moderatorId,
      moderatorNote,
      processedAt: new Date().toISOString(),
    })
    .go({ response: 'all_new' });

  return result.data as Event;
}

export async function listSubmittedEvents(params?: {
  limit?: number;
  nextToken?: string;
}): Promise<{ items: Event[]; nextToken?: string; hasMore: boolean }> {
  const limit = params?.limit || 20;
  const result = await EventEntity.query
    .byStatus({ status: 'submitted' })
    .where((attr, op) => op.notExists(attr.deletedAt))
    .go({ limit, cursor: params?.nextToken });

  return {
    items: (result.data || []) as Event[],
    nextToken: result.cursor || undefined,
    hasMore: !!result.cursor,
  };
}

export async function listDraftEvents(params?: {
  limit?: number;
  nextToken?: string;
}): Promise<{ items: Event[]; nextToken?: string; hasMore: boolean }> {
  const limit = params?.limit || 20;
  const result = await EventEntity.query
    .byStatus({ status: 'draft' })
    .where((attr, op) => op.notExists(attr.deletedAt))
    .where((attr, op) => op.exists(attr.posterUrl))
    .go({ limit, cursor: params?.nextToken });

  return {
    items: (result.data || []) as Event[],
    nextToken: result.cursor || undefined,
    hasMore: !!result.cursor,
  };
}

export async function forceSubmitEvent(id: string): Promise<Event> {
  const existing = await getEvent(id);
  if (!existing) throw notFoundError('event', id);
  if (existing.status !== 'draft') {
    throw createFailedError('event', `Event ${id} is not a draft`);
  }

  const result = await EventEntity.update({ id })
    .set({ status: 'submitted', submittedAt: new Date().toISOString() })
    .go({ response: 'all_new' });

  return result.data as Event;
}

/**
 * The row as it actually is, soft delete and all.
 *
 * `getEvent` hides a deleted event, which is right for every reader — but a tool that has to
 * *act* on the deletion needs to see it, and the alternative is a hand-built table key.
 */
export async function getEventIncludingDeleted(id: string): Promise<Event | null> {
  const result = await EventEntity.get({ id }).go();
  return (result.data as Event | null) ?? null;
}

export async function getEvent(id: string): Promise<Event | null> {
  const result = await EventEntity.get({ id }).go();

  if (!result.data) {
    return null;
  }

  if (result.data.deletedAt && !result.data.mergedIntoId) {
    return null;
  }

  return result.data as Event;
}

export async function updateEvent(id: string, input: UpdateEventInput): Promise<Event> {
  const result = await EventEntity.update({ id })
    .set(stripNulls(input as Record<string, unknown>))
    .go();

  if (!result.data) {
    throw notFoundError('event', id);
  }

  return result.data as Event;
}

export async function updateApprovedEvent(id: string, rawInput: UpdateEventInput): Promise<Event> {
  const current = await getEvent(id);
  if (!current) {
    throw notFoundError('event', id);
  }

  const datePrecision = precisionAfterUpdate(current, rawInput);
  const precisionChanged = (datePrecision ?? 'exact') !== (current.datePrecision ?? 'exact');
  let input = rawInput;
  if (precisionChanged || rawInput.datePrecision) {
    input = normaliseStart({
      ...rawInput,
      startDateTime: rawInput.startDateTime ?? current.startDateTime,
      datePrecision,
    });
  }

  await updateEvent(id, input);

  // An end time means nothing beside a placeholder start, and `updateEvent` cannot clear it.
  if (datePrecision === 'year' && (current.endDateTime || input.endDateTime)) {
    await EventEntity.patch({ id }).remove(['endDateTime']).go();
  }

  const newTitle = input.title ?? current.title;
  const newStartDateTime = input.startDateTime ?? current.startDateTime;

  if (
    (input.title && input.title !== current.title) ||
    (input.startDateTime && input.startDateTime !== current.startDateTime) ||
    precisionChanged
  ) {
    await cascadeEventMetadataToArtists(id, newTitle, newStartDateTime, datePrecision);
  }

  if (input.artists !== undefined) {
    const existingResult = await EventArtistEntity.query.primary({ eventId: id }).go();
    const existingArtists = (
      existingResult.data as Array<{ eventId: string; artistId: string }>
    ).filter(a => a.artistId);

    const newArtistIds = new Set((input.artists || []).filter(a => a.id).map(a => a.id as string));
    const existingArtistIds = new Set(existingArtists.map(a => a.artistId));

    const toRemove = existingArtists.filter(a => !newArtistIds.has(a.artistId));
    const toAdd = (input.artists || []).filter(a => a.id && !existingArtistIds.has(a.id as string));

    await Promise.all(toRemove.map(a => deleteEventArtist(id, a.artistId)));

    if (toAdd.length > 0) {
      await createEventArtistJunctions(
        { id, title: newTitle, startDateTime: newStartDateTime, datePrecision },
        toAdd
      );
    }

    // Both sides need recomputing, and the removed artists especially: nothing
    // else will ever revisit them, so without this the rest of the cast names a
    // performer who is no longer on the bill, permanently.
    await recomputeCollaboratorsForCast([
      ...toRemove.map(a => ({ id: a.artistId })),
      ...(input.artists || []),
    ]);
  }

  return (await getEvent(id)) as Event;
}

export async function deleteEvent(id: string): Promise<void> {
  await EventEntity.delete({ id }).go();
}

export async function softDeleteEvent(id: string): Promise<void> {
  const existing = await getEvent(id);
  await EventEntity.update({ id }).set({ deletedAt: new Date().toISOString() }).go();
  // The cast loses a shared event. rebuildArtistCollaborators reads deletedAt, so
  // this has to run after the update or it recounts the event being deleted.
  if (existing?.artists?.length) {
    await recomputeCollaboratorsForCast(existing.artists);
  }
}

/**
 * Take back a soft delete.
 *
 * There was no way back from the delete button. Deleting an event to get around some *other*
 * problem with it — a date that would not save, say — is an ordinary mistake, and undoing it
 * by hand would mean rewriting five GSI sort keys (rule 7) on a live table.
 */
export async function restoreEvent(id: string): Promise<Event> {
  // Deliberately not `getEvent`: it returns null for a soft-deleted row, which is every row
  // this function exists for.
  const existing = await EventEntity.get({ id }).go();
  if (!existing.data) {
    throw notFoundError('event', id);
  }
  if (existing.data.mergedIntoId) {
    throw createFailedError(
      'event',
      `Event ${id} was merged into ${existing.data.mergedIntoId} rather than deleted; restoring it would re-split the merge and republish a URL that now redirects`
    );
  }
  if (!existing.data.deletedAt) {
    return existing.data as Event;
  }

  const result = await EventEntity.patch({ id }).remove(['deletedAt']).go({ response: 'all_new' });

  const restored = result.data as Event;
  // The cast gains a shared event back. After the write, for the reason softDeleteEvent gives
  // in reverse: rebuildArtistCollaborators reads deletedAt off the table.
  if (restored.artists?.length) {
    await recomputeCollaboratorsForCast(restored.artists);
  }

  return restored;
}

export async function listUpcomingEvents(params?: {
  limit?: number;
  nextToken?: string;
}): Promise<{ items: Event[]; nextToken?: string; hasMore: boolean }> {
  const limit = params?.limit || 20;
  const result = await EventEntity.query
    .byStatus({ status: 'approved' })
    .gt({ startDateTime: new Date().toISOString() })
    .where((attr, op) => op.notExists(attr.deletedAt))
    .go({ limit, cursor: params?.nextToken });

  return {
    items: (result.data || []) as Event[],
    nextToken: result.cursor || undefined,
    hasMore: !!result.cursor,
  };
}

/**
 * What a listing page needs from an event, and nothing else. A stored event averages ~5 KB,
 * most of it extraction metadata no listing shows.
 */
export const EVENT_LISTING_ATTRIBUTES = [
  'id',
  'title',
  'startDateTime',
  'endDateTime',
  'timezone',
  'venueId',
  'venueName',
  'venueCity',
  'organiserName',
  'festivalId',
  'artists',
  'artForm',
  'tags',
  'entryType',
  'ticketing',
  'posterUrl',
] as const;

export type EventListing = Pick<Event, (typeof EVENT_LISTING_ATTRIBUTES)[number]>;

/**
 * Every upcoming approved event, in start order. The listing pages filter by date, city and
 * entry in memory, which is right at this size (23 upcoming in Oct 2026) and keeps every
 * filter a query parameter on one cached page. Revisit with a range query on `byStatus` past
 * a few thousand.
 *
 * `from` is an instant, usually the start of today in India so a concert that began this
 * morning still lists under "Today". The key comparison is a string one, and stored start
 * times carry their own offset (`+05:30` beside `Z`), so the query starts a day early and the
 * exact cut is made on parsed instants.
 */
export async function listAllUpcomingEvents(from: Date = new Date()): Promise<EventListing[]> {
  const margin = new Date(from.getTime() - 24 * 60 * 60 * 1000).toISOString();
  const all: EventListing[] = [];
  let cursor: string | undefined;
  do {
    const result = await EventEntity.query
      .byStatus({ status: 'approved' })
      .gt({ startDateTime: margin })
      .where((attr, op) => op.notExists(attr.deletedAt))
      .go({ limit: 100, cursor, attributes: [...EVENT_LISTING_ATTRIBUTES] as never[] });
    all.push(...((result.data || []) as EventListing[]));
    cursor = result.cursor || undefined;
  } while (cursor);
  return all
    .filter(event => Date.parse(event.startDateTime) >= from.getTime())
    .sort((a, b) => Date.parse(a.startDateTime) - Date.parse(b.startDateTime));
}

/**
 * Approved and submitted events from `from` on, full rows, for the duplicate sweep. Like
 * `listAllUpcomingEvents` it starts the key range a day early and cuts on parsed instants.
 */
export async function listUpcomingForDuplicateSweep(from: Date): Promise<Event[]> {
  const margin = new Date(from.getTime() - 24 * 60 * 60 * 1000).toISOString();
  const all: Event[] = [];
  for (const status of ['approved', 'submitted']) {
    let cursor: string | undefined;
    do {
      const result = await EventEntity.query
        .byStatus({ status })
        .gt({ startDateTime: margin })
        .where((attr, op) => op.notExists(attr.deletedAt))
        .go({ limit: 100, cursor });
      all.push(...((result.data || []) as Event[]));
      cursor = result.cursor || undefined;
    } while (cursor);
  }
  return all.filter(e => Date.parse(e.startDateTime) >= from.getTime());
}

export async function listPastEvents(params?: {
  limit?: number;
  nextToken?: string;
}): Promise<{ items: Event[]; nextToken?: string; hasMore: boolean }> {
  const limit = params?.limit || 20;
  const result = await EventEntity.query
    .byStatus({ status: 'approved' })
    .lt({ startDateTime: new Date().toISOString() })
    .where((attr, op) => op.notExists(attr.deletedAt))
    .go({ order: 'desc', limit, cursor: params?.nextToken });

  return {
    items: (result.data || []) as Event[],
    nextToken: result.cursor || undefined,
    hasMore: !!result.cursor,
  };
}

/**
 * Query options for a page of `size` rows after the filter. DynamoDB applies `Limit` before the
 * filter, so with `limit` alone a run of drafts gives a short or empty page. `count` reads on
 * until the page is full; `Limit` keeps each read small, since a full row is about 5 KB.
 */
function fullPage(size: number, cursor?: string) {
  return { count: size, cursor, params: { Limit: size } };
}

/**
 * A festival's concerts, for its public page: approved ones only. A poster read for a festival
 * that is already approved adds its drafts to this same index, and until Dec 2026 they showed.
 * `includeUnapproved` is for our own tools, never for a public router.
 */
export async function listEventsByFestival(
  festivalId: string,
  params?: { limit?: number; nextToken?: string; includeUnapproved?: boolean }
): Promise<{ items: Event[]; nextToken?: string; hasMore: boolean }> {
  const result = await EventEntity.query
    .byFestival({ festivalId })
    .where((attr, op) =>
      params?.includeUnapproved
        ? op.notExists(attr.deletedAt)
        : `${op.notExists(attr.deletedAt)} AND ${op.eq(attr.status, 'approved')}`
    )
    .go(fullPage(params?.limit || 50, params?.nextToken));

  return {
    items: (result.data || []) as Event[],
    nextToken: result.cursor || undefined,
    hasMore: !!result.cursor,
  };
}

/** Approved concerts only: see `listEventsByFestival`. */
export async function listEventsByVenue(
  venueId: string,
  params?: {
    limit?: number;
    nextToken?: string;
    /** `byVenue` sort-key range (date strings, padded by the caller; see `scanQueryRange`). */
    range?: { from: string; to: string };
    /** Everything from this date on, soonest first. */
    from?: string;
  }
): Promise<{ items: Event[]; nextToken?: string; hasMore: boolean }> {
  const query = EventEntity.query.byVenue({ venueId });
  const ranged = params?.range
    ? query.between({ startDateTime: params.range.from }, { startDateTime: params.range.to })
    : params?.from
      ? query.gte({ startDateTime: params.from })
      : query;
  const result = await ranged
    .where((attr, op) => `${op.notExists(attr.deletedAt)} AND ${op.eq(attr.status, 'approved')}`)
    .go(fullPage(params?.limit || 20, params?.nextToken));

  return {
    items: (result.data || []) as Event[],
    nextToken: result.cursor || undefined,
    hasMore: !!result.cursor,
  };
}

/**
 * Listed concerts at this venue within `DUPLICATE_WINDOW_HOURS` of `startDateTime`, closest
 * first. Reads `byVenue` over a few whole days and compares instants in memory; see
 * `duplicateSearchRange` for why the key range alone cannot be trusted.
 */
export async function findNearDuplicateEvents(params: {
  id?: string;
  venueId: string;
  startDateTime: string;
  excludeIds?: string[];
}): Promise<Event[]> {
  const range = duplicateSearchRange(params.startDateTime);
  if (!range) return [];
  const result = await EventEntity.query
    .byVenue({ venueId: params.venueId })
    .between({ startDateTime: range.from }, { startDateTime: range.to })
    .go({ limit: 100 });
  return nearDuplicates((result.data || []) as Event[], {
    startDateTime: params.startDateTime,
    excludeIds: [...(params.excludeIds ?? []), ...(params.id ? [params.id] : [])],
  });
}

/**
 * The blocking check: events at this venue that are probably the same programme (see
 * `findLikelyDuplicates`). Same read as `findNearDuplicateEvents`. Returns nothing when the
 * venue is unresolved, since there is then no venue to compare.
 */
export async function findLikelyDuplicateEvents(
  target: LikelyTarget & { venueId?: string | null }
): Promise<Event[]> {
  if (!target.venueId) return [];
  const range = duplicateSearchRange(target.startDateTime);
  if (!range) return [];
  const result = await EventEntity.query
    .byVenue({ venueId: target.venueId })
    .between({ startDateTime: range.from }, { startDateTime: range.to })
    .go({ limit: 100 });
  return findLikelyDuplicates((result.data || []) as Event[], target);
}

/** The stored event's own likely duplicates, honouring what a person already confirmed. */
export async function findLikelyDuplicatesOfEvent(
  event: Event,
  extraNotDuplicateOf: string[] = []
): Promise<Event[]> {
  return findLikelyDuplicateEvents({
    id: event.id,
    venueId: event.venueId,
    startDateTime: event.startDateTime,
    title: event.title,
    artists: event.artists,
    notDuplicateOf: [...(event.notDuplicateOf ?? []), ...extraNotDuplicateOf],
  });
}

/** Record that a person confirmed these are different events, so nobody is asked again. */
export async function acknowledgeNotDuplicate(id: string, ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  const existing = await EventEntity.get({ id }).go();
  if (!existing.data) throw notFoundError('event', id);
  const merged = [...new Set([...(existing.data.notDuplicateOf ?? []), ...ids])];
  await EventEntity.patch({ id }).set({ notDuplicateOf: merged }).go();
}

/**
 * Everything a user has added, newest first, in every status: a draft they never finished, an
 * event waiting for review, one approved, one rejected with the moderator's note. The "My
 * events" page reads this; nothing public does.
 */
export async function listEventsByCreator(
  createdBy: string,
  params?: { limit?: number; nextToken?: string }
): Promise<{ items: Event[]; nextToken?: string; hasMore: boolean }> {
  const result = await EventEntity.query
    .byCreator({ createdBy })
    .where((attr, op) => op.notExists(attr.deletedAt))
    .go({ order: 'desc', limit: params?.limit || 50, cursor: params?.nextToken });

  return {
    items: (result.data || []) as Event[],
    nextToken: result.cursor || undefined,
    hasMore: !!result.cursor,
  };
}

/** Approved concerts only: see `listEventsByFestival`. */
export async function listEventsByOrganiser(
  organiserId: string,
  params?: { limit?: number; nextToken?: string }
): Promise<{ items: Event[]; nextToken?: string; hasMore: boolean }> {
  const result = await EventEntity.query
    .byOrganiser({ organiserId })
    .where((attr, op) => `${op.notExists(attr.deletedAt)} AND ${op.eq(attr.status, 'approved')}`)
    .go(fullPage(params?.limit || 20, params?.nextToken));

  return {
    items: (result.data || []) as Event[],
    nextToken: result.cursor || undefined,
    hasMore: !!result.cursor,
  };
}

/** Approved concerts only: see `listEventsByFestival`. */
export async function listEventsByArtForm(
  artForm: string,
  params?: { limit?: number; nextToken?: string }
): Promise<{ items: Event[]; nextToken?: string; hasMore: boolean }> {
  const limit = params?.limit || 20;
  const result = await EventEntity.query
    .byArtForm({ artForm })
    .gt({ startDateTime: new Date().toISOString() })
    .where((attr, op) => `${op.notExists(attr.deletedAt)} AND ${op.eq(attr.status, 'approved')}`)
    .go(fullPage(limit, params?.nextToken));

  return {
    items: (result.data || []) as Event[],
    nextToken: result.cursor || undefined,
    hasMore: !!result.cursor,
  };
}

// NOTE: tag filtering is done in-memory after fetching up to `limit` approved future events.
// If there are more approved future events than `limit`, results will be silently incomplete.
// The correct fix is a tag-keyed GSI (e.g. PK=TAG#${tag}, SK=startDateTime), which requires
// an infrastructure change.
export async function listEventsByTag(
  tag: string,
  params?: { limit?: number }
): Promise<{ items: Event[] }> {
  const limit = params?.limit || 100;
  const result = await EventEntity.query
    .byStatus({ status: 'approved' })
    .gt({ startDateTime: new Date().toISOString() })
    .where((attr, op) => op.notExists(attr.deletedAt))
    .go({ limit });

  return {
    items: (result.data || []).filter(e => e.tags?.includes(tag)) as Event[],
  };
}

/**
 * The `byArtist` GSI sorts ascending by event date, so an unqualified query hands back an
 * artist's *earliest* concerts — for anyone with a history that means rows from years ago
 * and never the date they are about to play. `when` splits the partition at now:
 * `upcoming` reads forward (next concert first), `past` reads backward (most recent first).
 * Omitting it keeps the whole run ascending, which is what the wizard's performances
 * section wants: every row an artist has, in one order, featured or not.
 *
 * The boundary matches `listUpcomingEvents`/`listPastEvents` — strictly after and strictly
 * before `now` — so a date cannot sit in one bucket here and the other on /events.
 */
export async function listEventsByArtist(
  artistId: string,
  params?: { limit?: number; nextToken?: string; when?: 'upcoming' | 'past' }
): Promise<{
  items: Array<{
    eventId: string;
    artistId: string;
    eventTitle: string;
    eventStartDateTime: string;
    eventDatePrecision?: string;
    artistName: string;
    artistTitle?: string;
    role?: string;
    // The query returns full junction rows, so these carry through — the
    // moderator wizard's performances section toggles them.
    isFeatured?: boolean;
    featureRank?: number;
  }>;
  nextToken?: string;
  hasMore: boolean;
}> {
  const query = EventArtistEntity.query.byArtist({ artistId });
  const now = new Date().toISOString();
  const options = { limit: params?.limit || 20, cursor: params?.nextToken };

  const result = await (params?.when === 'upcoming'
    ? query.gt({ eventStartDateTime: now }).go(options)
    : params?.when === 'past'
      ? query.lt({ eventStartDateTime: now }).go({ ...options, order: 'desc' })
      : query.go(options));

  return {
    items: result.data || [],
    nextToken: result.cursor || undefined,
    hasMore: !!result.cursor,
  };
}

export async function extractAndCreateDrafts(
  posterUploadId: string,
  posterUrl: string,
  userId: string,
  posterHash?: string,
  existingFestivalId?: string,
  sourceAttribution?: { platform: string; postId?: string; postUrl?: string },
  hint?: string,
  posterOgUrl?: string
): Promise<{ extraction: ExtractionResult; festivalId?: string; eventIds: string[] }> {
  const extraction = await extractFromPoster(posterUrl, hint);

  const eventIds: string[] = [];
  let festivalId: string | undefined = existingFestivalId;

  // Create festival if detected (skip if linking to an existing festival)
  if (!existingFestivalId && extraction.isFestival && extraction.festival) {
    const festival = await createFestival(
      {
        name: extraction.festival.name,
        description: extraction.festival.description,
        startDate: extraction.festival.startDate,
        endDate: extraction.festival.endDate,
        posterUrl,
        posterUploadId,
        tags: extraction.festival.tags,
        sponsors: extraction.festival.sponsors,
      },
      userId
    );
    festivalId = festival.id;
  }

  // Create draft events in parallel — they are independent of each other
  const ids = extraction.events.map(() => generateId());
  await Promise.all(
    extraction.events.map((eventData, i) => {
      const artForm = deriveArtForm(eventData.tags);
      return EventEntity.create({
        id: ids[i],
        festivalId,
        festivalName: extraction.festival?.name,
        posterUrl,
        posterOgUrl,
        posterUploadId,
        posterHash,
        title: eventData.title,
        description: eventData.description ?? undefined,
        startDateTime: eventData.startDateTime,
        endDateTime: eventData.endDateTime ?? undefined,
        venueName: eventData.venue?.name,
        venueAddress: printedVenueAddress(eventData.venue?.address),
        organiserName: eventData.organiser?.name || extraction.festival?.organiser?.name,
        artists: eventData.artists.map(a => ({
          name: a.name,
          title: a.title ?? undefined,
          role: a.role ?? undefined,
        })),
        artForm,
        tags: eventData.tags,
        entryType: eventData.entryType ?? undefined,
        ticketing: eventData.ticketing ?? undefined,
        contactInfo: eventData.contactInfo ?? undefined,
        sponsors: eventData.sponsors ?? undefined,
        status: 'draft',
        extractionConfidence: extraction.confidence,
        extractionRawResponse: JSON.stringify(extraction),
        extractionTimestamp: new Date().toISOString(),
        createdBy: userId,
        sourcePlatform: sourceAttribution?.platform,
        sourcePostId: sourceAttribution?.postId,
        sourcePostUrl: sourceAttribution?.postUrl,
      }).go();
    })
  );
  eventIds.push(...ids);

  if (posterHash) {
    await savePosterHash({
      hash: posterHash,
      posterUploadId,
      posterUrl,
      festivalId,
      eventIds,
      createdBy: userId,
    });
  }

  return { extraction, festivalId, eventIds };
}

/** Title of the placeholder draft that holds a poster the extractor could not read. */
export const POSTER_PENDING_TITLE = 'Poster awaiting processing';

/**
 * Keep a poster whose extraction failed. It becomes a draft with the poster and the uploader,
 * so it shows in the moderator "Unprocessed Draft Posters" queue, where Re-extract reads it
 * again. Without this a failed upload leaves no record and nobody can retry it.
 */
export async function queuePosterForRetry(input: {
  posterUploadId: string;
  posterUrl: string;
  posterOgUrl?: string;
  posterHash?: string;
  userId: string;
}): Promise<{ eventId: string }> {
  // The same file uploaded again must not add a second placeholder.
  if (input.posterHash) {
    const known = await getPosterByHash(input.posterHash);
    for (const knownId of known?.eventIds ?? []) {
      const row = await getEvent(knownId);
      if (row && row.status === 'draft' && !row.deletedAt) return { eventId: knownId };
    }
  }
  const id = generateId();
  const now = new Date().toISOString();
  await EventEntity.create({
    id,
    posterUrl: input.posterUrl,
    posterOgUrl: input.posterOgUrl,
    posterUploadId: input.posterUploadId,
    posterHash: input.posterHash,
    title: POSTER_PENDING_TITLE,
    startDateTime: now,
    artists: [],
    tags: [],
    status: 'draft',
    createdBy: input.userId,
  }).go();
  if (input.posterHash) {
    await savePosterHash({
      hash: input.posterHash,
      posterUploadId: input.posterUploadId,
      posterUrl: input.posterUrl,
      eventIds: [id],
      createdBy: input.userId,
    });
  }
  return { eventId: id };
}

/** The worker's half of a poster upload (see `poster-job.ts`). */
export async function runPosterExtraction(jobId: string): Promise<void> {
  await runPosterJob(jobId, {
    extract: job =>
      extractAndCreateDrafts(
        job.posterUploadId,
        job.posterUrl,
        job.createdBy,
        job.posterHash,
        job.existingFestivalId,
        undefined,
        undefined,
        job.posterOgUrl
      ),
    queue: job =>
      queuePosterForRetry({
        posterUploadId: job.posterUploadId,
        posterUrl: job.posterUrl,
        posterOgUrl: job.posterOgUrl,
        posterHash: job.posterHash,
        userId: job.createdBy,
      }),
  });
}

export async function listApprovedEvents(params?: {
  limit?: number;
  nextToken?: string;
}): Promise<{ items: Event[]; nextToken?: string; hasMore: boolean }> {
  const limit = params?.limit || 100;
  const result = await EventEntity.query
    .byStatus({ status: 'approved' })
    .where((attr, op) => op.notExists(attr.deletedAt))
    .go({ limit, cursor: params?.nextToken });

  return {
    items: (result.data || []) as Event[],
    nextToken: result.cursor || undefined,
    hasMore: !!result.cursor,
  };
}

export async function listApprovedEventsByMonth(yearMonth: string): Promise<Event[]> {
  const all: Event[] = [];
  let cursor: string | undefined;
  do {
    const result = await EventEntity.query
      .byStatus({ status: 'approved' })
      .begins({ startDateTime: yearMonth })
      .where((attr, op) => op.notExists(attr.deletedAt))
      .go({ limit: 100, cursor });
    all.push(...((result.data || []) as Event[]));
    cursor = result.cursor || undefined;
  } while (cursor);
  return all;
}

/**
 * Retire `loserId` into `canonicalId`: cast, RSVPs, concert logs and setlists move over, blanks on
 * the survivor are filled from the loser (`eventMergeFillPatch`), and the loser is soft-deleted
 * with `mergedIntoId`, which the event route turns into a 301. Nothing is deleted outright.
 *
 * Refused: an event into itself, either side already merged or deleted, and a live loser into a
 * keeper that is not live (the URL people hold would stop working).
 */
export async function mergeEvent(loserId: string, canonicalId: string): Promise<void> {
  if (loserId === canonicalId)
    throw createFailedError('event', 'cannot merge an event into itself');
  const canonical = await getEvent(canonicalId);
  if (!canonical || canonical.mergedIntoId) throw notFoundError('event', canonicalId);
  const loser = await EventEntity.get({ id: loserId }).go();
  if (!loser.data) throw notFoundError('event', loserId);
  if (loser.data.deletedAt || loser.data.mergedIntoId) {
    throw createFailedError('event', `Event ${loserId} is already deleted or merged`);
  }
  if (loser.data.status === 'approved' && canonical.status !== 'approved') {
    throw createFailedError(
      'event',
      `Event ${canonicalId} is not approved; merging a live event into it would break the live URL`
    );
  }

  const patch = eventMergeFillPatch(
    canonical as unknown as Record<string, unknown>,
    loser.data as unknown as Record<string, unknown>
  );
  if (Object.keys(patch).length > 0) {
    // `patch`, not `update`: a composite attribute (festivalId, artForm) in the set recomputes
    // its index keys (rule 7).
    await EventEntity.patch({ id: canonicalId })
      .set(patch as never)
      .go();
  }

  await cascadeEventMerge(loserId, canonicalId);
  await moveRsvps(loserId, canonicalId);
  await moveConcertLogs(loserId, canonicalId, {
    title: canonical.title,
    startDateTime: canonical.startDateTime,
    venueName: canonical.venueName ?? undefined,
  });
  await cascadeEventMergeToSetlist(loserId, canonicalId);
  await EventEntity.update({ id: loserId })
    .set({ deletedAt: new Date().toISOString(), mergedIntoId: canonicalId })
    .go();
}

export async function getEventMergeScore(id: string): Promise<number> {
  const [artistResult, result] = await Promise.all([
    EventArtistEntity.query.primary({ eventId: id }).go({ attributes: ['artistId'] as never[] }),
    EventEntity.get({ id }).go(),
  ]);
  let score = (artistResult.data || []).length;
  if (result.data) {
    if (result.data.description) score += 1;
    if (result.data.venueId) score += 1;
    if (result.data.organiserId) score += 1;
    if (result.data.endDateTime) score += 1;
  }
  return score;
}

/**
 * Fetch several events at once, for callers that hold a set of ids and need a field the
 * denormalized junction does not carry. The artist profile is the case in point: EventArtist
 * copies the title and start time but not `posterUrl`, so rendering posters means going back
 * to the Event rows.
 *
 * One BatchGetItem rather than a point read per id. That distinction is the whole reason this
 * exists: the profile is the most-viewed anonymous page on the site, and a loop of `getEvent`
 * over a teaser would put six sequential round trips on it.
 *
 * Soft-deleted events are dropped, so a caller never renders a concert that has been removed.
 */
export async function getEventsByIds(ids: string[]): Promise<Event[]> {
  if (ids.length === 0) return [];
  const result = await EventEntity.get(ids.map(id => ({ id }))).go();
  return ((result.data || []) as Event[]).filter(event => !event.deletedAt);
}

export { extractFromPoster, extractFromSocialPost } from './gemini';
export type { SocialPostInput } from './gemini';
export { getPosterByHash } from './poster-hash';
export { createPosterJob, failPosterJob, getPosterJob } from './poster-job';
export { getUploadUrl, uploadPosterFromBuffer } from './s3';
export type { Event } from './entity';
export type { ExtractionResult } from './extraction';
export { CreateEventSchema, UpdateEventSchema } from './schema';
