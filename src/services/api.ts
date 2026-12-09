/**
 * Typed client for the Vercel serverless endpoints.
 * All secret handling happens behind these calls.
 */
import type {
  ApiError,
  CreateCodeResponse,
  DailyBoardResponse,
  DailyEntry,
  DailyGuessResponse,
  DailyInfo,
  GuessResult,
  HintResponse,
  ResizeCodeResponse,
  ValidateGuessResponse,
} from '@/types/game';

/** An API failure that keeps the HTTP status and any extra error fields. */
export class ApiRequestError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly data: Partial<ApiError> = {},
  ) {
    super(message);
    this.name = 'ApiRequestError';
  }
}

const TIMEOUT_MS = 10_000;

async function post<T>(path: string, body: unknown, retries = 1): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), TIMEOUT_MS) : null;
    try {
      const res = await fetch(path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: ctrl?.signal,
      });
      let json: T | ApiError;
      try {
        json = (await res.json()) as T | ApiError;
      } catch {
        json = { ok: false, error: `Request to ${path} failed (${res.status})` };
      }
      if (!res.ok || (json as ApiError).ok === false) {
        const err = json as ApiError;
        throw new ApiRequestError(err.error ?? `Request to ${path} failed`, res.status, err);
      }
      return json as T;
    } catch (err) {
      // Retry network blips / timeouts / 5xx once; never retry a 4xx answer.
      const status = err instanceof ApiRequestError ? err.status : 0;
      if (attempt < retries && (status === 0 || status >= 500)) continue;
      if (err instanceof ApiRequestError) throw err;
      throw new ApiRequestError('Network problem — check your connection.', 0);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
}

export interface GameApi {
  createCode(args: {
    roomCode: string;
    playerId: string;
    /** Deal one shared code to all of these players. */
    playerIds?: string[];
    codeLength: number;
    hardMode: boolean;
    round: number;
    lockCorrect: boolean;
  }): Promise<CreateCodeResponse>;
  validateGuess(args: {
    roomCode: string;
    playerId: string;
    round: number;
    guess: number[];
    lockedPositions: number[];
    attemptNumber: number;
  }): Promise<GuessResult>;
  hint(args: { roomCode: string; playerId: string; round: number; previous?: string[] }): Promise<string>;
  /** X-Ray power-up: reveal one digit the player doesn't know yet. */
  xray(args: {
    roomCode: string;
    playerId: string;
    round: number;
    known: number[];
  }): Promise<{ hint: string; position: number }>;
  daily: DailyApi;
  resizeCode(args: {
    roomCode: string;
    playerId: string;
    round: number;
    newLength: number;
  }): Promise<ResizeCodeResponse>;
}

export interface DailyApi {
  info(): Promise<DailyInfo>;
  guess(playerId: string, guess: number[]): Promise<DailyGuessResponse>;
  submit(playerId: string, name: string): Promise<{ ok: true; entry: DailyEntry | null }>;
  board(playerId?: string): Promise<DailyBoardResponse>;
}

export const dailyApi: DailyApi = {
  info: () => post<DailyInfo>('/api/daily', { action: 'info' }),
  guess: (playerId, guess) => post<DailyGuessResponse>('/api/daily', { action: 'guess', playerId, guess }),
  submit: (playerId, name) => post('/api/daily', { action: 'submit', playerId, name }),
  board: (playerId) => post<DailyBoardResponse>('/api/daily', { action: 'board', playerId }),
};

export const api: GameApi = {
  createCode(args) {
    return post<CreateCodeResponse>('/api/create-code', args, 2);
  },

  async validateGuess(args) {
    // A retried guess is safe: scoring is a pure function of the stored code.
    const { result } = await post<ValidateGuessResponse>('/api/validate-guess', args);
    return result;
  },

  async hint(args) {
    const { hint } = await post<HintResponse>('/api/hint', args);
    return hint;
  },

  resizeCode(args) {
    return post<ResizeCodeResponse>('/api/resize-code', args, 2);
  },

  async xray(args) {
    const res = await post<HintResponse>('/api/hint', { ...args, kind: 'xray' });
    return { hint: res.hint, position: res.position ?? 0 };
  },

  daily: dailyApi,
};
