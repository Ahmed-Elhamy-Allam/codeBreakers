import { afterEach, describe, expect, it, vi } from 'vitest';
import { explainAuthFailure, fetchAblyToken, ServerUnreachableError } from '@/services/ablyAuth';

afterEach(() => vi.unstubAllGlobals());

describe('fetchAblyToken', () => {
  it('returns the token request', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ keyName: 'k' }) })));
    expect(await fetchAblyToken({ clientId: 'c', roomCode: 'R' })).toEqual({ keyName: 'k' });
  });

  it('explains a missing /api (plain vite without proxy) instead of hanging', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 404, json: async () => ({}) })));
    const err = await fetchAblyToken({ clientId: 'c' }).catch((e) => e);
    expect(err).toBeInstanceOf(ServerUnreachableError);
    expect(err.message).toMatch(/\/api isn't running/);
  });

  it('explains network failures and server misconfiguration', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('offline'); }));
    expect((await fetchAblyToken({ clientId: 'c' }).catch((e) => e)).message).toMatch(/internet connection/);
    expect(explainAuthFailure(500)).toMatch(/Ably key/);
    expect(explainAuthFailure(403)).toMatch(/403/);
  });
});
