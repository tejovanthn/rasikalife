/**
 * A short-lived, per-Lambda-instance cache for reads that many pages share.
 *
 * A composition page reads its composer's other works and its raga's other works. Crawlers walk
 * the catalogue, so the next page usually has the same composer or raga, and a warm instance
 * reads the same rows again and again (each read is billed on the whole item, lyrics and
 * notation included). Keep the answer for a few minutes instead.
 *
 * What it does not do: it never spans instances, and it does not clear on a write. A page that
 * shows a stale related list lives at most `ttlMs` longer than the write. Keep `ttlMs` short.
 * A failed load is not kept. The oldest entry goes first when the map is full.
 */
export function createTtlMemo<T>(options: {
  ttlMs: number;
  maxEntries: number;
  now?: () => number;
}) {
  const now = options.now ?? Date.now;
  const entries = new Map<string, { at: number; value: Promise<T> }>();

  function remember(key: string, load: () => Promise<T>): Promise<T> {
    const hit = entries.get(key);
    if (hit && now() - hit.at < options.ttlMs) return hit.value;

    const value = load();
    entries.delete(key);
    entries.set(key, { at: now(), value });
    if (entries.size > options.maxEntries) {
      const oldest = entries.keys().next().value;
      if (oldest !== undefined) entries.delete(oldest);
    }
    value.catch(() => {
      if (entries.get(key)?.value === value) entries.delete(key);
    });
    return value;
  }
  remember.clear = () => entries.clear();
  return remember;
}
