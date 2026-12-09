import { describe, expect, it, vi } from 'vitest';
import createCode from '../../api/create-code';
import validateGuess from '../../api/validate-guess';
import hint from '../../api/hint';
import resizeCode from '../../api/resize-code';
import { call } from '../helpers/http';
import { FakeServer } from '../helpers/fakeServer';

const base = { roomCode: 'ROOM1', playerId: 'p1', round: 1 };
const server = new FakeServer();

describe('POST /api/create-code', () => {
  it('stores a secret and only returns its length', async () => {
    const { status, json } = await call(createCode, { ...base, codeLength: 5, hardMode: false, lockCorrect: true });
    expect(status).toBe(200);
    expect(json).toEqual({ ok: true, codeLength: 5 });
    expect(JSON.stringify(json)).not.toMatch(/digits/);
    expect(server.secret('ROOM1', 1, 'p1')).toHaveLength(5);
  });

  it('defaults to 4 digits', async () => {
    const { json } = await call(createCode, base);
    expect(json.codeLength).toBe(4);
  });

  it.each([2, 9, 4.5])('rejects codeLength %s', async (codeLength) => {
    const { status } = await call(createCode, { ...base, codeLength });
    expect(status).toBe(400);
  });

  it('requires roomCode/playerId/round', async () => {
    expect((await call(createCode, { roomCode: 'X' })).status).toBe(400);
  });

  it('rejects non-POST', async () => {
    expect((await call(createCode, base, 'GET')).status).toBe(405);
  });

  it('survives a malformed JSON string body', async () => {
    expect((await call(createCode, '{not json')).status).toBe(400);
  });
});

describe('POST /api/validate-guess', () => {
  it('scores against the stored secret', async () => {
    server.setSecret('ROOM1', 1, 'p1', [1, 2, 3, 4]);
    const { status, json } = await call<{ result: { correctCount: number; attemptNumber: number } }>(
      validateGuess,
      { ...base, guess: [1, 3, 2, 8], lockedPositions: [], attemptNumber: 3 },
    );
    expect(status).toBe(200);
    expect(json.result.correctCount).toBe(1);
    expect(json.result.attemptNumber).toBe(3);
  });

  it('answers 409 with the real length when the code was resized', async () => {
    server.setSecret('ROOM1', 1, 'p1', [1, 2, 3, 4, 5]);
    const { status, json } = await call(validateGuess, { ...base, guess: [1, 2, 3, 4], lockedPositions: [] });
    expect(status).toBe(409);
    expect(json.codeLength).toBe(5);
  });

  it('rejects bad digits', async () => {
    server.setSecret('ROOM1', 1, 'p1', [1, 2, 3, 4]);
    expect((await call(validateGuess, { ...base, guess: [1, 2, 3, 12] })).status).toBe(400);
    expect((await call(validateGuess, { ...base, guess: 'abcd' })).status).toBe(400);
  });

  it('ignores out-of-range locked positions from the client', async () => {
    server.setSecret('ROOM1', 1, 'p1', [1, 2, 3, 4]);
    const { json } = await call<{ result: { lockedPositions: number[] } }>(validateGuess, {
      ...base,
      guess: [1, 0, 0, 9],
      lockedPositions: [7, -1, 2],
    });
    expect(json.result.lockedPositions).toEqual([0, 2]);
  });

  it('reads lockCorrect from the server, not the client', async () => {
    server.setSecret('ROOM1', 1, 'p1', [1, 2, 3, 4], false, false);
    const { json } = await call<{ result: { feedback: string[] } }>(validateGuess, {
      ...base,
      guess: [1, 2, 9, 9],
      lockCorrect: true,
    });
    expect(json.result.feedback).toEqual(['absent', 'absent', 'absent', 'absent']);
  });

  it('400s when there is no code', async () => {
    expect((await call(validateGuess, { ...base, playerId: 'ghost', guess: [1, 2, 3] })).status).toBe(400);
  });

  it('500s when Redis is unavailable', async () => {
    const url = process.env.KV_REST_API_URL;
    delete process.env.KV_REST_API_URL;
    const { status, json } = await call(validateGuess, { ...base, guess: [1, 2, 3, 4] });
    process.env.KV_REST_API_URL = url;
    expect(status).toBe(500);
    expect(String(json.error)).toMatch(/Redis credentials missing/);
  });
});

describe('POST /api/hint', () => {
  it('returns a math hint', async () => {
    server.setSecret('ROOM1', 1, 'p1', [1, 2, 3, 4]);
    const { status, json } = await call(hint, base);
    expect(status).toBe(200);
    expect(typeof json.hint).toBe('string');
  });

  it('400s without an active code', async () => {
    expect((await call(hint, { ...base, playerId: 'nobody' })).status).toBe(400);
    expect((await call(hint, {})).status).toBe(400);
  });
});

describe('POST /api/resize-code', () => {
  it('grows a code keeping the prefix', async () => {
    server.setSecret('ROOM1', 1, 'p1', [1, 2, 3, 4]);
    const { json } = await call(resizeCode, { ...base, newLength: 5 });
    expect(json).toEqual({ ok: true, codeLength: 5, changedPositions: [] });
    expect(server.secret('ROOM1', 1, 'p1').slice(0, 4)).toEqual([1, 2, 3, 4]);
  });

  it('reports a changed position when a shrink would be all-identical', async () => {
    server.setSecret('ROOM1', 1, 'p1', [7, 7, 7, 2], true);
    const { json } = await call(resizeCode, { ...base, newLength: 3 });
    expect(json.changedPositions).toEqual([2]);
    const s = server.secret('ROOM1', 1, 'p1');
    expect(s.every((d) => d === s[0])).toBe(false);
  });

  it('is a no-op at the same length', async () => {
    server.setSecret('ROOM1', 1, 'p1', [1, 2, 3, 4]);
    const { json } = await call(resizeCode, { ...base, newLength: 4 });
    expect(json.codeLength).toBe(4);
    expect(server.secret('ROOM1', 1, 'p1')).toEqual([1, 2, 3, 4]);
  });

  it.each([2, 9, 3.5])('rejects newLength %s', async (newLength) => {
    expect((await call(resizeCode, { ...base, newLength })).status).toBe(400);
  });

  it('400s without an active code / missing fields', async () => {
    expect((await call(resizeCode, { ...base, newLength: 5 })).status).toBe(400);
    expect((await call(resizeCode, { roomCode: 'X' })).status).toBe(400);
  });
});

describe('POST /api/auth-ably', () => {
  it('500s without an API key', async () => {
    vi.resetModules();
    delete process.env.ABLY_API_KEY;
    const { default: auth } = await import('../../api/auth-ably');
    expect((await call(auth, { clientId: 'x' })).status).toBe(500);
  });

  it('requires a clientId and scopes the token to the room + global chat', async () => {
    vi.resetModules();
    process.env.ABLY_API_KEY = 'app.key:secret';
    const createTokenRequest = vi.fn(async (params: unknown) => ({ params }));
    vi.doMock('ably', () => ({
      default: { Rest: class { auth = { createTokenRequest }; } },
    }));
    const { default: auth } = await import('../../api/auth-ably');
    expect((await call(auth, {})).status).toBe(400);
    const { status } = await call(auth, { clientId: 'c1', roomCode: 'ABCDE' });
    expect(status).toBe(200);
    const params = createTokenRequest.mock.calls[0][0] as { capability: Record<string, string[]> };
    expect(Object.keys(params.capability).sort()).toEqual(['cb:global:chat', 'cb:room:ABCDE']);
    vi.doUnmock('ably');
    delete process.env.ABLY_API_KEY;
  });

  it('rejects non-POST', async () => {
    const { default: auth } = await import('../../api/auth-ably');
    expect((await call(auth, {}, 'GET')).status).toBe(405);
  });
});
