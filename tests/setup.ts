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
    async set(key: string, value: unknown): Promise<'OK'> {
      const store = (globalThis as Record<string, unknown>).__fakeRedis as Map<string, unknown>;
      store.set(key, value);
      return 'OK';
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
