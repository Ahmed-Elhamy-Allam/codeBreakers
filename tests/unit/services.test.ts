import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, ApiRequestError } from '@/services/api';
import { saveSession, loadSession, clearSession } from '@/services/session';
import { sanitizeConfig } from '@/stores/gameStore';
import { localApi } from '@/dev/offline';
import { DEFAULT_ROOM_CONFIG } from '@/types/game';

function jsonResponse(status: number, body: unknown) {
  return { ok: status < 400, status, json: async () => body } as Response;
}

describe('api client', () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock);
    fetchMock.mockReset();
  });
  afterEach(() => vi.unstubAllGlobals());

  const guessArgs = { roomCode: 'R', playerId: 'p', round: 1, guess: [1, 2, 3], lockedPositions: [], attemptNumber: 1 };

  it('returns the result on success', async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, { ok: true, result: { solved: true } }));
    expect(await api.validateGuess(guessArgs)).toEqual({ solved: true });
    expect(fetchMock).toHaveBeenCalledWith('/api/validate-guess', expect.objectContaining({ method: 'POST' }));
  });

  it('keeps status and extra fields on errors (e.g. 409 codeLength)', async () => {
    fetchMock.mockResolvedValue(jsonResponse(409, { ok: false, error: 'resized', codeLength: 5 }));
    const err = await api.validateGuess(guessArgs).catch((e) => e);
    expect(err).toBeInstanceOf(ApiRequestError);
    expect(err.status).toBe(409);
    expect(err.data.codeLength).toBe(5);
    expect(fetchMock).toHaveBeenCalledTimes(1); // 4xx is never retried
  });

  it('retries once on a 5xx or network error', async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse(500, { ok: false, error: 'boom' }))
      .mockResolvedValueOnce(jsonResponse(200, { ok: true, hint: 'sum is 6' }));
    expect(await api.hint({ roomCode: 'R', playerId: 'p', round: 1 })).toBe('sum is 6');

    fetchMock.mockReset();
    fetchMock.mockRejectedValue(new TypeError('offline'));
    const err = await api.hint({ roomCode: 'R', playerId: 'p', round: 1 }).catch((e) => e);
    expect(err.message).toMatch(/Network problem/);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('createCode and resizeCode retry harder (they gate the round)', async () => {
    fetchMock.mockRejectedValue(new TypeError('offline'));
    await api.createCode({ roomCode: 'R', playerId: 'p', round: 1, codeLength: 4, hardMode: false, lockCorrect: true }).catch(() => undefined);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    fetchMock.mockReset();
    fetchMock.mockResolvedValue(jsonResponse(200, { ok: true, codeLength: 5, changedPositions: [] }));
    expect((await api.resizeCode({ roomCode: 'R', playerId: 'p', round: 1, newLength: 5 })).codeLength).toBe(5);
  });

  it('handles a non-JSON error body', async () => {
    fetchMock.mockResolvedValue({ ok: false, status: 502, json: async () => { throw new Error('html'); } } as unknown as Response);
    const err = await api.hint({ roomCode: 'R', playerId: 'p', round: 1 }).catch((e) => e);
    expect(err.status).toBe(502);
  });

  it('times out a hung request', async () => {
    vi.useFakeTimers();
    fetchMock.mockImplementation((_url, init: RequestInit) =>
      new Promise((_res, rej) => init.signal?.addEventListener('abort', () => rej(new Error('aborted')))),
    );
    const p = api.hint({ roomCode: 'R', playerId: 'p', round: 1 }).catch((e) => e);
    await vi.advanceTimersByTimeAsync(25_000);
    expect((await p).message).toMatch(/Network problem/);
    vi.useRealTimers();
  });
});

describe('session', () => {
  it('saves, loads and clears the seat', () => {
    clearSession();
    expect(loadSession()).toBeNull();
    saveSession({ playerId: 'p', roomCode: 'ABCDE', name: 'Ada' });
    expect(loadSession()).toEqual({ playerId: 'p', roomCode: 'ABCDE', name: 'Ada' });
    clearSession();
    expect(loadSession()).toBeNull();
  });

  it('ignores corrupt data', () => {
    sessionStorage.setItem('mpu:session', '{nope');
    expect(loadSession()).toBeNull();
    sessionStorage.setItem('mpu:session', '{"playerId":"p"}');
    expect(loadSession()).toBeNull();
  });
});

describe('sanitizeConfig', () => {
  it('clamps nonsense input', () => {
    const c = sanitizeConfig({
      ...DEFAULT_ROOM_CONFIG,
      totalTimeSeconds: NaN,
      totalTries: 9999,
      teamCount: 7 as never,
      rounds: 0,
      codeLength: 12,
      hintCost: 0,
    });
    expect(c.totalTimeSeconds).toBe(600);
    expect(c.totalTries).toBe(200);
    expect(c.teamCount).toBe(2);
    expect(c.rounds).toBe(1);
    expect(c.codeLength).toBe(8);
    expect(c.hintCost).toBe(1);
  });

  it('never lets a hint cost the whole pool', () => {
    expect(sanitizeConfig({ ...DEFAULT_ROOM_CONFIG, mode: 'tries', totalTries: 5, hintCost: 50 }).hintCost).toBe(4);
  });
});

describe('offline dev API', () => {
  beforeEach(() => localStorage.clear());

  it('follows the same rules as the server', async () => {
    const base = { roomCode: 'R', playerId: 'p', round: 1 };
    await localApi.createCode({ ...base, codeLength: 4, hardMode: false, lockCorrect: true });
    const stored = JSON.parse(localStorage.getItem('mpu:code:R:1:p')!);
    const r = await localApi.validateGuess({ ...base, guess: stored.digits, lockedPositions: [], attemptNumber: 1 });
    expect(r.solved).toBe(true);
    expect(typeof (await localApi.hint(base))).toBe('string');
    const resized = await localApi.resizeCode({ ...base, newLength: 5 });
    expect(resized.codeLength).toBe(5);
    const err = await localApi.validateGuess({ ...base, guess: [1, 2, 3, 4], lockedPositions: [], attemptNumber: 2 }).catch((e) => e);
    expect(err.status).toBe(409);
    expect(err.data.codeLength).toBe(5);
    await expect(localApi.hint({ ...base, playerId: 'ghost' })).rejects.toThrow();
  });

  it('deals shared codes and X-Rays like the server', async () => {
    const base = { roomCode: 'R', round: 2 };
    await localApi.createCode({ ...base, playerId: 'a', playerIds: ['a', 'b'], codeLength: 4, hardMode: false, lockCorrect: true });
    const a = JSON.parse(localStorage.getItem('mpu:code:R:2:a')!).digits as number[];
    expect(JSON.parse(localStorage.getItem('mpu:code:R:2:b')!).digits).toEqual(a);
    const x = await localApi.xray({ ...base, playerId: 'a', known: [0, 1, 2] });
    expect(x).toEqual({ hint: `X-Ray: slot 4 is ${a[3]}.`, position: 3 });
  });

  it('runs a local Daily Vault', async () => {
    const info = await localApi.daily.info();
    expect(info.codeLength).toBe(5);
    await localApi.daily.guess('me', [0, 1, 2, 3, 4]);
    const code = JSON.parse(localStorage.getItem(`mpu:daily:${info.date}:code`)!) as number[];
    const win = await localApi.daily.guess('me', code);
    expect(win.result.solved).toBe(true);
    expect(win.tries).toBe(2);
    await expect(localApi.daily.guess('me', code)).rejects.toThrow(/already/);
    await localApi.daily.submit('me', 'Ada');
    const board = await localApi.daily.board('me');
    expect(board.top.map((e) => e.name)).toEqual(['Ada']);
  });
});
