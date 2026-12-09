/**
 * Rules behind the "spice it up" features: modes, power-up draft, effects,
 * streaks, awards, TV spectators.
 */
import { describe, expect, it } from 'vitest';
import * as E from '@/game/engine';
import {
  BOOSTERS,
  DEFAULT_ROOM_CONFIG,
  STREAK_BONUS,
  SUDDEN_DEATH,
  emptyStats,
  type GameState,
  type GuessResult,
  type Player,
  type RoomConfig,
  type TeamId,
} from '@/types/game';

function player(id: string, teamId: TeamId, extra: Partial<Player> = {}): Player {
  return { id, name: id.toUpperCase(), teamId, isHost: false, connected: true, totalScore: 0, stats: emptyStats(), ...extra };
}

/** a1, a2 on alpha; b1 on bravo; c1 on charlie (3 teams). */
function state(over: Partial<GameState> = {}, cfg: Partial<RoomConfig> = {}): GameState {
  const players = {
    a1: player('a1', 'alpha', { isHost: true }),
    a2: player('a2', 'alpha'),
    b1: player('b1', 'bravo'),
    c1: player('c1', 'charlie'),
  };
  const config = { ...DEFAULT_ROOM_CONFIG, teamCount: 3 as const, ...cfg };
  const teams = E.makeTeams(3);
  E.rebuildMembers(teams, players);
  const boards = Object.fromEntries(Object.keys(players).map((id) => [id, E.emptyBoard(id, 4)]));
  return {
    roomCode: 'R',
    phase: 'playing',
    config,
    round: 1,
    players,
    teams,
    boards,
    teamPools: { alpha: 600, bravo: 600, charlie: 600 },
    ledger: {},
    roundStartedAt: 0,
    finishOrder: [],
    roundFolded: false,
    effects: {},
    ...over,
  };
}

function result(correct: number, present: number, len = 4, extra: Partial<GuessResult> = {}): GuessResult {
  return {
    guess: Array.from({ length: len }, (_, i) => i),
    feedback: Array(len).fill('absent'),
    correctCount: correct,
    presentCount: present,
    lockedPositions: [],
    solved: correct === len,
    attemptNumber: 1,
    ...extra,
  };
}

describe('modes', () => {
  const cfg = (c: Partial<RoomConfig>) => ({ ...DEFAULT_ROOM_CONFIG, ...c });

  it('picks the round kind from the variant and the sudden-death finale', () => {
    expect(E.roundKind(cfg({}), 1)).toBe('classic');
    expect(E.roundKind(cfg({ variant: 'relay' }), 1)).toBe('relay');
    expect(E.roundKind(cfg({ variant: 'bossVault' }), 2)).toBe('boss');
    expect(E.roundKind(cfg({ variant: 'blitz' }), 1)).toBe('classic');
    expect(E.roundKind(cfg({ suddenDeath: true, rounds: 3 }), 2)).toBe('classic');
    expect(E.roundKind(cfg({ suddenDeath: true, rounds: 3 }), 3)).toBe('suddenDeath');
    expect(E.roundKind(cfg({ variant: 'relay', suddenDeath: true, rounds: 3 }), 3)).toBe('suddenDeath');
  });

  it('knows who shares a code', () => {
    expect(E.codeSharing('classic')).toBe('solo');
    expect(E.codeSharing('relay')).toBe('team');
    expect(E.codeSharing('boss')).toBe('room');
    expect(E.codeSharing('suddenDeath')).toBe('room');
  });

  it('groups players for dealing codes', () => {
    const ps = Object.values(state().players);
    expect(E.codeGroups(ps, 'classic')).toEqual([['a1'], ['a2'], ['b1'], ['c1']]);
    expect(E.codeGroups(ps, 'relay')).toEqual([['a1', 'a2'], ['b1'], ['c1']]);
    expect(E.codeGroups(ps, 'boss')).toEqual([['a1', 'a2', 'b1', 'c1']]);
    expect(E.codeGroups([], 'boss')).toEqual([]);
  });

  it('Boss Vault codes are 3 digits longer, capped at the max', () => {
    expect(E.roundCodeLength({ codeLength: 4 }, 'boss')).toBe(7);
    expect(E.roundCodeLength({ codeLength: 5 }, 'boss')).toBe(8);
    expect(E.roundCodeLength({ codeLength: 4 }, 'classic')).toBe(4);
  });

  it('Blitz resets every pool each round; sudden death tops pools up', () => {
    const blitz = cfg({ variant: 'blitz', teamCount: 2 });
    expect(E.roundPools(blitz, 'classic', { alpha: 5, bravo: 50 })).toEqual({ alpha: 60, bravo: 60 });
    expect(E.roundPools({ ...blitz, mode: 'tries' }, 'classic', { alpha: 1, bravo: 1 })).toEqual({ alpha: 8, bravo: 8 });
    const sd = cfg({ teamCount: 2 });
    expect(E.roundPools(sd, 'suddenDeath', { alpha: 10, bravo: 400 })).toEqual({ alpha: SUDDEN_DEATH.time, bravo: 400 });
    expect(E.roundPools(sd, 'classic', { alpha: 10, bravo: 400 })).toEqual({ alpha: 10, bravo: 400 });
    expect(E.initialPool(blitz)).toBe(60);
  });

  it('pick timer and power-up rounds', () => {
    expect(E.pickSeconds(cfg({ variant: 'blitz' }))).toBe(10);
    expect(E.pickSeconds(cfg({}))).toBe(20);
    expect(E.dealsPowerUps('classic')).toBe(true);
    expect(E.dealsPowerUps('relay')).toBe(true);
    expect(E.dealsPowerUps('boss')).toBe(false);
    expect(E.dealsPowerUps('suddenDeath')).toBe(false);
  });
});

describe('relay turns & shared feeds', () => {
  it('turns rotate through cracking, connected teammates with every team guess', () => {
    const s = state();
    expect(E.relayTurn(s, 'alpha')).toBe('a1');
    s.boards.a1.attemptsUsed = 1;
    expect(E.relayTurn(s, 'alpha')).toBe('a2');
    s.boards.a2.attemptsUsed = 1;
    expect(E.relayTurn(s, 'alpha')).toBe('a1');
    // A teammate who drops out is skipped.
    s.players.a2.connected = false;
    expect(E.relayTurn(s, 'alpha')).toBe('a1');
    s.boards.a1.status = 'solved';
    expect(E.relayTurn(s, 'alpha')).toBeNull();
  });

  it('a solo team always has the turn', () => {
    const s = state();
    s.boards.b1.attemptsUsed = 5;
    expect(E.relayTurn(s, 'bravo')).toBe('b1');
  });

  it('shared feed merges teammates (relay) or everyone (boss), oldest first', () => {
    const s = state();
    s.boards.a1.history = [result(1, 0, 4, { at: 30 })];
    s.boards.a2.history = [result(0, 2, 4, { at: 10 })];
    s.boards.b1.history = [result(2, 0, 4, { at: 20 })];
    expect(E.sharedFeed(s, 'a1', 'relay').map((r) => r.by)).toEqual(['a2', 'a1']);
    expect(E.sharedFeed(s, 'a1', 'boss').map((r) => r.by)).toEqual(['a2', 'b1', 'a1']);
    expect(E.sharedFeed(s, 'a1', 'classic').map((r) => r.by)).toEqual(['a1']);
  });

  it('shared locks are the union of everyone on the code', () => {
    const s = state();
    s.boards.a1.lockedPositions = [0];
    s.boards.a2.lockedPositions = [2, 9];
    expect(E.sharedLocks(s, 'a1', 'relay')).toEqual([0, 2]);
    expect(E.sharedLocks(s, 'a1', 'classic')).toEqual([0]);
  });
});

describe('power-up draft', () => {
  const seq = (...xs: number[]) => {
    let i = 0;
    return () => xs[i++ % xs.length];
  };

  it('deals 3 different cards', () => {
    for (let i = 0; i < 50; i++) {
      const hand = E.drawHand(Math.random, { hasCrackingTeammate: true, allowResize: true });
      expect(hand).toHaveLength(3);
      expect(new Set(hand).size).toBe(3);
    }
  });

  it('leaves out cards that need a cracking teammate when there is none', () => {
    for (let i = 0; i < 100; i++) {
      const hand = E.drawHand(Math.random, { hasCrackingTeammate: false, allowResize: true });
      expect(hand).not.toContain('mercy');
      expect(hand).not.toContain('xray');
    }
  });

  it('leaves out resizing cards when codes are shared', () => {
    for (let i = 0; i < 100; i++) {
      const hand = E.drawHand(Math.random, { hasCrackingTeammate: true, allowResize: false });
      expect(hand).not.toContain('difficultyUp');
      expect(hand).not.toContain('mercy');
    }
  });

  it('is deterministic for a given random source and weighted by rarity', () => {
    const a = E.drawHand(seq(0.1, 0.5, 0.9), { hasCrackingTeammate: true, allowResize: true });
    const b = E.drawHand(seq(0.1, 0.5, 0.9), { hasCrackingTeammate: true, allowResize: true });
    expect(a).toEqual(b);
    // Commons show up far more than epics over many draws.
    const counts: Record<string, number> = {};
    for (let i = 0; i < 2000; i++) {
      for (const t of E.drawHand(Math.random, { hasCrackingTeammate: true, allowResize: true }, 1)) {
        counts[BOOSTERS[t].rarity] = (counts[BOOSTERS[t].rarity] ?? 0) + 1;
      }
    }
    expect(counts.common).toBeGreaterThan(counts.epic * 3);
  });

  it('Blitz makes rare and epic cards more likely', () => {
    let epicNormal = 0;
    let epicBlitz = 0;
    for (let i = 0; i < 3000; i++) {
      if (BOOSTERS[E.drawHand(Math.random, { hasCrackingTeammate: true, allowResize: true }, 1)[0]].rarity === 'epic') epicNormal++;
      if (BOOSTERS[E.drawHand(Math.random, { hasCrackingTeammate: true, allowResize: true, blitz: true }, 1)[0]].rarity === 'epic') epicBlitz++;
    }
    expect(epicBlitz).toBeGreaterThan(epicNormal);
  });

  it('marks attacks', () => {
    expect(E.isAttack('sabotage')).toBe(true);
    expect(E.isAttack('freeze')).toBe(true);
    expect(E.isAttack('steal')).toBe(true);
    expect(E.isAttack('shield')).toBe(false);
    expect(E.isAttack('xray')).toBe(false);
  });
});

describe('playing power-ups', () => {
  const a1 = (s: GameState) => s.players.a1;

  it('Team Boost adds to your team', () => {
    const s = state();
    const play = E.playBooster(s, a1(s), 'teamBoost', 1000);
    expect(play.deltas.map((d) => [d.teamId, d.delta])).toEqual([['alpha', 60]]);
  });

  it('Sabotage hits every enemy team, unless a Shield is up', () => {
    const s = state();
    E.addEffects(s.effects, E.playBooster(s, s.players.b1, 'shield', 0).effects);
    const play = E.playBooster(s, a1(s), 'sabotage', 1000);
    expect(play.blocked).toEqual(['bravo']);
    expect(play.deltas.map((d) => [d.teamId, d.delta])).toEqual([['charlie', -60]]);
    // The shield is used up.
    E.addEffects(s.effects, play.effects);
    expect(E.unusedEffect(s.effects, 'bravo', 'shield')).toBeUndefined();
    const again = E.playBooster(s, a1(s), 'sabotage', 2000);
    expect(again.blocked).toEqual([]);
    expect(again.deltas).toHaveLength(2);
  });

  it('a Shield blocks exactly one attack', () => {
    const s = state();
    E.addEffects(s.effects, E.playBooster(s, s.players.b1, 'shield', 0).effects);
    E.addEffects(s.effects, E.playBooster(s, s.players.b1, 'shield', 0).effects);
    const first = E.playBooster(s, a1(s), 'freeze', 0);
    E.addEffects(s.effects, first.effects);
    const second = E.playBooster(s, a1(s), 'fog', 0);
    E.addEffects(s.effects, second.effects);
    const third = E.playBooster(s, a1(s), 'scramble', 0);
    expect(first.blocked).toEqual(['bravo']);
    expect(second.blocked).toEqual(['bravo']);
    expect(third.blocked).toEqual([]);
  });

  it('Freeze / Fog / Scramble put timed effects on enemies', () => {
    const s = state();
    for (const [type, ms] of [['freeze', 8000], ['fog', 12000], ['scramble', 15000]] as const) {
      const play = E.playBooster(s, a1(s), type, 1000);
      expect(play.effects.map((e) => [e.kind, e.teamId, e.until])).toEqual([
        [type, 'bravo', 1000 + ms],
        [type, 'charlie', 1000 + ms],
      ]);
      E.addEffects(s.effects, play.effects);
      expect(E.effectUntil(s.effects, 'bravo', type, 1000)).toBe(1000 + ms);
      expect(E.effectUntil(s.effects, 'bravo', type, 1000 + ms)).toBe(0);
      expect(E.effectUntil(s.effects, 'alpha', type, 1000)).toBe(0);
    }
  });

  it('Steal takes from the leading enemy team and gives to yours', () => {
    const s = state();
    s.players.c1.totalScore = 2000; // charlie leads
    const play = E.playBooster(s, a1(s), 'steal', 0);
    expect(play.deltas.map((d) => [d.teamId, d.delta])).toEqual([
      ['charlie', -45],
      ['alpha', 45],
    ]);
  });

  it('Steal never takes more than the leader has left', () => {
    const s = state({ teamPools: { alpha: 600, bravo: 20, charlie: 10 } });
    s.players.b1.totalScore = 100;
    const play = E.playBooster(s, a1(s), 'steal', 0);
    expect(play.deltas.map((d) => d.delta)).toEqual([-20, 20]);
  });

  it('Steal on a shielded leader steals nothing', () => {
    const s = state();
    s.players.b1.totalScore = 5000;
    E.addEffects(s.effects, E.playBooster(s, s.players.b1, 'shield', 0).effects);
    const play = E.playBooster(s, a1(s), 'steal', 0);
    expect(play.blocked).toEqual(['bravo']);
    expect(play.deltas).toEqual([]);
  });

  it('the leader is by score, then by pool left', () => {
    const s = state({ teamPools: { alpha: 600, bravo: 100, charlie: 300 } });
    expect(E.leadingEnemy(s, 'alpha', 0)).toBe('charlie');
    s.players.b1.totalScore = 1;
    expect(E.leadingEnemy(s, 'alpha', 0)).toBe('bravo');
  });

  it('Difficulty Up spares shielded teams', () => {
    const s = state();
    E.addEffects(s.effects, E.playBooster(s, s.players.b1, 'shield', 0).effects);
    const play = E.playBooster(s, a1(s), 'difficultyUp', 0);
    expect(play.blocked).toEqual(['bravo']);
    expect(E.resizeTargets(s, 'a1', 'difficultyUp', undefined, play.blocked)).toEqual([{ playerId: 'c1', delta: 1 }]);
  });

  it('Shield and Double Down are tracked until used up', () => {
    const s = state();
    E.addEffects(s.effects, E.playBooster(s, a1(s), 'doubleDown', 0).effects);
    const dd = E.unusedEffect(s.effects, 'alpha', 'doubleDown');
    expect(dd).toBeDefined();
    E.addEffects(s.effects, [{ id: 'used', kind: 'consume', teamId: 'alpha', actorId: 'a2', ref: dd!.id }]);
    expect(E.unusedEffect(s.effects, 'alpha', 'doubleDown')).toBeUndefined();
  });

  it('merging snapshots unions effects within a round', () => {
    const local = state();
    const remote = state();
    E.addEffects(local.effects, [{ id: 'x', kind: 'shield', teamId: 'alpha', actorId: 'a1' }]);
    E.addEffects(remote.effects, [{ id: 'y', kind: 'freeze', teamId: 'bravo', actorId: 'a1', until: 5 }]);
    expect(Object.keys(E.mergeSnapshot(local, remote).effects).sort()).toEqual(['x', 'y']);
    const nextRound = state({ round: 2 });
    expect(Object.keys(E.mergeSnapshot(local, nextRound).effects)).toEqual([]);
  });
});

describe('streaks, scoring & hints', () => {
  it('counts improving guesses in a row', () => {
    const b = E.emptyBoard('a1', 4);
    E.recordGuess(b, result(0, 1));
    expect(b.streak).toBe(0);
    E.recordGuess(b, result(1, 0));
    expect(b.streak).toBe(1);
    E.recordGuess(b, result(1, 2));
    expect(b.streak).toBe(2);
    expect(E.onFire(b)).toBe(true);
    E.recordGuess(b, result(0, 3)); // worse
    expect(b.streak).toBe(0);
    expect(b.maxStreak).toBe(2);
    expect(b.bestCorrect).toBe(1);
    expect(b.attemptsUsed).toBe(4);
  });

  it('right spot counts more than wrong spot', () => {
    expect(E.guessProgress({ correctCount: 1, presentCount: 0 })).toBeGreaterThan(
      E.guessProgress({ correctCount: 0, presentCount: 3 }),
    );
  });

  it('streak bonus, Double Down and the sudden-death prize', () => {
    const base = { finishRank: 1, remaining: 0, mode: 'tries' as const, hintsUsed: 0 };
    const plain = E.computeRoundScore(base);
    expect(E.computeRoundScore({ ...base, streak: 1 })).toBe(plain);
    expect(E.computeRoundScore({ ...base, streak: 3 })).toBe(plain + 3 * STREAK_BONUS);
    expect(E.computeRoundScore({ ...base, streak: 99 })).toBe(plain + 6 * STREAK_BONUS);
    expect(E.computeRoundScore({ ...base, double: true })).toBe(plain * 2);
    expect(E.computeRoundScore({ ...base, suddenDeathWinner: true })).toBe(plain + SUDDEN_DEATH.bonus);
  });

  it('hints get cheaper the longer you guess, down to 40%', () => {
    expect(E.hintCostFor({ hintCost: 60 }, 0)).toBe(60);
    expect(E.hintCostFor({ hintCost: 60 }, 5)).toBe(36);
    expect(E.hintCostFor({ hintCost: 60 }, 50)).toBe(24);
    expect(E.hintCostFor({ hintCost: 1 }, 50)).toBe(1);
  });
});

describe('awards', () => {
  it('hands out each award to the best player, skipping ones nobody earned', () => {
    const s = state();
    Object.assign(s.players.a1.stats, { fastestSolve: 3, roundsSolved: 2, totalTries: 10, attacks: 0 });
    Object.assign(s.players.a2.stats, { fastestSolve: 5, roundsSolved: 1, hintsUsed: 1, totalTries: 30, attacks: 4, clutches: 1, bestStreak: 3 });
    Object.assign(s.players.b1.stats, { totalTries: 12, attacks: 1 });
    const awards = Object.fromEntries(E.computeAwards(Object.values(s.players)).map((a) => [a.id, a.playerId]));
    expect(awards).toEqual({
      sniper: 'a1',
      saboteur: 'a2',
      clutch: 'a2',
      bigBrain: 'a1',
      onFire: 'a2',
      turtle: 'a2',
    });
  });

  it('gives nothing for a game where nobody did anything', () => {
    expect(E.computeAwards(Object.values(state().players))).toEqual([]);
  });

  it('ties go to the same player on every client', () => {
    const s = state();
    s.players.a2.stats.attacks = 2;
    s.players.b1.stats.attacks = 2;
    const shuffled = [s.players.b1, s.players.a2, s.players.a1];
    expect(E.computeAwards(shuffled).find((a) => a.id === 'saboteur')?.playerId).toBe('a2');
  });

  it('fold records attacks, clutches, streaks and the fastest own crack', () => {
    const s = state({ roundStartedAt: 0 });
    Object.assign(s.boards.a1, { status: 'solved', solvedAt: 10_000, attemptsUsed: 4, attacks: 2, clutch: true, maxStreak: 3 });
    Object.assign(s.boards.a2, { status: 'solved', solvedAt: 10_000, attemptsUsed: 2, assistedBy: 'a1' });
    E.foldRound(s);
    expect(s.players.a1.stats).toMatchObject({ attacks: 2, clutches: 1, bestStreak: 3, fastestSolve: 4 });
    // A passenger on a shared code gets the crack but not a "fastest".
    expect(s.players.a2.stats).toMatchObject({ roundsSolved: 1, fastestSolve: 0 });
  });
});

describe('TV spectators', () => {
  it('are never on a team, never balanced in, and never preferred as host', () => {
    const players = {
      aaa: player('aaa', 'alpha', { spectator: true }),
      bbb: player('bbb', 'alpha'),
      ccc: player('ccc', 'bravo'),
    };
    const teams = E.makeTeams(2);
    E.rebuildMembers(teams, players);
    expect(teams.alpha.memberIds).toEqual(['bbb']);
    expect(E.smallestTeam(teams, { aaa: players.aaa, bbb: players.bbb })).toBe('bravo');
    expect(E.electHost(players)).toBe('bbb');
    expect(E.electHost({ aaa: players.aaa })).toBe('aaa');
    expect(E.isCompetitor(players.aaa)).toBe(false);
    expect(E.isCompetitor(players.bbb)).toBe(true);
  });

  it('are left off the leaderboard and awards', () => {
    const s = state();
    s.players.tv = player('tv', 'alpha', { spectator: true, stats: { ...emptyStats(), totalTries: 999 } });
    const lb = E.buildLeaderboard(s);
    expect(lb.flatMap((r) => r.players.map((p) => p.playerId))).not.toContain('tv');
    expect(E.computeAwards(Object.values(s.players)).map((a) => a.playerId)).not.toContain('tv');
  });
});
