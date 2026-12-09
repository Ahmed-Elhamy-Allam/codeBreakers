/**
 * DEV-ONLY offline mode: play without Ably, Vercel or Redis.
 *
 * Enable with `npm run dev:offline` (or add `?offline` to the URL).
 * Tabs on the same origin talk over BroadcastChannel and share secret codes
 * through localStorage, so you can open several tabs and play a full game
 * locally. Never bundled into production (guarded by import.meta.env.DEV).
 */
import { DAILY_CODE_LENGTH, type DailyEntry, type GameEvent, type Player, type ResizeCodeResponse } from '@/types/game';
import type { GameTransport, GameEventHandler, PresenceHandler, ResyncHandler } from '@/services/transport';
import { ApiRequestError, type GameApi } from '@/services/api';
import { buildHint, buildReveal, changedPositions, generateCode, scoreGuess } from '../../api/_lib/codegen';

type Wire =
  | { kind: 'event'; event: GameEvent }
  | { kind: 'presence'; action: 'enter' | 'leave'; playerId: string };

export class LocalTransport implements GameTransport {
  private ch: BroadcastChannel | null = null;
  private events: GameEventHandler[] = [];
  private presence: PresenceHandler[] = [];
  private clientId = '';
  private onUnload = () => this.post({ kind: 'presence', action: 'leave', playerId: this.clientId });

  async connect(clientId: string, roomCode: string): Promise<void> {
    await this.disconnect();
    this.clientId = clientId;
    this.ch = new BroadcastChannel(`mpu:room:${roomCode}`);
    this.ch.onmessage = (m: MessageEvent<Wire>) => this.receive(m.data);
    window.addEventListener('beforeunload', this.onUnload);
  }

  private receive(w: Wire): void {
    if (w.kind === 'event') this.events.forEach((h) => h(w.event));
    else this.presence.forEach((h) => h(w.action, w.playerId));
  }

  private post(w: Wire): void {
    this.ch?.postMessage(w);
  }

  async publish(event: GameEvent): Promise<void> {
    const w: Wire = { kind: 'event', event: JSON.parse(JSON.stringify(event)) };
    this.post(w);
    setTimeout(() => this.receive(w), 0); // Ably echoes to the sender too
  }

  onEvent(h: GameEventHandler): () => void {
    this.events.push(h);
    return () => (this.events = this.events.filter((x) => x !== h));
  }

  onPresence(h: PresenceHandler): () => void {
    this.presence.push(h);
    return () => (this.presence = this.presence.filter((x) => x !== h));
  }

  onResync(_h: ResyncHandler): () => void {
    return () => undefined;
  }

  async enterPresence(player: Player): Promise<void> {
    this.post({ kind: 'presence', action: 'enter', playerId: player.id });
  }

  async serverTime(): Promise<number> {
    return Date.now();
  }

  async disconnect(): Promise<void> {
    if (!this.ch) return;
    this.onUnload();
    window.removeEventListener('beforeunload', this.onUnload);
    this.ch.close();
    this.ch = null;
    this.events = [];
    this.presence = [];
  }
}

interface Stored {
  digits: number[];
  hardMode: boolean;
  lockCorrect: boolean;
}
const key = (room: string, round: number, id: string) => `mpu:code:${room}:${round}:${id}`;
const load = (k: string): Stored | null => {
  const raw = localStorage.getItem(k);
  return raw ? (JSON.parse(raw) as Stored) : null;
};
const fail = (msg: string, status = 400, extra = {}) => new ApiRequestError(msg, status, { ok: false, error: msg, ...extra });
const today = () => new Date().toISOString().slice(0, 10);
const wait = () => new Promise((r) => setTimeout(r, 60 + Math.random() * 80));

/** Same rules as the serverless functions, run in the browser. */
export const localApi: GameApi = {
  async createCode(a) {
    await wait();
    const stored = JSON.stringify({ digits: generateCode(a.codeLength, a.hardMode), hardMode: a.hardMode, lockCorrect: a.lockCorrect });
    for (const id of a.playerIds ?? [a.playerId]) localStorage.setItem(key(a.roomCode, a.round, id), stored);
    return { ok: true, codeLength: a.codeLength };
  },
  async validateGuess(a) {
    await wait();
    const s = load(key(a.roomCode, a.round, a.playerId));
    if (!s) throw fail('No active code for this player/round');
    if (a.guess.length !== s.digits.length) {
      throw fail(`Your code is now ${s.digits.length} digits long.`, 409, { codeLength: s.digits.length });
    }
    const r = scoreGuess(s.digits, a.guess, a.lockedPositions, s.lockCorrect);
    r.attemptNumber = a.attemptNumber;
    return r;
  },
  async hint(a) {
    await wait();
    const s = load(key(a.roomCode, a.round, a.playerId));
    if (!s) throw fail('No active code for this player/round');
    return buildHint(s.digits, Math.random, a.previous ?? []);
  },
  async xray(a) {
    await wait();
    const s = load(key(a.roomCode, a.round, a.playerId));
    if (!s) throw fail('No active code for this player/round');
    return buildReveal(s.digits, a.known);
  },
  daily: {
    async info() {
      return { ok: true, date: today(), codeLength: DAILY_CODE_LENGTH };
    },
    async guess(playerId, guess) {
      await wait();
      const date = today();
      const codeKey = `mpu:daily:${date}:code`;
      let code = JSON.parse(localStorage.getItem(codeKey) ?? 'null') as number[] | null;
      if (!code) {
        code = generateCode(DAILY_CODE_LENGTH, false);
        localStorage.setItem(codeKey, JSON.stringify(code));
      }
      const pk = `mpu:daily:${date}:p:${playerId}`;
      const p = JSON.parse(localStorage.getItem(pk) ?? 'null') ?? { tries: 0, startedAt: Date.now(), solvedAt: null };
      if (p.solvedAt) throw fail('You already cracked today’s vault!', 409);
      const result = scoreGuess(code, guess, [], true);
      p.tries += 1;
      result.attemptNumber = p.tries;
      if (result.solved) p.solvedAt = Date.now();
      localStorage.setItem(pk, JSON.stringify(p));
      const seconds = p.solvedAt ? Math.round((p.solvedAt - p.startedAt) / 1000) : null;
      return { ok: true, result, tries: p.tries, seconds };
    },
    async submit(playerId, name) {
      const date = today();
      const p = JSON.parse(localStorage.getItem(`mpu:daily:${date}:p:${playerId}`) ?? 'null');
      if (!p?.solvedAt) throw fail('Crack the vault first!');
      const entry: DailyEntry = { rank: 1, playerId, name, tries: p.tries, seconds: Math.round((p.solvedAt - p.startedAt) / 1000) };
      localStorage.setItem(`mpu:daily:${date}:entry`, JSON.stringify(entry));
      return { ok: true, entry };
    },
    async board() {
      const entry = JSON.parse(localStorage.getItem(`mpu:daily:${today()}:entry`) ?? 'null') as DailyEntry | null;
      return { ok: true, date: today(), top: entry ? [entry] : [], total: entry ? 1 : 0, me: entry };
    },
  },
  async resizeCode(a): Promise<ResizeCodeResponse> {
    await wait();
    const k = key(a.roomCode, a.round, a.playerId);
    const s = load(k);
    if (!s) throw fail('No active code for this player/round');
    const digits = s.digits.length === a.newLength ? s.digits : generateCode(a.newLength, s.hardMode, s.digits);
    localStorage.setItem(k, JSON.stringify({ ...s, digits }));
    return { ok: true, codeLength: digits.length, changedPositions: changedPositions(s.digits, digits) };
  },
};

/** Opt-in only: `npm run dev:offline` or `?offline` in the URL. */
export function offlineRequested(): boolean {
  return import.meta.env.VITE_OFFLINE === '1' || new URLSearchParams(location.search).has('offline');
}
