/**
 * POST /api/daily — the Daily Vault: one solo code per UTC day for everyone.
 *
 * Actions:
 *  - info:   today's date and code length.
 *  - guess:  score a guess. The server counts tries and times the run
 *            itself, so the leaderboard can't be fed made-up numbers.
 *  - submit: put a cracked run on today's leaderboard under a name.
 *  - board:  today's top 10, the total, and the asking player's entry.
 */
import type { VercelRequest, VercelResponse } from '@vercel/node';
import { badRequest, methodNotAllowed, readBody, sendJson, serverError } from './_lib/http.js';
import { generateCode, isValidGuess, scoreGuess } from './_lib/codegen.js';
import {
  addDailyEntry,
  dailyBoard,
  dailyCount,
  dailyRank,
  dailyScore,
  getDailyProgress,
  getOrCreateDailyCode,
  setDailyProgress,
  type DailyProgress,
} from './_lib/kv.js';
import { DAILY_CODE_LENGTH, type DailyEntry } from '../src/types/game.js';

export function todayUtc(now = Date.now()): string {
  return new Date(now).toISOString().slice(0, 10);
}

const validId = (id: unknown): id is string => typeof id === 'string' && /^[A-Za-z0-9_-]{4,64}$/.test(id);

function cleanName(name: unknown): string {
  const s = typeof name === 'string' ? name.replace(/\s+/g, ' ').trim().slice(0, 20) : '';
  return s || 'Anonymous';
}

const secondsOf = (p: DailyProgress) =>
  p.solvedAt == null ? null : Math.max(0, Math.round((p.solvedAt - p.startedAt) / 1000));

async function entryFor(date: string, playerId: string, rank: number): Promise<DailyEntry | null> {
  const p = await getDailyProgress(date, playerId);
  if (!p || p.solvedAt == null) return null;
  return { rank, playerId, name: p.name ?? 'Anonymous', tries: p.tries, seconds: secondsOf(p) ?? 0 };
}

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  if (req.method !== 'POST') return methodNotAllowed(res);
  const body = readBody<Record<string, unknown>>(req);
  const date = todayUtc();

  try {
    switch (body.action) {
      case 'info':
        return sendJson(res, 200, { ok: true, date, codeLength: DAILY_CODE_LENGTH });

      case 'guess': {
        const { playerId, guess } = body;
        if (!validId(playerId)) return badRequest(res, 'playerId is required');
        if (!isValidGuess(guess) || guess.length !== DAILY_CODE_LENGTH) {
          return badRequest(res, `Guess must be ${DAILY_CODE_LENGTH} digits 0-9`);
        }
        const secret = await getOrCreateDailyCode(date, () => generateCode(DAILY_CODE_LENGTH, false));
        const now = Date.now();
        const progress: DailyProgress = (await getDailyProgress(date, playerId)) ?? {
          tries: 0,
          startedAt: now,
          solvedAt: null,
        };
        if (progress.solvedAt != null) return sendJson(res, 409, { ok: false, error: 'You already cracked today’s vault!' });
        const result = scoreGuess(secret, guess, [], true);
        progress.tries += 1;
        result.attemptNumber = progress.tries;
        if (result.solved) progress.solvedAt = now;
        await setDailyProgress(date, playerId, progress);
        return sendJson(res, 200, { ok: true, result, tries: progress.tries, seconds: secondsOf(progress) });
      }

      case 'submit': {
        const { playerId } = body;
        if (!validId(playerId)) return badRequest(res, 'playerId is required');
        const progress = await getDailyProgress(date, playerId);
        if (!progress || progress.solvedAt == null) return badRequest(res, 'Crack the vault first!');
        progress.name = cleanName(body.name);
        await setDailyProgress(date, playerId, progress);
        await addDailyEntry(date, playerId, dailyScore(progress.tries, secondsOf(progress) ?? 0));
        const rank = (await dailyRank(date, playerId)) ?? 0;
        return sendJson(res, 200, { ok: true, entry: await entryFor(date, playerId, rank) });
      }

      case 'board': {
        const rows = await dailyBoard(date, 10);
        const top: DailyEntry[] = [];
        for (const [i, r] of rows.entries()) {
          const e = await entryFor(date, r.playerId, i + 1);
          if (e) top.push(e);
        }
        let me: DailyEntry | null = null;
        if (validId(body.playerId)) {
          const rank = await dailyRank(date, body.playerId);
          if (rank != null) me = await entryFor(date, body.playerId, rank);
        }
        return sendJson(res, 200, { ok: true, date, top, total: await dailyCount(date), me });
      }

      default:
        return badRequest(res, 'Unknown action');
    }
  } catch (err) {
    serverError(res, `Daily vault failed: ${(err as Error).message}`);
  }
}
