import { describe, expect, it, vi } from 'vitest';
import { createTtlMemo } from './ttl-memo';

function setup(options: { ttlMs?: number; maxEntries?: number } = {}) {
  let t = 0;
  const remember = createTtlMemo<string>({
    ttlMs: options.ttlMs ?? 1000,
    maxEntries: options.maxEntries ?? 10,
    now: () => t,
  });
  const advance = (ms: number) => {
    t += ms;
    return t;
  };
  return { remember, advance };
}

describe('createTtlMemo', () => {
  it('loads once per key inside the window', async () => {
    const { remember } = setup();
    const load = vi.fn().mockResolvedValue('a');
    expect(await remember('k', load)).toBe('a');
    expect(await remember('k', load)).toBe('a');
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('shares one load between callers that ask at the same time', async () => {
    const { remember } = setup();
    const load = vi.fn().mockResolvedValue('a');
    await Promise.all([remember('k', load), remember('k', load)]);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('keeps keys apart', async () => {
    const { remember } = setup();
    expect(await remember('x', async () => 'x')).toBe('x');
    expect(await remember('y', async () => 'y')).toBe('y');
  });

  it('loads again after the window', async () => {
    const { remember, advance } = setup({ ttlMs: 1000 });
    const load = vi.fn().mockResolvedValueOnce('old').mockResolvedValueOnce('new');
    await remember('k', load);
    advance(1000);
    expect(await remember('k', load)).toBe('new');
  });

  it('does not keep a failed load', async () => {
    const { remember } = setup();
    const load = vi.fn().mockRejectedValueOnce(new Error('boom')).mockResolvedValueOnce('ok');
    await expect(remember('k', load)).rejects.toThrow('boom');
    expect(await remember('k', load)).toBe('ok');
  });

  it('forgets everything on clear', async () => {
    const { remember } = setup();
    const load = vi.fn().mockResolvedValue('a');
    await remember('k', load);
    remember.clear();
    await remember('k', load);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('drops the oldest entry when full', async () => {
    const { remember } = setup({ maxEntries: 2 });
    const load = vi.fn(async () => 'v');
    await remember('a', load);
    await remember('b', load);
    await remember('c', load);
    await remember('a', load);
    expect(load).toHaveBeenCalledTimes(4);
  });
});
