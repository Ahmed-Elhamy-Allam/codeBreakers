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
  BOOST_STEP,
  BOOSTER_WAIT_LIMIT_SECONDS,
  MAX_CODE_LENGTH,
  MIN_CODE_LENGTH,
  TEAM_META,
  TEAM_ORDER,
  type BoosterType,
  type GameState,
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
    rev: 0,
  };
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
    teams[p.teamId]?.memberIds.push(p.id);
  }
}

/** Team with the fewest members (first in order on ties), for auto-seating. */
export function smallestTeam(teams: Record<string, Team>, players: Record<string, Player>): TeamId {
  const ids = TEAM_ORDER.filter((id) => teams[id]);
  let best = ids[0] ?? 'alpha';
  let bestCount = Infinity;
  for (const id of ids) {
    const n = Object.values(players).filter((p) => p.teamId === id).length;
    if (n < bestCount) {
      best = id;
      bestCount = n;
    }
  }
  return best;
}

export function initialPool(config: RoomConfig): number {
  return config.mode === 'time' ? config.totalTimeSeconds : config.totalTries;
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
): { playerId: string; delta: number }[] {
  const actor = state.players[actorId];
  if (!actor) return [];
  const cracking = (id: string) => state.boards[id]?.status === 'cracking';
  if (booster === 'difficultyUp') {
    return Object.values(state.players)
      .filter((p) => p.teamId !== actor.teamId && cracking(p.id))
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
}): number {
  const base = 1000;
  const rankBonus = Math.max(0, 500 - (opts.finishRank - 1) * 150);
  const efficiency = opts.mode === 'time' ? opts.remaining * 2 : opts.remaining * 50;
  const hintPenalty = opts.hintsUsed * 100;
  return Math.max(0, base + rankBonus + efficiency - hintPenalty);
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
    p.stats.totalTries += board.attemptsUsed;
    p.stats.hintsUsed += board.hintsUsed.length;
    if (board.status === 'solved' && board.solvedAt != null && state.roundStartedAt != null) {
      p.stats.roundsSolved += 1;
      p.stats.totalSolveTime += Math.max(0, Math.round((board.solvedAt - state.roundStartedAt) / 1000));
    }
  }
  state.roundFolded = true;
}

export function buildLeaderboard(state: Pick<GameState, 'players' | 'teams' | 'boards' | 'roundFolded'>): LeaderboardRow[] {
  const rows: LeaderboardRow[] = Object.values(state.teams).map((team) => {
    const members = Object.values(state.players).filter((p) => p.teamId === team.id);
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
  const ids = Object.values(players)
    .filter((p) => p.connected)
    .map((p) => p.id)
    .sort();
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
  const finishOrder = sameRound
    ? [...remote.finishOrder, ...local.finishOrder.filter((id) => !remote.finishOrder.includes(id))]
    : [...remote.finishOrder];

  return {
    ...remote,
    // Phase never moves backwards within a round (e.g. a late lobby sync).
    phase: sameRound && local.phase === 'finished' ? 'finished' : remote.phase,
    boards,
    ledger,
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
