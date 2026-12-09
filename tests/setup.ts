/**
 * Global test setup: swap Upstash Redis for an in-memory map so the REAL
 * serverless handlers (and api/_lib/kv.ts) run unmodified in tests.
 */
import { vi, beforeEach } from 'vitest';

process.env.KV_REST_API_URL = 'https://fake-redis.test';
process.env.KV_REST_API_TOKEN = 'test-token';

export const fakeRedisStore = new Map<string, unknown>();
(globalThis as Record<string, unknown>).__fakeRedis = fakeRedisStore;

vi.mock('@upstash/redis', () => {
  class Redis {
    constructor(_opts: { url: string; token: string }) {}
    private get store() {
      return (globalThis as Record<string, unknown>).__fakeRedis as Map<string, unknown>;
    }
    async set(key: string, value: unknown, opts: { nx?: boolean } = {}): Promise<'OK' | null> {
      if (opts.nx && this.store.has(key)) return null;
      this.store.set(key, value);
      return 'OK';
    }
    async expire(): Promise<number> {
      return 1;
    }
    private zset(key: string): Map<string, number> {
      let z = this.store.get(key) as Map<string, number> | undefined;
      if (!z) {
        z = new Map();
        this.store.set(key, z);
      }
      return z;
    }
    private sorted(key: string): [string, number][] {
      return [...this.zset(key).entries()].sort((a, b) => a[1] - b[1] || (a[0] < b[0] ? -1 : 1));
    }
    async zadd(key: string, e: { score: number; member: string }): Promise<number> {
      this.zset(key).set(e.member, e.score);
      return 1;
    }
    async zrange(key: string, start: number, stop: number, opts: { withScores?: boolean } = {}) {
      const rows = this.sorted(key).slice(start, stop + 1);
      return opts.withScores ? rows.flat() : rows.map((r) => r[0]);
    }
    async zcard(key: string): Promise<number> {
      return this.zset(key).size;
    }
    async zrank(key: string, member: string): Promise<number | null> {
      const i = this.sorted(key).findIndex((r) => r[0] === member);
      return i < 0 ? null : i;
    }
    async get<T>(key: string): Promise<T | null> {
      const store = (globalThis as Record<string, unknown>).__fakeRedis as Map<string, unknown>;
      return (store.get(key) as T) ?? null;
    }
  }
  return { Redis };
});

beforeEach(() => {
  fakeRedisStore.clear();
});
