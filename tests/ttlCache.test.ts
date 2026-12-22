import { describe, expect, it } from 'vitest';
import { TtlCache } from '../src/cache/ttlCache.js';

describe('TtlCache', () => {
  it('misses an unknown SKU', () => {
    expect(new TtlCache<string, number>().get('unknown')).toBeUndefined();
  });

  it('returns a cached zero quantity', () => {
    const cache = new TtlCache<string, number>(() => 0);
    cache.set('widget', 0, 100);
    expect(cache.get('widget')).toBe(0);
  });

  it('expires an entry at its deadline', () => {
    let now = 100;
    const cache = new TtlCache<string, number>(() => now);
    cache.set('widget', 12, 10);
    now = 109;
    expect(cache.get('widget')).toBe(12);
    now = 110;
    expect(cache.get('widget')).toBeUndefined();
    expect(cache.delete('widget')).toBe(false);
  });

  it('refreshes both the value and deadline when overwritten', () => {
    let now = 0;
    const cache = new TtlCache<string, number>(() => now);
    cache.set('widget', 12, 10);
    now = 9;
    cache.set('widget', 7, 10);
    now = 10;
    expect(cache.get('widget')).toBe(7);
  });

  it('rejects invalid TTLs and supports explicit invalidation', () => {
    const cache = new TtlCache<string, number>(() => 0);
    for (const ttl of [0, -1, NaN, Infinity]) {
      expect(() => cache.set('widget', 12, ttl)).toThrow(RangeError);
    }
    cache.set('widget', 12, 100);
    expect(cache.delete('widget')).toBe(true);
    expect(cache.get('widget')).toBeUndefined();
  });

  it('keeps inventory cached while a follow-up request is scheduled', () => {
    let now = 0;
    const cache = new TtlCache<string, number>(() => now);
    const ttlMs = 365;
    const scheduledAt = 20;
    cache.set('widget', 12, ttlMs);

    // Model on-time and jittered arrivals on either side of the TTL deadline.
    now = scheduledAt;
    expect(cache.get('widget')).toBe(12);
    now = ttlMs - 1;
    expect(cache.get('widget')).toBe(12);
    now = ttlMs;
    expect(cache.get('widget')).toBeUndefined();
  });
});
