/** Shared codes, X-Ray / fresh hints, and the Daily Vault endpoint. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import createCode from '../../api/create-code';
import validateGuess from '../../api/validate-guess';
import hint from '../../api/hint';
import daily, { todayUtc } from '../../api/daily';
import { dailyScore } from '../../api/_lib/kv';
import { allHints } from '../../api/_lib/codegen';
import { call } from '../helpers/http';
import { FakeServer } from '../helpers/fakeServer';
import type { DailyBoardResponse, DailyGuessResponse } from '@/types/game';

const server = new FakeServer();
const base = { roomCode: 'ROOM1', round: 1 };

describe('shared codes (create-code with playerIds)', () => {
  it('deals ONE code to every listed player', async () => {
    const { status } = await call(createCode, { ...base, playerId: 'a', playerIds: ['a', 'b', 'c'], codeLength: 6 });
    expect(status).toBe(200);
    const a = server.secret('ROOM1', 1, 'a');
    expect(a).toHaveLength(6);
    expect(server.secret('ROOM1', 1, 'b')).toEqual(a);
    expect(server.secret('ROOM1', 1, 'c')).toEqual(a);
  });

  it('a correct guess from any holder solves it', async () => {
    await call(createCode, { ...base, playerId: 'a', playerIds: ['a', 'b'] });
    const code = server.secret('ROOM1', 1, 'a');
    const { json } = await call<{ result: { solved: boolean } }>(validateGuess, {
      ...base,
      playerId: 'b',
      guess: code,
      lockedPositions: [],
      attemptNumber: 1,
    });
    expect(json.result.solved).toBe(true);
  });

  it.each([
    ['not a list', 'x'],
    ['empty', []],
    ['missing playerId', ['b', 'c']],
    ['bad ids', ['a', 3]],
  ])('rejects playerIds that are %s', async (_label, playerIds) => {
    const { status } = await call(createCode, { ...base, playerId: 'a', playerIds });
    expect(status).toBe(400);
  });
});

describe('POST /api/hint (smarter hints + X-Ray)', () => {
  beforeEach(() => server.setSecret('ROOM1', 1, 'p', [3, 8, 1, 6]));

  it('skips clues the player already has', async () => {
    const all = allHints([3, 8, 1, 6]);
    const previous = all.slice(0, -1);
    const { json } = await call<{ hint: string }>(hint, { ...base, playerId: 'p', previous });
    expect(json.hint).toBe(all[all.length - 1]);
  });

  it('X-Ray reveals a digit the player does not know', async () => {
    const { status, json } = await call<{ hint: string; position: number }>(hint, {
      ...base,
      playerId: 'p',
      kind: 'xray',
      known: [0, 1, 3],
    });
    expect(status).toBe(200);
    expect(json).toMatchObject({ ok: true, position: 2, hint: 'X-Ray: slot 3 is 1.' });
  });

  it('ignores junk in previous/known', async () => {
    const { status } = await call(hint, { ...base, playerId: 'p', kind: 'xray', known: ['x', 1.5] });
    expect(status).toBe(200);
    const r2 = await call(hint, { ...base, playerId: 'p', previous: [1, null] });
    expect(r2.status).toBe(200);
  });
});

describe('POST /api/daily', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: new Date('2026-12-10T08:00:00Z') });
  });
  afterEach(() => vi.useRealTimers());

  const secret = () => {
    const store = (globalThis as Record<string, unknown>).__fakeRedis as Map<string, unknown>;
    return JSON.parse(store.get(`cb:daily:${todayUtc()}:code`) as string) as number[];
  };
  const guess = (playerId: string, g: number[]) => call<DailyGuessResponse>(daily, { action: 'guess', playerId, guess: g });
  const wrong = (s: number[]) => s.map((d) => (d + 1) % 10);

  it('info returns today and the code length', async () => {
    const { json } = await call(daily, { action: 'info' });
    expect(json).toEqual({ ok: true, date: '2026-12-10', codeLength: 5 });
  });

  it('everyone gets the same code today; the server counts tries and time', async () => {
    const first = await guess('player-1', [0, 1, 2, 3, 4]);
    expect(first.status).toBe(200);
    const code = secret();
    expect(code).toHaveLength(5);
    expect(new Set(code).size).toBe(5); // easy mode: unique digits

    await guess('player-2', [5, 6, 7, 8, 9]);
    expect(secret()).toEqual(code); // not regenerated

    vi.advanceTimersByTime(42_000);
    const win = await guess('player-1', code);
    expect(win.json.result.solved).toBe(true);
    expect(win.json.tries).toBe(2);
    expect(win.json.seconds).toBe(42);
    expect(win.json.result.feedback.every((f) => f === 'correct')).toBe(true);
  });

  it('gives full per-slot feedback', async () => {
    await guess('player-1', [0, 1, 2, 3, 4]);
    const code = secret();
    const g = [code[0], code[2], ...wrong(code).slice(2)];
    const r = await guess('player-1', g);
    expect(r.json.result.feedback[0]).toBe('correct');
  });

  it('refuses guesses after the vault is cracked, and bad input', async () => {
    await guess('player-1', [0, 1, 2, 3, 4]);
    await guess('player-1', secret());
    expect((await guess('player-1', secret())).status).toBe(409);
    expect((await guess('player-1', [1, 2, 3])).status).toBe(400);
    expect((await guess('bad id!', [1, 2, 3, 4, 5])).status).toBe(400);
    expect((await call(daily, { action: 'nope' })).status).toBe(400);
    expect((await call(daily, { action: 'info' }, 'GET')).status).toBe(405);
  });

  it('only cracked runs can be submitted; the board ranks by tries, then time', async () => {
    expect((await call(daily, { action: 'submit', playerId: 'slowpoke', name: 'Slow' })).status).toBe(400);
    await guess('slowpoke', [0, 1, 2, 3, 4]);
    const code = secret();
    await guess('quick', code); // 1 try
    vi.advanceTimersByTime(5000);
    await guess('slowpoke', wrong(code));
    await guess('slowpoke', code); // 3 tries
    await guess('fast2', wrong(code));
    await guess('fast2', code); // 2 tries

    for (const [id, name] of [['slowpoke', 'Slow'], ['quick', '  Quick   Draw  '], ['fast2', '']]) {
      expect((await call(daily, { action: 'submit', playerId: id, name })).status).toBe(200);
    }
    const { json } = await call<DailyBoardResponse>(daily, { action: 'board', playerId: 'fast2' });
    expect(json.top.map((e) => [e.rank, e.name, e.tries])).toEqual([
      [1, 'Quick Draw', 1],
      [2, 'Anonymous', 2],
      [3, 'Slow', 3],
    ]);
    expect(json.total).toBe(3);
    expect(json.me).toMatchObject({ rank: 2, tries: 2 });
  });

  it('scores fewer tries ahead of any time', () => {
    expect(dailyScore(2, 999)).toBeLessThan(dailyScore(3, 1));
    expect(dailyScore(2, 10)).toBeLessThan(dailyScore(2, 11));
  });
});
