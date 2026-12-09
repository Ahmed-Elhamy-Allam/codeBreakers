import { describe, expect, it } from 'vitest';
import * as E from '@/game/engine';
import { DEFAULT_ROOM_CONFIG, emptyStats, type GameState, type Player, type TeamId } from '@/types/game';

function player(id: string, teamId: TeamId, extra: Partial<Player> = {}): Player {
  return { id, name: id.toUpperCase(), teamId, isHost: false, connected: true, totalScore: 0, stats: emptyStats(), ...extra };
}

function state(over: Partial<GameState> = {}): GameState {
  const players = { a: player('a', 'alpha', { isHost: true }), b: player('b', 'bravo') };
  const teams = E.makeTeams(2);
  E.rebuildMembers(teams, players);
  return {
    roomCode: 'R',
    phase: 'playing',
    config: { ...DEFAULT_ROOM_CONFIG },
    round: 1,
    players,
    teams,
    boards: { a: E.emptyBoard('a', 4), b: E.emptyBoard('b', 4) },
    teamPools: { alpha: 600, bravo: 600 },
    ledger: {},
    roundStartedAt: 0,
    finishOrder: [],
    roundFolded: false,
    ...over,
  };
}

describe('pools & ledger', () => {
  it('time mode drains with elapsed shared-clock time', () => {
    const s = state();
    expect(E.teamRemaining(s, 'alpha', 0)).toBe(600);
    expect(E.teamRemaining(s, 'alpha', 61_500)).toBe(539);
  });

  it('never goes negative', () => {
    expect(E.teamRemaining(state(), 'alpha', 10_000_000)).toBe(0);
  });

  it('does not drain before the countdown ends', () => {
    expect(E.teamRemaining(state({ roundStartedAt: 5000 }), 'alpha', 1000)).toBe(600);
  });

  it('does not drain outside the playing phase', () => {
    expect(E.teamRemaining(state({ phase: 'roundTransition' }), 'alpha', 100_000)).toBe(600);
  });

  it('applies deltas per team, idempotently', () => {
    const s = state();
    const d = E.makeDelta('alpha', -60, 'hint', 'a');
    expect(E.applyDelta(s.ledger, d)).toBe(true);
    expect(E.applyDelta(s.ledger, d)).toBe(false); // replay
    expect(E.teamRemaining(s, 'alpha', 0)).toBe(540);
    expect(E.teamRemaining(s, 'bravo', 0)).toBe(600);
  });

  it('concurrent changes from different players all count (no lost updates)', () => {
    const s = state({ config: { ...DEFAULT_ROOM_CONFIG, mode: 'tries' }, teamPools: { alpha: 10, bravo: 10 } });
    // Two teammates guess at the same moment from the same starting value.
    const d1 = E.makeDelta('alpha', -1, 'guess', 'a');
    const d2 = E.makeDelta('alpha', -1, 'guess', 'c');
    // Applied in different orders on two clients:
    const l1 = {}, l2 = {};
    E.applyDelta(l1, d1); E.applyDelta(l1, d2);
    E.applyDelta(l2, d2); E.applyDelta(l2, d1);
    expect(E.teamRemaining({ ...s, ledger: l1 }, 'alpha', 0)).toBe(8);
    expect(E.teamRemaining({ ...s, ledger: l2 }, 'alpha', 0)).toBe(8);
  });

  it('a change to one team never rewinds another team\'s clock', () => {
    const s = state();
    const before = E.teamRemaining(s, 'bravo', 120_000);
    E.applyDelta(s.ledger, E.makeDelta('alpha', -60, 'hint', 'a'));
    expect(E.teamRemaining(s, 'bravo', 120_000)).toBe(before);
  });

  it('bankPools freezes the live remaining (time used this round is deducted)', () => {
    const s = state();
    E.applyDelta(s.ledger, E.makeDelta('bravo', 60, 'teamBoost', 'b'));
    expect(E.bankPools(s, 100_000)).toEqual({ alpha: 500, bravo: 560 });
  });

  it('initialPool follows the mode', () => {
    expect(E.initialPool({ ...DEFAULT_ROOM_CONFIG, mode: 'time' })).toBe(600);
    expect(E.initialPool({ ...DEFAULT_ROOM_CONFIG, mode: 'tries' })).toBe(30);
  });
});

describe('boosters', () => {
  const cfg = { ...DEFAULT_ROOM_CONFIG, teamCount: 3 as const };
  const actor = player('a', 'alpha');

  it('Team Boost adds the step to the actor\'s team', () => {
    const ds = E.boosterDeltas('teamBoost', cfg, actor);
    expect(ds.map((d) => [d.teamId, d.delta])).toEqual([['alpha', 60]]);
  });

  it('Sabotage hits every other active team', () => {
    const ds = E.boosterDeltas('sabotage', { ...cfg, mode: 'tries' }, actor);
    expect(ds.map((d) => [d.teamId, d.delta])).toEqual([['bravo', -2], ['charlie', -2]]);
  });

  it('resize boosters produce no pool deltas', () => {
    expect(E.boosterDeltas('difficultyUp', cfg, actor)).toEqual([]);
    expect(E.boosterDeltas('mercy', cfg, actor)).toEqual([]);
  });

  it('Difficulty Up targets only enemies still cracking', () => {
    const s = state();
    s.players.c = player('c', 'bravo');
    s.boards.c = { ...E.emptyBoard('c', 4), status: 'solved' };
    s.players.d = player('d', 'alpha');
    s.boards.d = E.emptyBoard('d', 4);
    expect(E.resizeTargets(s, 'a', 'difficultyUp')).toEqual([{ playerId: 'b', delta: 1 }]);
  });

  it('Mercy only works on a cracking teammate', () => {
    const s = state();
    s.players.d = player('d', 'alpha');
    s.boards.d = E.emptyBoard('d', 4);
    expect(E.resizeTargets(s, 'a', 'mercy', 'd')).toEqual([{ playerId: 'd', delta: -1 }]);
    expect(E.resizeTargets(s, 'a', 'mercy', 'b')).toEqual([]); // enemy
    s.boards.d.status = 'failed';
    expect(E.resizeTargets(s, 'a', 'mercy', 'd')).toEqual([]);
    expect(E.resizeTargets(s, 'ghost', 'mercy', 'd')).toEqual([]);
  });

  it('applyResize unlocks positions past the end and changed positions', () => {
    const b = { ...E.emptyBoard('a', 5), lockedPositions: [0, 2, 4] };
    E.applyResize(b, 4, [2]);
    expect(b.codeLength).toBe(4);
    expect(b.lockedPositions).toEqual([0]);
  });

  it('clampCodeLength keeps codes between 3 and 8', () => {
    expect(E.clampCodeLength(2)).toBe(3);
    expect(E.clampCodeLength(9)).toBe(8);
    expect(E.clampCodeLength(5)).toBe(5);
  });
});

describe('scoring & leaderboard', () => {
  it('rewards rank and efficiency, penalises hints, never negative', () => {
    expect(E.computeRoundScore({ finishRank: 1, remaining: 100, mode: 'time', hintsUsed: 0 })).toBe(1700);
    expect(E.computeRoundScore({ finishRank: 2, remaining: 0, mode: 'time', hintsUsed: 1 })).toBe(1250);
    expect(E.computeRoundScore({ finishRank: 9, remaining: 3, mode: 'tries', hintsUsed: 0 })).toBe(1150);
    expect(E.computeRoundScore({ finishRank: 9, remaining: 0, mode: 'tries', hintsUsed: 50 })).toBe(0);
  });

  it('team score = banked totals + live round score (not double counted after fold)', () => {
    const s = state();
    s.players.a.totalScore = 1000;
    s.boards.a.roundScore = 500;
    expect(E.teamScore(s, 'alpha')).toBe(1500);
    E.foldRound(s);
    expect(s.players.a.totalScore).toBe(1500);
    expect(E.teamScore(s, 'alpha')).toBe(1500);
    E.foldRound(s); // idempotent
    expect(s.players.a.totalScore).toBe(1500);
  });

  it('foldRound records tries, hints and solve time', () => {
    const s = state({ roundStartedAt: 1000 });
    Object.assign(s.boards.a, { status: 'solved', solvedAt: 31_000, attemptsUsed: 5, hintsUsed: ['h'] });
    s.boards.b.attemptsUsed = 7;
    E.foldRound(s);
    expect(s.players.a.stats).toEqual({
      totalTries: 5,
      totalSolveTime: 30,
      roundsSolved: 1,
      hintsUsed: 1,
      attacks: 0,
      clutches: 0,
      bestStreak: 0,
      fastestSolve: 5,
    });
    expect(s.players.b.stats.roundsSolved).toBe(0);
    expect(s.players.b.stats.totalTries).toBe(7);
  });

  it('builds a ranked leaderboard with per-player rows', () => {
    const s = state();
    s.players.a.totalScore = 900;
    s.players.b.totalScore = 1200;
    s.roundFolded = true;
    const lb = E.buildLeaderboard(s);
    expect(lb.map((r) => [r.teamId, r.rank, r.score])).toEqual([['bravo', 1, 1200], ['alpha', 2, 900]]);
    expect(lb[0].players[0].name).toBe('B');
  });

  it('ties share a rank', () => {
    const s = state({ roundFolded: true });
    const lb = E.buildLeaderboard(s);
    expect(lb.map((r) => r.rank)).toEqual([1, 1]);
  });
});

describe('round flow', () => {
  it('fails cracking players whose team ran dry', () => {
    const s = state({ teamPools: { alpha: 10, bravo: 600 } });
    expect(E.boardsToFail(s, 11_000)).toEqual(['a']);
    s.boards.a.status = 'solved';
    expect(E.boardsToFail(s, 11_000)).toEqual([]);
  });

  it('tries mode: an empty pool fails the whole team', () => {
    const s = state({ config: { ...DEFAULT_ROOM_CONFIG, mode: 'tries' }, teamPools: { alpha: 2, bravo: 5 } });
    s.players.c = player('c', 'alpha');
    s.boards.c = E.emptyBoard('c', 4);
    E.applyDelta(s.ledger, E.makeDelta('alpha', -2, 'sabotage', 'b'));
    expect(E.boardsToFail(s, 0).sort()).toEqual(['a', 'c']);
  });

  it('round completes only when every connected board is done', () => {
    const s = state();
    expect(E.isRoundComplete(s, 0)).toBe(false);
    s.boards.a.status = 'solved';
    s.boards.b.status = 'failed';
    expect(E.isRoundComplete(s, 0)).toBe(true);
    expect(E.isRoundComplete({ ...s, phase: 'lobby' }, 0)).toBe(false);
    expect(E.isRoundComplete({ ...s, boards: {} }, 0)).toBe(false);
  });

  it('a disconnected player never blocks the round', () => {
    const s = state();
    s.boards.a.status = 'solved';
    s.players.b.connected = false;
    expect(E.isRoundComplete(s, 0)).toBe(true);
  });

  it('waits for a pending booster pick, but not forever', () => {
    const s = state();
    Object.assign(s.boards.a, { status: 'solved', solvedAt: 0, boosterPending: true });
    s.boards.b.status = 'failed';
    expect(E.isRoundComplete(s, 5_000)).toBe(false);
    expect(E.isRoundComplete(s, 31_000)).toBe(true);
  });

  it('elects the lowest connected id as host', () => {
    const s = state();
    expect(E.electHost(s.players)).toBe('a');
    s.players.a.connected = false;
    expect(E.electHost(s.players)).toBe('b');
    s.players.b.connected = false;
    expect(E.electHost(s.players)).toBe(null);
  });

  it('seats newcomers on the smallest team', () => {
    const s = state();
    s.players.c = player('c', 'alpha');
    expect(E.smallestTeam(s.teams, s.players)).toBe('bravo');
  });

  it('rebuildMembers re-seats players on removed teams', () => {
    const players = { x: player('x', 'delta') };
    const teams = E.makeTeams(2);
    E.rebuildMembers(teams, players);
    expect(players.x.teamId).toBe('alpha');
    expect(teams.alpha.memberIds).toEqual(['x']);
  });
});

describe('merging remote state', () => {
  it('a stale snapshot cannot roll back a newer local board', () => {
    const local = state();
    local.boards.a = { ...local.boards.a, rev: 3, attemptsUsed: 3, history: [{} as never, {} as never, {} as never] };
    const remote = E.compactSnapshot(state());
    remote.boards.a.rev = 1;
    const merged = E.mergeSnapshot(local, remote);
    expect(merged.boards.a.rev).toBe(3);
    expect(merged.boards.a.history).toHaveLength(3);
  });

  it('a newer remote board wins but keeps local history when stripped', () => {
    const local = state();
    local.boards.b = { ...local.boards.b, rev: 1, history: [{} as never] };
    const remote = E.compactSnapshot(state());
    remote.boards.b = { ...remote.boards.b, rev: 2, status: 'solved' };
    const merged = E.mergeSnapshot(local, remote);
    expect(merged.boards.b.status).toBe('solved');
    expect(merged.boards.b.history).toHaveLength(1);
  });

  it('on a revision tie a terminal status wins', () => {
    const l = E.emptyBoard('x', 4);
    const r = { ...E.emptyBoard('x', 4), status: 'failed' as const };
    expect(E.mergeBoard(l, r).status).toBe('failed');
    expect(E.mergeBoard(r, l).status).toBe('failed');
  });

  it('ledgers and finish orders are unioned within a round', () => {
    const local = state({ finishOrder: ['b'] });
    const d1 = E.makeDelta('alpha', -1, 'guess', 'a');
    E.applyDelta(local.ledger, d1);
    const remote = state({ finishOrder: ['a'] });
    const d2 = E.makeDelta('bravo', -1, 'guess', 'b');
    E.applyDelta(remote.ledger, d2);
    const merged = E.mergeSnapshot(local, remote);
    expect(Object.keys(merged.ledger).sort()).toEqual([d1.id, d2.id].sort());
    expect(merged.finishOrder).toEqual(['a', 'b']);
  });

  it('a new round replaces boards and ledger wholesale', () => {
    const local = state();
    local.boards.a.rev = 9;
    E.applyDelta(local.ledger, E.makeDelta('alpha', -5, 'hint', 'a'));
    const remote = state({ round: 2, roundStartedAt: 99 });
    const merged = E.mergeSnapshot(local, remote);
    expect(merged.boards.a.rev).toBe(0);
    expect(merged.ledger).toEqual({});
  });

  it('compactSnapshot strips history and is a deep copy', () => {
    const s = state();
    s.boards.a.history.push({ guess: [1], feedback: ['absent'], correctCount: 0, presentCount: 0, lockedPositions: [], solved: false, attemptNumber: 1 });
    const c = E.compactSnapshot(s);
    expect(c.boards.a.history).toEqual([]);
    c.players.a.name = 'changed';
    expect(s.players.a.name).toBe('A');
  });

  it('lockedValues reads locked digits from history', () => {
    const b = E.emptyBoard('a', 4);
    b.lockedPositions = [0, 3];
    b.history = [
      { guess: [5, 1, 2, 9], feedback: ['correct', 'absent', 'absent', 'correct'], correctCount: 2, presentCount: 0, lockedPositions: [0, 3], solved: false, attemptNumber: 1 },
    ];
    expect(E.lockedValues(b)).toEqual({ 0: 5, 3: 9 });
    b.lockedPositions = [0];
    expect(E.lockedValues(b)).toEqual({ 0: 5 });
    expect(E.lockedValues(undefined)).toEqual({});
  });
});
