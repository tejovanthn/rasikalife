import { UpdateCommand } from '@aws-sdk/lib-dynamodb';
import type { z } from 'zod';
import { TABLE_NAME, dynamoClient } from '../../db/client';
import { keyOfEntity } from '../../db/keys';
import { createTtlMemo } from '../../shared/ttl-memo';
import { generateId } from '../../utils';
import { getArtist } from '../artist';
import {
  createCompositionRaga,
  deleteCompositionRaga,
  getCompositionRagas,
  getCompositionsByRaga as getRagaJunctionRecords,
} from '../composition_raga';
import {
  createCompositionTala,
  deleteCompositionTala,
  getCompositionTalas,
  getCompositionsByTala as getTalaJunctionRecords,
} from '../composition_tala';
import { notFoundError } from '../helpers';
import { RagaEntity } from '../raga/entity';
import { TalaEntity } from '../tala/entity';
import { CompositionEntity } from './entity';
import type { Composition } from './entity';
import type { CreateCompositionSchema, UpdateCompositionSchema } from './schema';
import { sourcesOf } from './sources';

export type CreateCompositionInput = z.infer<typeof CreateCompositionSchema>;
export type UpdateCompositionInput = z.infer<typeof UpdateCompositionSchema>;

// Alias for backward compatibility during transition
export type Lyrics = Array<{
  type: string;
  order: number;
  text: string;
  number?: number;
  ragaName?: string;
}>;

export interface CompositionWithRelations {
  id: string;
  title: string;
  composer: { id: string; name: string };
  language: string;
  lyricsV1: Array<{
    type: string;
    order: number;
    text: string;
    number?: number;
    ragaName?: string;
  }>;
  ragas: Array<{ id: string; name: string }>;
  talas: Array<{ id: string; name: string }>;
  sources: string[];
  /** Swara notation, preformatted. Only on a single-record read; lists leave it out. */
  notation?: string;
  /** An English translation or gist. Kept apart from `lyricsV1`, which is transliterated. */
  meaning?: string;
  description?: string;
  compositionType?: string;
  tags?: string[];
  createdAt: string;
  updatedAt: string;
  version: number;
  lastEditedBy?: string;
  mergedIntoId?: string;
}

/**
 * The one shape every reader returns. It once lived as seven copies, and the copies had
 * all dropped `meaning` and `mergedIntoId`: no page ever showed a meaning, and a merged
 * composition never redirected. `notation` is left to single-record reads, since it runs
 * to tens of kilobytes and list pages never show it.
 */
export function toCompositionWithRelations(comp: Composition): CompositionWithRelations {
  return {
    id: comp.id,
    title: comp.title,
    composer: comp.composer,
    language: comp.language,
    lyricsV1: comp.lyricsV1 || [],
    ragas: comp.ragas || [],
    talas: comp.talas || [],
    sources: sourcesOf(comp),
    meaning: comp.meaning,
    description: comp.description,
    compositionType: comp.compositionType,
    tags: comp.tags,
    createdAt: comp.createdAt,
    updatedAt: comp.updatedAt,
    version: comp.version,
    lastEditedBy: comp.lastEditedBy,
    mergedIntoId: comp.mergedIntoId,
  };
}

// Generic junction creation helper (addresses DHH duplication feedback)
async function createJunctionRecords<T>(
  records: T[],
  createFn: (record: T) => Promise<unknown>
): Promise<void> {
  if (records?.length > 0) {
    await Promise.all(records.map(createFn));
  }
}

// Convert ID arrays to name maps for denormalization — uses BatchGet (one RTT per entity type)
async function createNameMaps(
  ragaIds: string[],
  talaIds: string[]
): Promise<{
  ragas: Array<{ id: string; name: string }>;
  talas: Array<{ id: string; name: string }>;
}> {
  const [ragaResult, talaResult] = await Promise.all([
    ragaIds.length
      ? RagaEntity.get(ragaIds.map(id => ({ id }))).go()
      : Promise.resolve({ data: [] as Array<{ id: string; name: string }> }),
    talaIds.length
      ? TalaEntity.get(talaIds.map(id => ({ id }))).go()
      : Promise.resolve({ data: [] as Array<{ id: string; name: string }> }),
  ]);

  return {
    ragas: (ragaResult.data ?? []).map(r => ({ id: r.id, name: r.name })),
    talas: (talaResult.data ?? []).map(t => ({ id: t.id, name: t.name })),
  };
}

export async function createComposition(input: CreateCompositionInput): Promise<Composition> {
  const { ragaIds = [], talaIds = [], ...data } = input;

  // Fetch related entities for denormalization
  const nameMaps = await createNameMaps(ragaIds, talaIds);

  const result = await CompositionEntity.create({
    id: generateId(),
    title: data.title,
    composerId: data.composer.id,
    composer: data.composer,
    language: data.language,
    lyricsV1: data.lyricsV1 || [],
    ragas: nameMaps.ragas,
    talas: nameMaps.talas,
    sources: data.sources,
    notation: data.notation,
    meaning: data.meaning,
    description: data.description,
    compositionType: data.compositionType,
    tags: data.tags,
  }).go();

  if (!result.data) throw new Error('Failed to create composition');

  // Create junction records for reverse lookups
  await Promise.all([
    createJunctionRecords(ragaIds, (ragaId: string) =>
      createCompositionRaga({ compositionId: result.data.id, ragaId })
    ),
    createJunctionRecords(talaIds, (talaId: string) =>
      createCompositionTala({ compositionId: result.data.id, talaId })
    ),
  ]);

  return result.data;
}

// Single efficient query (addresses N+1 feedback)
export async function getComposition(id: string): Promise<CompositionWithRelations | null> {
  const result = await CompositionEntity.get({ id }).go();
  if (!result.data) {
    return null;
  }

  if (result.data.deletedAt && !result.data.mergedIntoId) {
    return null;
  }

  return { ...toCompositionWithRelations(result.data), notation: result.data.notation };
}

/**
 * The first page of a composer's or a raga's works, kept for five minutes per instance. A
 * composition page shows both lists, and a crawler's next page usually shares them. A "next
 * page" read (it has a cursor) is not kept.
 */
const relatedLists = createTtlMemo<{
  items: CompositionWithRelations[];
  nextToken?: string;
  hasMore: boolean;
}>({ ttlMs: 5 * 60 * 1000, maxEntries: 200 });

/** For tests: forget the kept lists. */
export const clearRelatedLists = () => relatedLists.clear();

export function getCompositionsByComposer(
  composerId: string,
  params?: { limit?: number; nextToken?: string }
): ReturnType<typeof loadCompositionsByComposer> {
  if (params?.nextToken) return loadCompositionsByComposer(composerId, params);
  return relatedLists(`composer:${composerId}:${params?.limit ?? ''}`, () =>
    loadCompositionsByComposer(composerId, params)
  );
}

async function loadCompositionsByComposer(
  composerId: string,
  params?: { limit?: number; nextToken?: string }
): Promise<{
  items: CompositionWithRelations[];
  nextToken?: string;
  hasMore: boolean;
}> {
  const limit = params?.limit || 20;

  const result = await CompositionEntity.query
    .byComposer({ composerId })
    .where((attr, op) => op.notExists(attr.deletedAt))
    .go({
      limit,
      cursor: params?.nextToken,
    });
  const compositions = result.data || [];

  // Transform to CompositionWithRelations
  const items = compositions.map(toCompositionWithRelations);

  return {
    items,
    nextToken: result.cursor || undefined,
    hasMore: !!result.cursor,
  };
}

export function getCompositionsByRaga(
  ragaId: string,
  params?: { limit?: number; nextToken?: string }
): ReturnType<typeof loadCompositionsByRaga> {
  if (params?.nextToken) return loadCompositionsByRaga(ragaId, params);
  return relatedLists(`raga:${ragaId}:${params?.limit ?? ''}`, () =>
    loadCompositionsByRaga(ragaId, params)
  );
}

async function loadCompositionsByRaga(
  ragaId: string,
  params?: { limit?: number; nextToken?: string }
): Promise<{
  items: CompositionWithRelations[];
  nextToken?: string;
  hasMore: boolean;
}> {
  const limit = params?.limit || 20;

  const junctionResult = await getRagaJunctionRecords(ragaId, {
    limit,
    nextToken: params?.nextToken,
  });

  if (!junctionResult.items?.length) {
    return { items: [], hasMore: false };
  }

  // Batch fetch full compositions
  const compositionIds = junctionResult.items.map(j => ({ id: j.compositionId }));
  const compositions = await CompositionEntity.get(compositionIds).go();

  // Transform to CompositionWithRelations, filtering out soft-deleted
  const items = (compositions.data || [])
    .filter(composition => !composition.deletedAt)
    .map(toCompositionWithRelations);

  return {
    items,
    nextToken: junctionResult.nextToken,
    hasMore: junctionResult.hasMore,
  };
}

/**
 * Orders a raga's compositions for its page: the ones a source names as the way to learn the
 * raga (`firstIds`, in that order), then by search volume, then those with lyrics, then by
 * title. Pure, so the order is testable without a table.
 */
export function rankCompositions<
  T extends { id: string; title: string; searchVolume?: number; lyricsV1?: unknown[] },
>(compositions: T[], firstIds: string[] = []): T[] {
  const first = new Map(firstIds.map((id, i) => [id, i]));
  return [...compositions].sort((a, b) => {
    const fa = first.get(a.id) ?? Number.POSITIVE_INFINITY;
    const fb = first.get(b.id) ?? Number.POSITIVE_INFINITY;
    if (fa !== fb) return fa - fb;
    const volume = (b.searchVolume ?? 0) - (a.searchVolume ?? 0);
    if (volume !== 0) return volume;
    const lyrics = Number((b.lyricsV1?.length ?? 0) > 0) - Number((a.lyricsV1?.length ?? 0) > 0);
    if (lyrics !== 0) return lyrics;
    return a.title.localeCompare(b.title);
  });
}

/**
 * A raga's compositions, ranked, with the total. Reads every junction row, because ranking
 * needs the whole set: a raga holds a few hundred at most (Shankarabharanam 322), and the page
 * that calls this is cached for a week. The paginated `getCompositionsByRaga` stays for the
 * full list, which is ordered by the junction.
 */
export async function getRankedCompositionsByRaga(
  ragaId: string,
  params?: { limit?: number; firstIds?: string[] }
): Promise<{ items: CompositionWithRelations[]; total: number }> {
  const ids: string[] = [];
  let nextToken: string | undefined;
  do {
    const page = await getRagaJunctionRecords(ragaId, { limit: 100, nextToken });
    ids.push(...page.items.map(j => j.compositionId));
    nextToken = page.nextToken;
  } while (nextToken);

  if (ids.length === 0) return { items: [], total: 0 };

  const { data } = await CompositionEntity.get(ids.map(id => ({ id }))).go();
  const live = (data ?? []).filter(c => !c.deletedAt);
  const ranked = rankCompositions(live, params?.firstIds);
  return {
    items: ranked.slice(0, params?.limit ?? 6).map(toCompositionWithRelations),
    total: live.length,
  };
}

export async function getCompositionsByTala(
  talaId: string,
  params?: { limit?: number; nextToken?: string }
): Promise<{
  items: CompositionWithRelations[];
  nextToken?: string;
  hasMore: boolean;
}> {
  const limit = params?.limit || 20;

  const junctionResult = await getTalaJunctionRecords(talaId, {
    limit,
    nextToken: params?.nextToken,
  });

  if (!junctionResult.items?.length) {
    return { items: [], hasMore: false };
  }

  // Batch fetch full compositions
  const compositionIds = junctionResult.items.map(j => ({ id: j.compositionId }));
  const compositions = await CompositionEntity.get(compositionIds).go();

  // Transform to CompositionWithRelations, filtering out soft-deleted
  const items = (compositions.data || [])
    .filter(composition => !composition.deletedAt)
    .map(toCompositionWithRelations);

  return {
    items,
    nextToken: junctionResult.nextToken,
    hasMore: junctionResult.hasMore,
  };
}

export async function getCompositionsByLanguage(
  language: string,
  params?: { limit?: number; nextToken?: string }
): Promise<{
  items: CompositionWithRelations[];
  nextToken?: string;
  hasMore: boolean;
}> {
  const limit = params?.limit || 20;

  const result = await CompositionEntity.query
    .byLanguage({ language })
    .where((attr, op) => op.notExists(attr.deletedAt))
    .go({
      limit,
      cursor: params?.nextToken,
    });

  const compositions = result.data || [];

  // Transform to CompositionWithRelations
  const items = compositions.map(toCompositionWithRelations);

  return {
    items,
    nextToken: result.cursor || undefined,
    hasMore: !!result.cursor,
  };
}

async function updateRagaRelations(
  compositionId: string,
  ragaIds: string[],
  out: Record<string, unknown>
): Promise<void> {
  const existing = await getCompositionRagas(compositionId);
  await Promise.all(existing.items.map(r => deleteCompositionRaga(compositionId, r.ragaId)));
  if (ragaIds.length > 0) {
    await Promise.all(ragaIds.map(ragaId => createCompositionRaga({ compositionId, ragaId })));
  }
  const result = ragaIds.length
    ? ((await RagaEntity.get(ragaIds.map(id => ({ id }))).go()).data ?? [])
    : [];
  out.ragas = result.map(r => ({ id: r.id, name: r.name }));
}

async function updateTalaRelations(
  compositionId: string,
  talaIds: string[],
  out: Record<string, unknown>
): Promise<void> {
  const existing = await getCompositionTalas(compositionId);
  await Promise.all(existing.items.map(t => deleteCompositionTala(compositionId, t.talaId)));
  if (talaIds.length > 0) {
    await Promise.all(talaIds.map(talaId => createCompositionTala({ compositionId, talaId })));
  }
  const result = talaIds.length
    ? ((await TalaEntity.get(talaIds.map(id => ({ id }))).go()).data ?? [])
    : [];
  out.talas = result.map(t => ({ id: t.id, name: t.name }));
}

export async function updateComposition(
  id: string,
  input: UpdateCompositionInput
): Promise<Composition> {
  const { ragaIds, talaIds, ...compositionData } = input;

  const definedData: Record<string, unknown> = Object.fromEntries(
    Object.entries(compositionData).filter(([_, value]) => value !== undefined)
  );

  if (input.composer) {
    definedData.composerId = input.composer.id;
  }

  await Promise.all([
    ragaIds !== undefined ? updateRagaRelations(id, ragaIds, definedData) : Promise.resolve(),
    talaIds !== undefined ? updateTalaRelations(id, talaIds, definedData) : Promise.resolve(),
  ]);

  const result = await CompositionEntity.update({ id }).set(definedData).go();

  if (!result.data) {
    throw new Error(`Composition ${id} not found`);
  }

  return result.data as Composition;
}

export async function softDeleteComposition(id: string): Promise<void> {
  await CompositionEntity.update({ id }).set({ deletedAt: new Date().toISOString() }).go();
}

export async function deleteComposition(id: string): Promise<void> {
  // Delete junction table records first
  const [existingRagas, existingTalas] = await Promise.all([
    getCompositionRagas(id),
    getCompositionTalas(id),
  ]);

  await Promise.all([
    ...existingRagas.items.map(raga => deleteCompositionRaga(id, raga.ragaId)),
    ...existingTalas.items.map(tala => deleteCompositionTala(id, tala.talaId)),
  ]);

  // Delete composition
  await CompositionEntity.delete({ id }).go();
}

export async function getCompositionsByName(name: string): Promise<CompositionWithRelations[]> {
  // Explicitly set a high limit to ensure all matching compositions are returned
  const result = await CompositionEntity.query
    .byName({ title: name })
    .where((attr, op) => op.notExists(attr.deletedAt))
    .go({
      limit: 1000, // High limit to get all matching compositions
    });
  const compositions = result.data || [];

  const compositionsWithRelations = compositions.map(toCompositionWithRelations);

  return compositionsWithRelations;
}

/**
 * Every live composition of one type, as slim rows. The type has no index, so this pages
 * through the list index and filters; the pages that call it are cached.
 */
export async function listCompositionsByType(
  compositionType: string
): Promise<Array<{ id: string; title: string; composer: { id: string; name: string } }>> {
  const rows: Array<{ id: string; title: string; composer: { id: string; name: string } }> = [];
  let cursor: string | undefined;
  do {
    const result = await CompositionEntity.query
      .list({})
      .where(
        (attr, op) =>
          `${op.notExists(attr.deletedAt)} AND ${op.eq(attr.compositionType, compositionType)}`
      )
      .go({ limit: 500, cursor });
    for (const c of result.data || []) {
      rows.push({ id: c.id, title: c.title, composer: c.composer });
    }
    cursor = result.cursor || undefined;
  } while (cursor);
  return rows;
}

export async function listCompositions(params?: { limit?: number; nextToken?: string }): Promise<{
  items: CompositionWithRelations[];
  nextToken?: string;
  hasMore: boolean;
}> {
  const limit = params?.limit || 20;

  // Query the list index for efficient sorted retrieval
  const result = await CompositionEntity.query
    .list({})
    .where((attr, op) => op.notExists(attr.deletedAt))
    .go({
      limit,
      cursor: params?.nextToken,
    });

  // For each composition, we need to enrich it with relations
  const enrichedCompositions = (result.data || []).map(toCompositionWithRelations);

  return {
    items: enrichedCompositions,
    nextToken: result.cursor || undefined,
    hasMore: !!result.cursor,
  };
}

export async function mergeComposition(loserId: string, canonicalId: string): Promise<void> {
  const canonical = await getComposition(canonicalId);
  if (!canonical) throw notFoundError('composition', canonicalId);
  const loser = await CompositionEntity.get({ id: loserId }).go();
  if (!loser.data) throw notFoundError('composition', loserId);

  // No cascade needed — compositions are not referenced by other entities
  await CompositionEntity.update({ id: loserId })
    .set({ deletedAt: new Date().toISOString(), mergedIntoId: canonicalId })
    .go();
}

export async function getCompositionMergeScore(id: string): Promise<number> {
  const result = await CompositionEntity.get({ id }).go();
  if (!result.data) return 0;

  let score = 0;
  if (result.data.lyricsV1 && result.data.lyricsV1.length > 0) score += 2;
  if (result.data.ragas && result.data.ragas.length > 0) score += 1;
  if (result.data.talas && result.data.talas.length > 0) score += 1;
  if (sourcesOf(result.data).length > 0) score += 1;
  return score;
}

export async function adjustPerformanceCount(compositionId: string, delta: number): Promise<void> {
  await dynamoClient.send(
    new UpdateCommand({
      TableName: TABLE_NAME,
      // ElectroDB lowercases composite key values, so the key must be derived from
      // the entity rather than hand-built in uppercase, or this writes a phantom row.
      Key: keyOfEntity(CompositionEntity, { id: compositionId }),
      UpdateExpression: 'ADD performanceCount :delta',
      ExpressionAttributeValues: { ':delta': delta },
    })
  );
}

// Types
export type { Composition } from './entity';

// Schemas
export {
  CreateCompositionSchema,
  UpdateCompositionSchema,
} from './schema';

/** Written only by `search-volume-import`; a patch, so a deleted id fails rather than creating. */
export async function setCompositionSearchVolume(
  id: string,
  searchVolume: number,
  checkedAt: string
): Promise<void> {
  await CompositionEntity.patch({ id })
    .set({ searchVolume, searchVolumeCheckedAt: checkedAt })
    .go();
}
