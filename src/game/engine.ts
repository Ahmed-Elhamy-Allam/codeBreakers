/**
 * Pure game rules. No network, no timers, no Vue: every function takes the
 * state it needs plus the current shared-clock time and returns a result or
 * mutates only the object it was given. The Pinia store wires these to Ably;
 * the tests drive them directly.
 *
 * Sync model (why players no longer get stuck or see clocks jump):
 *  - Pools are banked once per round by the host; every mid-round change is a
 *    PoolDelta in a ledger keyed by a unique id. Applying the same delta
 *    twice is a no-op and order doesn't matter, so concurrent hints, guesses
 *    and boosters from different players can never overwrite each other.
 *  - Each board is owned by its player, who bumps `rev` on every change.
 *    Merging two copies keeps the higher revision, so a stale host snapshot
 *    can't roll back a player's own guesses.
 *  - Time is measured on a shared clock (server time + per-client offset),
 *    so all clients agree on when a team runs out.
 */
import {
  ATTACKS,
  BLITZ,
  BOOST_STEP,
  BOOSTER_PICK_SECONDS,
  BOOSTER_WAIT_LIMIT_SECONDS,
  BOOSTERS,
  BOSS_EXTRA_DIGITS,
  EFFECT_MS,
  HAND_SIZE,
  MAX_CODE_LENGTH,
  MIN_CODE_LENGTH,
  STEAL_STEP,
  STREAK_BONUS,
  STREAK_CAP,
  SUDDEN_DEATH,
  TEAM_META,
  TEAM_ORDER,
  type BoosterType,
  type Effect,
  type GameState,
  type GuessResult,
  type RoundKind,
  type LeaderboardPlayerRow,
  type LeaderboardRow,
  type Player,
  type PlayerBoard,
  type PoolDelta,
  type RoomConfig,
  type Team,
  type TeamId,
} from '@/types/game';

export function uid(): string {
  return Math.random().toString(36).slice(2, 10) + Math.random().toString(36).slice(2, 6);
}

export function emptyBoard(playerId: string, codeLength: number): PlayerBoard {
  return {
    playerId,
    status: 'cracking',
    codeLength,
    history: [],
    lockedPositions: [],
    attemptsUsed: 0,
    roundScore: 0,
    hintsUsed: [],
    solvedAt: null,
    boosterPending: false,
    bestCorrect: 0,
    streak: 0,
    maxStreak: 0,
    attacks: 0,
    clutch: false,
    assistedBy: null,
    reveals: [],
    rev: 0,
  };
}

/** Players who take part (TV screens only watch). */
export function isCompetitor(p: Player | undefined): p is Player {
  return !!p && !p.spectator;
}

export function clampCodeLength(n: number): number {
  return Math.max(MIN_CODE_LENGTH, Math.min(MAX_CODE_LENGTH, n));
}

export function activeTeamIds(config: Pick<RoomConfig, 'teamCount'>): TeamId[] {
  return TEAM_ORDER.slice(0, config.teamCount);
}

export function makeTeams(count: number): Record<string, Team> {
  const teams: Record<string, Team> = {};
  for (const id of TEAM_ORDER.slice(0, count)) {
    teams[id] = { id, name: TEAM_META[id].name, memberIds: [] };
  }
  return teams;
}

/** Recompute every team's member list from the players' teamId. */
export function rebuildMembers(teams: Record<string, Team>, players: Record<string, Player>): void {
  for (const t of Object.values(teams)) t.memberIds = [];
  for (const p of Object.values(players)) {
    if (!teams[p.teamId]) p.teamId = 'alpha';
    if (p.spectator) continue;
    teams[p.teamId]?.memberIds.push(p.id);
  }
}

/** Team with the fewest members (first in order on ties), for auto-seating. */
export function smallestTeam(teams: Record<string, Team>, players: Record<string, Player>): TeamId {
  const ids = TEAM_ORDER.filter((id) => teams[id]);
  let best = ids[0] ?? 'alpha';
  let bestCount = Infinity;
  for (const id of ids) {
    const n = Object.values(players).filter((p) => p.teamId === id && !p.spectator).length;
    if (n < bestCount) {
      best = id;
      bestCount = n;
    }
  }
  return best;
}

export function initialPool(config: RoomConfig): number {
  if (config.variant === 'blitz') return BLITZ[config.mode];
  return config.mode === 'time' ? config.totalTimeSeconds : config.totalTries;
}

// ------------------------------------------------------------------
// Modes
// ------------------------------------------------------------------

/** What a round plays like. Sudden death takes over the last round. */
export function roundKind(config: Pick<RoomConfig, 'variant' | 'suddenDeath' | 'rounds'>, round: number): RoundKind {
  if (config.variant === 'bossVault') return 'boss';
  if (config.suddenDeath && round === config.rounds) return 'suddenDeath';
  if (config.variant === 'relay') return 'relay';
  return 'classic';
}

/** Who shares a code: nobody, teammates, or the whole room. */
export function codeSharing(kind: RoundKind): 'solo' | 'team' | 'room' {
  if (kind === 'relay') return 'team';
  if (kind === 'boss' || kind === 'suddenDeath') return 'room';
  return 'solo';
}

export function roundCodeLength(config: Pick<RoomConfig, 'codeLength'>, kind: RoundKind): number {
  return kind === 'boss' ? clampCodeLength(config.codeLength + BOSS_EXTRA_DIGITS) : config.codeLength;
}

/** Groups of player ids that get one code between them. */
export function codeGroups(players: Player[], kind: RoundKind): string[][] {
  const sharing = codeSharing(kind);
  if (sharing === 'solo') return players.map((p) => [p.id]);
  if (sharing === 'room') return players.length ? [players.map((p) => p.id)] : [];
  const byTeam = new Map<string, string[]>();
  for (const p of players) byTeam.set(p.teamId, [...(byTeam.get(p.teamId) ?? []), p.id]);
  return [...byTeam.values()];
}

/** Pools at the start of a round, given what was banked from the last one. */
export function roundPools(
  config: RoomConfig,
  kind: RoundKind,
  banked: Record<string, number>,
): Record<string, number> {
  const out: Record<string, number> = {};
  for (const id of activeTeamIds(config)) {
    const b = banked[id] ?? initialPool(config);
    if (config.variant === 'blitz') out[id] = BLITZ[config.mode];
    else if (kind === 'suddenDeath') out[id] = Math.max(b, SUDDEN_DEATH[config.mode]);
    else out[id] = b;
  }
  return out;
}

/** Seconds a solver gets to pick a power-up. */
export function pickSeconds(config: Pick<RoomConfig, 'variant'>): number {
  return config.variant === 'blitz' ? BLITZ.pickSeconds : BOOSTER_PICK_SECONDS;
}

/** Whether solving this kind of round deals a power-up hand. */
export function dealsPowerUps(kind: RoundKind): boolean {
  return kind === 'classic' || kind === 'relay';
}

/**
 * Relay: whose turn it is on a team. Turns rotate through teammates who are
 * connected and still cracking, ordered by id, advancing with every guess
 * the team makes. Everyone computes the same answer from the same boards.
 */
export function relayTurn(
  state: Pick<GameState, 'players' | 'boards'>,
  teamId: TeamId,
): string | null {
  const team = Object.values(state.players).filter((p) => p.teamId === teamId && !p.spectator);
  const queue = team
    .filter((p) => p.connected && state.boards[p.id]?.status === 'cracking')
    .map((p) => p.id)
    .sort();
  if (queue.length === 0) return null;
  const guesses = team.reduce((a, p) => a + (state.boards[p.id]?.attemptsUsed ?? 0), 0);
  return queue[guesses % queue.length];
}

/** Players whose guesses this player can see (shared code), self included. */
export function feedMembers(
  state: Pick<GameState, 'players' | 'boards'>,
  playerId: string,
  kind: RoundKind,
): string[] {
  const me = state.players[playerId];
  if (!me) return [playerId];
  if (kind === 'relay') {
    return Object.values(state.players)
      .filter((p) => p.teamId === me.teamId && state.boards[p.id])
      .map((p) => p.id);
  }
  if (kind === 'boss') return Object.keys(state.boards);
  return [playerId];
}

/** Every guess on a shared code, oldest first, tagged with who made it. */
export function sharedFeed(
  state: Pick<GameState, 'players' | 'boards'>,
  playerId: string,
  kind: RoundKind,
): (GuessResult & { by: string })[] {
  const out: (GuessResult & { by: string })[] = [];
  for (const id of feedMembers(state, playerId, kind)) {
    for (const r of state.boards[id]?.history ?? []) out.push({ ...r, by: r.by ?? id });
  }
  return out.sort((a, b) => (a.at ?? 0) - (b.at ?? 0));
}

/** Locked slots across everyone sharing this player's code. */
export function sharedLocks(
  state: Pick<GameState, 'players' | 'boards'>,
  playerId: string,
  kind: RoundKind,
): number[] {
  const set = new Set<number>();
  const len = state.boards[playerId]?.codeLength ?? Infinity;
  for (const id of feedMembers(state, playerId, kind)) {
    for (const p of state.boards[id]?.lockedPositions ?? []) if (p < len) set.add(p);
  }
  return [...set].sort((a, b) => a - b);
}

// ------------------------------------------------------------------
// Pools
// ------------------------------------------------------------------

type PoolState = Pick<GameState, 'teamPools' | 'ledger' | 'roundStartedAt' | 'phase' | 'config'>;

export function ledgerSum(ledger: Record<string, PoolDelta>, teamId: TeamId): number {
  let sum = 0;
  for (const d of Object.values(ledger)) if (d.teamId === teamId) sum += d.delta;
  return sum;
}

/** Whole seconds elapsed in the current round on the shared clock. */
export function elapsedSeconds(roundStartedAt: number | null, now: number): number {
  if (roundStartedAt == null) return 0;
  return Math.max(0, Math.floor((now - roundStartedAt) / 1000));
}

/** Live remaining pool for a team: seconds (time mode) or tries. Never < 0. */
export function teamRemaining(state: PoolState, teamId: TeamId, now: number): number {
  const base = (state.teamPools[teamId] ?? 0) + ledgerSum(state.ledger, teamId);
  if (state.config.mode === 'tries') return Math.max(0, base);
  if (state.phase !== 'playing') return Math.max(0, base);
  return Math.max(0, base - elapsedSeconds(state.roundStartedAt, now));
}

/** Add a delta to the ledger. Returns false if it was already applied. */
export function applyDelta(ledger: Record<string, PoolDelta>, d: PoolDelta): boolean {
  if (ledger[d.id]) return false;
  ledger[d.id] = { ...d };
  return true;
}

export function makeDelta(
  teamId: TeamId,
  delta: number,
  reason: PoolDelta['reason'],
  actorId: string,
): PoolDelta {
  return { id: uid(), teamId, delta, reason, actorId };
}

/**
 * Freeze every team's live remaining into its banked pool and clear the
 * ledger. Called by the host when a round ends, so time spent this round is
 * actually deducted before the next one (and the transition screen doesn't
 * drain anyone's clock).
 */
export function bankPools(state: PoolState, now: number): Record<string, number> {
  const banked: Record<string, number> = {};
  for (const id of Object.keys(state.teamPools)) {
    banked[id] = teamRemaining(state, id as TeamId, now);
  }
  return banked;
}

// ------------------------------------------------------------------
// Boosters
// ------------------------------------------------------------------

/** Pool deltas a booster produces (Team Boost / Sabotage only). */
export function boosterDeltas(
  booster: BoosterType,
  config: RoomConfig,
  actor: Player,
): PoolDelta[] {
  const step = BOOST_STEP[config.mode];
  if (booster === 'teamBoost') return [makeDelta(actor.teamId, step, 'teamBoost', actor.id)];
  if (booster === 'sabotage') {
    return activeTeamIds(config)
      .filter((t) => t !== actor.teamId)
      .map((t) => makeDelta(t, -step, 'sabotage', actor.id));
  }
  return [];
}

// ------------------------------------------------------------------
// Effects (Freeze, Fog, Scramble, Shield, Double Down)
// ------------------------------------------------------------------

type EffectMap = Record<string, Effect>;

/** Shared-clock ms a timed effect on a team lasts until (0 if none active). */
export function effectUntil(
  effects: EffectMap,
  teamId: TeamId | undefined,
  kind: 'freeze' | 'fog' | 'scramble',
  now: number,
): number {
  if (!teamId) return 0;
  let until = 0;
  for (const e of Object.values(effects)) {
    if (e.kind === kind && e.teamId === teamId && (e.until ?? 0) > now) until = Math.max(until, e.until!);
  }
  return until;
}

/** The team's oldest Shield / Double Down that hasn't been used up. */
export function unusedEffect(
  effects: EffectMap,
  teamId: TeamId | undefined,
  kind: 'shield' | 'doubleDown',
): Effect | undefined {
  if (!teamId) return undefined;
  const used = new Set(Object.values(effects).filter((e) => e.kind === 'consume').map((e) => e.ref));
  return Object.values(effects)
    .filter((e) => e.kind === kind && e.teamId === teamId && !used.has(e.id))
    .sort((a, b) => (a.id < b.id ? -1 : 1))[0];
}

export function addEffects(effects: EffectMap, list: Effect[] | undefined): void {
  for (const e of list ?? []) if (!effects[e.id]) effects[e.id] = { ...e };
}

function makeEffect(kind: Effect['kind'], teamId: TeamId, actorId: string, extra: Partial<Effect> = {}): Effect {
  return { id: uid(), kind, teamId, actorId, ...extra };
}

/** The enemy team in the lead (score, then most pool left). */
export function leadingEnemy(state: GameState, actorTeam: TeamId, now: number): TeamId | null {
  const enemies = activeTeamIds(state.config).filter((t) => t !== actorTeam);
  if (enemies.length === 0) return null;
  return enemies.sort(
    (a, b) =>
      teamScore(state, b) - teamScore(state, a) ||
      teamRemaining(state, b, now) - teamRemaining(state, a, now) ||
      TEAM_ORDER.indexOf(a) - TEAM_ORDER.indexOf(b),
  )[0];
}

export interface BoosterPlay {
  deltas: PoolDelta[];
  effects: Effect[];
  /** Enemy teams whose Shield soaked the attack. */
  blocked: TeamId[];
}

/**
 * Everything a power-up does, decided once by the player who plays it and
 * broadcast as data (deltas + effects), so every client applies exactly the
 * same result and nobody re-rolls it differently.
 */
export function playBooster(state: GameState, actor: Player, type: BoosterType, now: number): BoosterPlay {
  const play: BoosterPlay = { deltas: [], effects: [], blocked: [] };
  const mode = state.config.mode;
  const enemies = activeTeamIds(state.config).filter((t) => t !== actor.teamId);
  const pending: EffectMap = { ...state.effects };

  /** Shield check: uses up the shield (and reports it) if there is one. */
  const shielded = (team: TeamId): boolean => {
    const shield = unusedEffect(pending, team, 'shield');
    if (!shield) return false;
    const c = makeEffect('consume', team, actor.id, { ref: shield.id });
    pending[c.id] = c;
    play.effects.push(c);
    play.blocked.push(team);
    return true;
  };

  switch (type) {
    case 'teamBoost':
      play.deltas.push(makeDelta(actor.teamId, BOOST_STEP[mode], 'teamBoost', actor.id));
      break;
    case 'shield':
      play.effects.push(makeEffect('shield', actor.teamId, actor.id));
      break;
    case 'doubleDown':
      play.effects.push(makeEffect('doubleDown', actor.teamId, actor.id));
      break;
    case 'sabotage':
      for (const t of enemies) {
        if (!shielded(t)) play.deltas.push(makeDelta(t, -BOOST_STEP[mode], 'sabotage', actor.id));
      }
      break;
    case 'freeze':
    case 'fog':
    case 'scramble':
      for (const t of enemies) {
        if (!shielded(t)) play.effects.push(makeEffect(type, t, actor.id, { until: now + EFFECT_MS[type] }));
      }
      break;
    case 'difficultyUp':
      // Codes are resized by their owners; here we only spend shields.
      for (const t of enemies) shielded(t);
      break;
    case 'steal': {
      const leader = leadingEnemy(state, actor.teamId, now);
      if (!leader || shielded(leader)) break;
      const amount = Math.min(STEAL_STEP[mode], teamRemaining(state, leader, now));
      if (amount > 0) {
        play.deltas.push(makeDelta(leader, -amount, 'steal', actor.id));
        play.deltas.push(makeDelta(actor.teamId, amount, 'steal', actor.id));
      }
      break;
    }
    case 'mercy':
    case 'xray':
      break; // handled by the target's own client
  }
  return play;
}

// ------------------------------------------------------------------
// Power-up draft
// ------------------------------------------------------------------

const WEIGHTS = { common: 6, rare: 3, epic: 1.5 } as const;
const BLITZ_WEIGHTS = { common: 4, rare: 4, epic: 3 } as const;

/**
 * Deal a hand of distinct power-ups, weighted by rarity. Cards that can't do
 * anything right now are left out (Mercy / X-Ray with no teammate cracking;
 * resizing cards when codes are shared, since one shared code can't be
 * resized for just one of its holders).
 */
export function drawHand(
  rand: () => number,
  ctx: { hasCrackingTeammate: boolean; allowResize: boolean; blitz?: boolean },
  size = HAND_SIZE,
): BoosterType[] {
  const weights = ctx.blitz ? BLITZ_WEIGHTS : WEIGHTS;
  const pool = Object.values(BOOSTERS).filter(
    (b) => (ctx.hasCrackingTeammate || !b.needsTeammate) && (ctx.allowResize || !b.resizes),
  );
  const hand: BoosterType[] = [];
  while (hand.length < size && pool.length > 0) {
    const total = pool.reduce((a, b) => a + weights[b.rarity], 0);
    let r = rand() * total;
    let i = 0;
    for (; i < pool.length - 1; i++) {
      r -= weights[pool[i].rarity];
      if (r < 0) break;
    }
    hand.push(pool[i].type);
    pool.splice(i, 1);
  }
  return hand;
}

export function isAttack(type: BoosterType): boolean {
  return ATTACKS.includes(type);
}

/**
 * Players whose code a booster resizes, and by how much. Only players still
 * cracking are affected: resizing a finished code is pointless and used to
 * trigger needless server calls.
 */
export function resizeTargets(
  state: Pick<GameState, 'players' | 'boards'>,
  actorId: string,
  booster: BoosterType,
  targetPlayerId?: string,
  blocked: TeamId[] = [],
): { playerId: string; delta: number }[] {
  const actor = state.players[actorId];
  if (!actor) return [];
  const cracking = (id: string) => state.boards[id]?.status === 'cracking';
  if (booster === 'difficultyUp') {
    return Object.values(state.players)
      .filter((p) => p.teamId !== actor.teamId && !blocked.includes(p.teamId) && cracking(p.id))
      .map((p) => ({ playerId: p.id, delta: +1 }));
  }
  if (booster === 'mercy') {
    const target = targetPlayerId ?? actorId;
    const tp = state.players[target];
    // Mercy only works on yourself or a teammate.
    if (!tp || tp.teamId !== actor.teamId || !cracking(target)) return [];
    return [{ playerId: target, delta: -1 }];
  }
  return [];
}

/** Apply a confirmed resize to a board (from the server's answer). */
export function applyResize(board: PlayerBoard, codeLength: number, changedPositions: number[]): void {
  board.codeLength = codeLength;
  board.lockedPositions = board.lockedPositions.filter(
    (p) => p < codeLength && !changedPositions.includes(p),
  );
}

// ------------------------------------------------------------------
// Scoring
// ------------------------------------------------------------------

export function computeRoundScore(opts: {
  finishRank: number;
  remaining: number;
  mode: RoomConfig['mode'];
  hintsUsed: number;
  /** Improving guesses in a row at the moment of the crack. */
  streak?: number;
  /** The team's Double Down was waiting. */
  double?: boolean;
  /** First to crack the sudden-death code. */
  suddenDeathWinner?: boolean;
}): number {
  const base = 1000;
  const rankBonus = Math.max(0, 500 - (opts.finishRank - 1) * 150);
  const efficiency = opts.mode === 'time' ? opts.remaining * 2 : opts.remaining * 50;
  const hintPenalty = opts.hintsUsed * 100;
  const streak = opts.streak ?? 0;
  const streakBonus = streak >= 2 ? Math.min(streak, STREAK_CAP) * STREAK_BONUS : 0;
  let score = Math.max(0, base + rankBonus + efficiency + streakBonus - hintPenalty);
  if (opts.suddenDeathWinner) score += SUDDEN_DEATH.bonus;
  if (opts.double) score *= 2;
  return score;
}

/** Thresholds for a "clutch" crack: nearly out of time / tries. */
export const CLUTCH = { time: 15, tries: 2 } as const;

/**
 * Hint price: gets cheaper the longer you've been stuck (8% off per guess
 * this round, down to 40% of the list price).
 */
export function hintCostFor(config: Pick<RoomConfig, 'hintCost'>, attemptsUsed: number): number {
  const factor = Math.max(0.4, 1 - 0.08 * attemptsUsed);
  return Math.max(1, Math.round(config.hintCost * factor));
}

/** "Right spot" weighs more than "wrong spot" when judging progress. */
export function guessProgress(r: Pick<GuessResult, 'correctCount' | 'presentCount'>): number {
  return r.correctCount * 10 + r.presentCount;
}

/**
 * Record a guess on a board: history, attempts, locks, best progress and
 * streak. Used for your own guesses and for everyone else's as they arrive,
 * so all clients see the same live progress.
 */
export function recordGuess(board: PlayerBoard, result: GuessResult): void {
  const prev = board.history[board.history.length - 1];
  board.history.push(result);
  board.attemptsUsed = Math.max(board.attemptsUsed + 1, result.attemptNumber);
  board.lockedPositions = result.lockedPositions;
  board.bestCorrect = Math.max(board.bestCorrect ?? 0, result.correctCount);
  if (prev && guessProgress(result) > guessProgress(prev)) board.streak = (board.streak ?? 0) + 1;
  else if (prev) board.streak = 0;
  board.maxStreak = Math.max(board.maxStreak ?? 0, board.streak ?? 0);
}

export function onFire(board: Pick<PlayerBoard, 'streak'> | undefined): boolean {
  return (board?.streak ?? 0) >= 2;
}

/** Live score of a player: banked rounds + this round unless already banked. */
export function playerScore(state: Pick<GameState, 'players' | 'boards' | 'roundFolded'>, playerId: string): number {
  const p = state.players[playerId];
  if (!p) return 0;
  const live = state.roundFolded ? 0 : (state.boards[playerId]?.roundScore ?? 0);
  return p.totalScore + live;
}

export function teamScore(state: Pick<GameState, 'players' | 'boards' | 'roundFolded'>, teamId: TeamId): number {
  return Object.values(state.players)
    .filter((p) => p.teamId === teamId)
    .reduce((a, p) => a + playerScore(state, p.id), 0);
}

/**
 * Bank the finished round into each player's cumulative totals. Idempotent:
 * guarded by `roundFolded`, so a double call can't double-count.
 */
export function foldRound(state: Pick<GameState, 'players' | 'boards' | 'roundStartedAt' | 'roundFolded'>): void {
  if (state.roundFolded) return;
  for (const board of Object.values(state.boards)) {
    const p = state.players[board.playerId];
    if (!p) continue;
    p.totalScore += board.roundScore;
    p.stats = { ...emptyStatsLike(), ...p.stats };
    p.stats.totalTries += board.attemptsUsed;
    p.stats.hintsUsed += board.hintsUsed.length;
    p.stats.attacks += board.attacks ?? 0;
    p.stats.bestStreak = Math.max(p.stats.bestStreak, board.maxStreak ?? 0);
    if (board.status === 'solved' && board.solvedAt != null && state.roundStartedAt != null) {
      p.stats.roundsSolved += 1;
      p.stats.totalSolveTime += Math.max(0, Math.round((board.solvedAt - state.roundStartedAt) / 1000));
      if (board.clutch) p.stats.clutches += 1;
      if (!board.assistedBy && board.attemptsUsed > 0) {
        p.stats.fastestSolve =
          p.stats.fastestSolve > 0 ? Math.min(p.stats.fastestSolve, board.attemptsUsed) : board.attemptsUsed;
      }
    }
  }
  state.roundFolded = true;
}

function emptyStatsLike(): Player['stats'] {
  return {
    totalTries: 0,
    totalSolveTime: 0,
    roundsSolved: 0,
    hintsUsed: 0,
    attacks: 0,
    clutches: 0,
    bestStreak: 0,
    fastestSolve: 0,
  };
}

export interface Award {
  id: 'sniper' | 'saboteur' | 'clutch' | 'bigBrain' | 'onFire' | 'turtle';
  icon: string;
  title: string;
  description: string;
  playerId: string;
  name: string;
  value: string;
}

/**
 * Fun end-of-game awards. Each goes to the single best player for it (ties
 * go to the lowest id, so every client hands out the same ones); an award
 * nobody qualifies for is skipped.
 */
export function computeAwards(players: Player[]): Award[] {
  const ps = players.filter((p) => !p.spectator).sort((a, b) => (a.id < b.id ? -1 : 1));
  const s = (p: Player) => ({ ...emptyStatsLike(), ...p.stats });
  const best = (score: (p: Player) => number | null): Player | undefined => {
    let top: Player | undefined;
    let topScore = -Infinity;
    for (const p of ps) {
      const v = score(p);
      if (v == null) continue;
      if (v > topScore) {
        top = p;
        topScore = v;
      }
    }
    return top;
  };
  const out: Award[] = [];
  const add = (a: Omit<Award, 'playerId' | 'name'>, p: Player | undefined) => {
    if (p) out.push({ ...a, playerId: p.id, name: p.name });
  };

  const sniper = best((p) => (s(p).fastestSolve > 0 ? -s(p).fastestSolve : null));
  add({ id: 'sniper', icon: '🎯', title: 'Sniper', description: 'Fewest guesses on a crack', value: sniper ? `${s(sniper).fastestSolve} guesses` : '' }, sniper);
  const sab = best((p) => (s(p).attacks > 0 ? s(p).attacks : null));
  add({ id: 'saboteur', icon: '😈', title: 'Saboteur', description: 'Most attacks played', value: sab ? `${s(sab).attacks} attacks` : '' }, sab);
  const clutch = best((p) => (s(p).clutches > 0 ? s(p).clutches : null));
  add({ id: 'clutch', icon: '⏱️', title: 'Clutch', description: 'Cracked it with the pool nearly dry', value: clutch ? `${s(clutch).clutches}×` : '' }, clutch);
  const brain = best((p) => (s(p).roundsSolved > 0 && s(p).hintsUsed === 0 ? s(p).roundsSolved : null));
  add({ id: 'bigBrain', icon: '🧠', title: 'Big Brain', description: 'Most cracks without a single hint', value: brain ? `${s(brain).roundsSolved} cracks` : '' }, brain);
  const fire = best((p) => (s(p).bestStreak >= 2 ? s(p).bestStreak : null));
  add({ id: 'onFire', icon: '🔥', title: 'On Fire', description: 'Longest streak of improving guesses', value: fire ? `${s(fire).bestStreak} in a row` : '' }, fire);
  const turtle = best((p) => (s(p).totalTries > 0 ? s(p).totalTries : null));
  if (ps.length > 1) {
    add({ id: 'turtle', icon: '🐢', title: 'Turtle', description: 'Most guesses overall (slow and steady!)', value: turtle ? `${s(turtle).totalTries} guesses` : '' }, turtle);
  }
  return out;
}

export function buildLeaderboard(state: Pick<GameState, 'players' | 'teams' | 'boards' | 'roundFolded'>): LeaderboardRow[] {
  const rows: LeaderboardRow[] = Object.values(state.teams).map((team) => {
    const members = Object.values(state.players).filter((p) => p.teamId === team.id && !p.spectator);
    const playerRows: LeaderboardPlayerRow[] = members
      .map((m) => ({
        playerId: m.id,
        name: m.name,
        isHost: m.isHost,
        score: playerScore(state, m.id),
        totalTries: m.stats.totalTries,
        totalSolveTime: m.stats.totalSolveTime,
        roundsSolved: m.stats.roundsSolved,
        hintsUsed: m.stats.hintsUsed,
      }))
      .sort((a, b) => b.score - a.score);
    return {
      teamId: team.id,
      teamName: team.name,
      score: playerRows.reduce((a, p) => a + p.score, 0),
      totalTimeConsumed: playerRows.reduce((a, p) => a + p.totalSolveTime, 0),
      totalTries: playerRows.reduce((a, p) => a + p.totalTries, 0),
      rank: 0,
      players: playerRows,
    };
  });
  // Higher score first; fewer tries breaks ties.
  rows.sort((a, b) => b.score - a.score || a.totalTries - b.totalTries);
  rows.forEach((r, i) => {
    const prev = rows[i - 1];
    r.rank = prev && prev.score === r.score && prev.totalTries === r.totalTries ? prev.rank : i + 1;
  });
  return rows;
}

// ------------------------------------------------------------------
// Round flow
// ------------------------------------------------------------------

/** Boards of still-cracking players whose team pool is empty. */
export function boardsToFail(state: GameState, now: number): string[] {
  if (state.phase !== 'playing') return [];
  const out: string[] = [];
  for (const b of Object.values(state.boards)) {
    if (b.status !== 'cracking') continue;
    const p = state.players[b.playerId];
    if (p && teamRemaining(state, p.teamId, now) <= 0) out.push(b.playerId);
  }
  return out;
}

/**
 * Whether the host can end the round. A board blocks only while its player
 * is connected AND still cracking, or has a booster pick pending (for at
 * most BOOSTER_WAIT_LIMIT_SECONDS). Disconnected players never block, so one
 * closed tab can't freeze the room.
 */
export function isRoundComplete(state: GameState, now: number): boolean {
  if (state.phase !== 'playing') return false;
  const boards = Object.values(state.boards);
  if (boards.length === 0) return false;
  return boards.every((b) => {
    const p = state.players[b.playerId];
    if (!p || !p.connected) return true;
    if (b.status === 'cracking') return false;
    if (b.boosterPending && b.solvedAt != null) {
      return now - b.solvedAt >= BOOSTER_WAIT_LIMIT_SECONDS * 1000;
    }
    return true;
  });
}

/** Deterministic host election: lowest id among connected players. */
export function electHost(players: Record<string, Player>): string | null {
  const connected = Object.values(players).filter((p) => p.connected);
  // Prefer a real player over a TV screen.
  const pool = connected.some((p) => !p.spectator) ? connected.filter((p) => !p.spectator) : connected;
  const ids = pool.map((p) => p.id).sort();
  return ids[0] ?? null;
}

// ------------------------------------------------------------------
// Merging remote state
// ------------------------------------------------------------------

const terminal = (b: PlayerBoard) => b.status !== 'cracking';

/**
 * Pick the more up-to-date copy of a board. Higher `rev` wins; on a tie a
 * terminal status wins (a timer failure computed elsewhere). History is kept
 * from whichever copy has it, since snapshots strip history to stay small.
 */
export function mergeBoard(local: PlayerBoard | undefined, remote: PlayerBoard): PlayerBoard {
  if (!local) return { ...remote, history: [...remote.history] };
  let winner: PlayerBoard;
  if (remote.rev > local.rev) winner = remote;
  else if (remote.rev < local.rev) winner = local;
  else winner = terminal(remote) && !terminal(local) ? remote : local;
  const history = winner.history.length >= local.history.length ? winner.history : local.history;
  return { ...winner, history: [...history] };
}

/**
 * Apply a host snapshot onto local state. A snapshot from a new round (or a
 * new game) replaces boards and ledger outright; one from the same round is
 * merged so in-flight local changes survive.
 */
export function mergeSnapshot(local: GameState, remote: GameState): GameState {
  const sameRound =
    local.round === remote.round &&
    local.phase !== 'lobby' &&
    remote.phase !== 'lobby' &&
    local.roundStartedAt === remote.roundStartedAt;

  const boards: Record<string, PlayerBoard> = {};
  if (sameRound) {
    for (const [id, rb] of Object.entries(remote.boards)) boards[id] = mergeBoard(local.boards[id], rb);
    // Boards the host hasn't heard of yet (shouldn't happen) are kept.
    for (const [id, lb] of Object.entries(local.boards)) if (!boards[id]) boards[id] = lb;
  } else {
    for (const [id, rb] of Object.entries(remote.boards)) boards[id] = { ...rb, history: [...rb.history] };
  }

  const ledger = sameRound ? { ...local.ledger, ...remote.ledger } : { ...remote.ledger };
  const effects = sameRound
    ? { ...(local.effects ?? {}), ...(remote.effects ?? {}) }
    : { ...(remote.effects ?? {}) };
  const finishOrder = sameRound
    ? [...remote.finishOrder, ...local.finishOrder.filter((id) => !remote.finishOrder.includes(id))]
    : [...remote.finishOrder];

  return {
    ...remote,
    // Phase never moves backwards within a round (e.g. a late lobby sync).
    phase: sameRound && local.phase === 'finished' ? 'finished' : remote.phase,
    boards,
    ledger,
    effects,
    finishOrder,
  };
}

/**
 * A snapshot safe to broadcast: guess history is stripped (only the owner
 * shows it, and full histories for big rooms blew past Ably's message size
 * limit, silently dropping the sync).
 */
export function compactSnapshot(state: GameState): GameState {
  const boards: Record<string, PlayerBoard> = {};
  for (const [id, b] of Object.entries(state.boards)) boards[id] = { ...b, history: [] };
  return JSON.parse(JSON.stringify({ ...state, boards })) as GameState;
}

/** Locked digit values from a board's history, limited to its locked slots. */
export function lockedValues(board: PlayerBoard | undefined): Record<number, number> {
  const map: Record<number, number> = {};
  if (!board) return map;
  const locked = new Set(board.lockedPositions);
  for (let i = board.history.length - 1; i >= 0; i--) {
    // Guesses from before a resize still map positions 1:1 for the kept
    // prefix, and changed positions were already unlocked.
    const g = board.history[i];
    g.feedback.forEach((f, pos) => {
      if (f === 'correct' && locked.has(pos) && map[pos] === undefined && pos < board.codeLength) {
        map[pos] = g.guess[pos];
      }
    });
  }
  return map;
}

/** Locked digit values across a shared code's feed (Relay / Boss Vault). */
export function sharedLockedValues(
  state: Pick<GameState, 'players' | 'boards'>,
  playerId: string,
  kind: RoundKind,
): Record<number, number> {
  const board = state.boards[playerId];
  if (!board) return {};
  const history = sharedFeed(state, playerId, kind);
  return lockedValues({ ...board, history, lockedPositions: sharedLocks(state, playerId, kind) });
}
