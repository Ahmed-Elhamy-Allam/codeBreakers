/**
 * A GameApi that runs the real serverless handlers against the in-memory
 * Redis from tests/setup.ts, with knobs to inject latency and failures.
 */
import createCode from '../../api/create-code';
import validateGuess from '../../api/validate-guess';
import hint from '../../api/hint';
import resizeCode from '../../api/resize-code';
import daily from '../../api/daily';
import { ApiRequestError, type GameApi } from '@/services/api';
import type {
  CreateCodeResponse,
  DailyBoardResponse,
  DailyEntry,
  DailyGuessResponse,
  DailyInfo,
  GuessResult,
  ResizeCodeResponse,
} from '@/types/game';
import { call } from './http';

type Method = 'createCode' | 'validateGuess' | 'hint' | 'resizeCode' | 'xray' | 'daily';

export class FakeServer {
  calls: { method: Method; args: unknown }[] = [];
  private delays: Partial<Record<Method, number>> = {};
  private failures: Partial<Record<Method, number>> = {};

  /** Delay every call to `method` by `ms` (uses setTimeout, so fake timers apply). */
  delay(method: Method, ms: number): void {
    this.delays[method] = ms;
  }

  /** Make the next `n` calls to `method` fail with a 500. */
  failNext(method: Method, n = 1): void {
    this.failures[method] = n;
  }

  secret(roomCode: string, round: number, playerId: string): number[] {
    const store = (globalThis as Record<string, unknown>).__fakeRedis as Map<string, unknown>;
    const raw = store.get(`cb:code:${roomCode}:${round}:${playerId}`);
    if (!raw) throw new Error(`no code for ${playerId} in round ${round}`);
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    return (parsed as { digits: number[] }).digits;
  }

  setSecret(roomCode: string, round: number, playerId: string, digits: number[], hardMode = false, lockCorrect = true): void {
    const store = (globalThis as Record<string, unknown>).__fakeRedis as Map<string, unknown>;
    store.set(`cb:code:${roomCode}:${round}:${playerId}`, JSON.stringify({ digits, hardMode, lockCorrect }));
  }

  private async run<T>(method: Method, handler: Parameters<typeof call>[0], args: unknown): Promise<T> {
    this.calls.push({ method, args });
    const d = this.delays[method];
    if (d) await new Promise((r) => setTimeout(r, d));
    if (this.failures[method]) {
      this.failures[method]! -= 1;
      throw new ApiRequestError('Server exploded', 500, { ok: false, error: 'Server exploded' });
    }
    const { status, json } = await call<Record<string, unknown>>(handler, JSON.parse(JSON.stringify(args)));
    if (status >= 400 || json.ok === false) {
      throw new ApiRequestError(String(json.error), status, json as never);
    }
    return json as T;
  }

  api: GameApi = {
    createCode: (args) => this.run<CreateCodeResponse>('createCode', createCode, args),
    validateGuess: async (args) =>
      (await this.run<{ result: GuessResult }>('validateGuess', validateGuess, args)).result,
    hint: async (args) => (await this.run<{ hint: string }>('hint', hint, args)).hint,
    resizeCode: (args) => this.run<ResizeCodeResponse>('resizeCode', resizeCode, args),
    xray: async (args) => {
      const r = await this.run<{ hint: string; position: number }>('xray', hint, { ...args, kind: 'xray' });
      return { hint: r.hint, position: r.position };
    },
    daily: {
      info: () => this.run<DailyInfo>('daily', daily, { action: 'info' }),
      guess: (playerId, guess) => this.run<DailyGuessResponse>('daily', daily, { action: 'guess', playerId, guess }),
      submit: (playerId, name) =>
        this.run<{ ok: true; entry: DailyEntry | null }>('daily', daily, { action: 'submit', playerId, name }),
      board: (playerId) => this.run<DailyBoardResponse>('daily', daily, { action: 'board', playerId }),
    },
  };
}
