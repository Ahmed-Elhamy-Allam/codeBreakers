/**
 * End-to-end game simulations: several independent clients (each its own
 * Pinia store) talk over an in-memory Ably stand-in, and every guess, hint
 * and resize goes through the REAL serverless handlers against fake Redis.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeWorld, type Client } from '../helpers/harness';
import { BOOSTER_PICK_SECONDS } from '@/types/game';

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-01-01T12:00:00Z') });
  sessionStorage.clear();
});
afterEach(() => {
  vi.useRealTimers();
});

/** Every client agrees on these. */
function expectConverged(clients: Client[]) {
  const [ref, ...rest] = clients;
  for (const c of rest) {
    expect(c.phase).toBe(ref.phase);
    expect(c.round).toBe(ref.round);
    for (const t of ref.activeTeams) {
      expect(c.teamRemaining(t.id)).toBe(ref.teamRemaining(t.id));
      expect(c.teamScore(t.id)).toBe(ref.teamScore(t.id));
    }
    for (const id of Object.keys(ref.boards)) {
      expect(c.boards[id]?.status).toBe(ref.boards[id].status);
      expect(c.boards[id]?.codeLength).toBe(ref.boards[id].codeLength);
    }
  }
}

describe('lobby', () => {
  it('host creates a room and guests are seated and synced', async () => {
    const w = makeWorld();
    const host = await w.host('Ada');
    const g1 = await w.join(host, 'Bob');
    const g2 = await w.join(host, 'Cy');
    await w.flush(10);
    for (const c of [host, g1, g2]) expect(Object.keys(c.players).sort()).toEqual(Object.keys(host.players).sort());
    // Auto-balanced: Bob went to the empty team.
    expect(host.players[g1.localPlayerId].teamId).toBe('bravo');
    expect(g1.isHost).toBe(false);
    expect(host.isHost).toBe(true);
  });

  it('joining a room nobody hosts fails with a clear message instead of hanging', async () => {
    const w = makeWorld();
    const c = w.client();
    const p = c.joinRoom('Lost', 'ZZZZZ');
    const assertion = expect(p).rejects.toThrow(/not found/);
    await w.flush(9000);
    await assertion;
    expect(c.roomCode).toBe('');
  });

  it('guests can switch their own team; the host can move anyone', async () => {
    const w = makeWorld();
    const host = await w.host('Ada');
    const g = await w.join(host, 'Bob');
    await g.assignTeam(g.localPlayerId, 'alpha');
    await w.flush(10);
    expect(host.players[g.localPlayerId].teamId).toBe('alpha');
    await host.assignTeam(g.localPlayerId, 'bravo');
    await w.flush(10);
    expect(g.players[g.localPlayerId].teamId).toBe('bravo');
    // A guest cannot move someone else.
    await g.assignTeam(host.localPlayerId, 'bravo');
    await w.flush(10);
    expect(host.players[host.localPlayerId].teamId).toBe('alpha');
  });

  it('config changes are sanitized and synced', async () => {
    const w = makeWorld();
    const host = await w.host('Ada');
    const g = await w.join(host, 'Bob');
    await host.updateConfig({ ...host.config, teamCount: 4, totalTimeSeconds: 5, hintCost: 99999, rounds: 5 });
    await w.flush(10);
    expect(g.config.teamCount).toBe(4);
    expect(g.config.totalTimeSeconds).toBe(60);
    expect(g.config.hintCost).toBe(59);
    expect(g.activeTeams).toHaveLength(4);
    // Guests can't change config.
    await g.updateConfig({ ...g.config, rounds: 1 });
    await w.flush(10);
    expect(host.config.rounds).toBe(5);
  });

  it('a player who leaves the lobby is removed from it', async () => {
    const w = makeWorld();
    const host = await w.host('Ada');
    const g = await w.join(host, 'Bob');
    w.bus.kill(g.localPlayerId);
    await w.flush(10);
    expect(host.players[g.localPlayerId]).toBeUndefined();
  });
});

describe('round start', () => {
  it('deals every code in parallel and holds guesses until the countdown ends', async () => {
    const w = makeWorld();
    w.server.delay('createCode', 200);
    const host = await w.host('Ada');
    const g = await w.join(host, 'Bob');
    const start = Date.now();
    const p = host.startGame();
    await w.flush(250);
    await p;
    // Two players, 200ms each: parallel ⇒ ~200ms, not 400ms.
    expect(Date.now() - start).toBeLessThan(400);
    expect(w.server.calls.filter((c) => c.method === 'createCode')).toHaveLength(2);
    await w.flush(10);
    expect(g.phase).toBe('playing');
    g.tick();
    expect(g.countdownMs).toBeGreaterThan(0);
    expect(g.canGuess).toBe(false);
    expect(await g.submitGuess(w.secretOf(g))).toBeNull();
    await w.flush(3500);
    g.tick();
    expect(g.canGuess).toBe(true);
  });

  it('a failed code deal reports an error and leaves the lobby intact', async () => {
    const w = makeWorld();
    const host = await w.host('Ada');
    w.server.failNext('createCode', 1);
    await expect(host.startGame()).rejects.toThrow();
    expect(host.phase).toBe('lobby');
    expect(host.error).toMatch(/deal codes/);
  });
});

describe('guessing', () => {
  it('a wrong guess shows feedback locally and counts on every client', async () => {
    const w = makeWorld();
    const host = await w.host('Ada');
    const g = await w.join(host, 'Bob');
    await w.start(host);
    const r = await w.miss(g);
    expect(r?.solved).toBe(false);
    expect(g.localBoard!.history).toHaveLength(1);
    expect(host.boards[g.localPlayerId].attemptsUsed).toBe(1);
  });

  it('double-submitting (Enter + click) only sends one guess', async () => {
    const w = makeWorld();
    w.server.delay('validateGuess', 50);
    const host = await w.host('Ada');
    await w.start(host);
    const guess = w.wrongGuess(host);
    const a = host.submitGuess(guess);
    const b = host.submitGuess(guess);
    await w.flush(60);
    expect(await b).toBeNull();
    expect((await a)?.attemptNumber).toBe(1);
    expect(w.server.calls.filter((c) => c.method === 'validateGuess')).toHaveLength(1);
  });

  it('a guess that returns after the round ended is ignored', async () => {
    const w = makeWorld();
    w.server.delay('validateGuess', 500);
    const host = await w.host('Ada');
    const g = await w.join(host, 'Bob');
    await w.start(host);
    const pending = g.submitGuess(w.wrongGuess(g));
    await host.forceEndRound();
    await w.flush(600);
    expect(await pending).toBeNull();
    expect(g.phase).toBe('roundTransition');
  });

  it('solving opens the booster pick, scores, and notifies everyone', async () => {
    const w = makeWorld();
    const host = await w.host('Ada');
    const g = await w.join(host, 'Bob');
    await w.start(host);
    const r = await w.solve(g);
    expect(r?.solved).toBe(true);
    expect(g.showBoosterModal).toBe(true);
    expect(g.localBoard!.roundScore).toBeGreaterThan(1000);
    expect(host.boards[g.localPlayerId].status).toBe('solved');
    expect(host.teamScore('bravo')).toBe(g.localBoard!.roundScore);
    expect(host.notifications.some((n) => n.kind === 'solved')).toBe(true);
  });

  it('network errors surface instead of failing silently', async () => {
    const w = makeWorld();
    const host = await w.host('Ada');
    await w.start(host);
    w.server.failNext('validateGuess');
    expect(await host.submitGuess(w.wrongGuess(host))).toBeNull();
    expect(host.notifications.some((n) => n.title === 'GUESS NOT SENT')).toBe(true);
    // And the player is not stuck: the next guess goes through.
    expect(await host.submitGuess(w.wrongGuess(host))).not.toBeNull();
  });

  it('lock mode locks greens; count-only mode never does', async () => {
    const w = makeWorld();
    const host = await w.host('Ada', { lockCorrect: true });
    await w.start(host);
    const s = w.secretOf(host);
    await host.submitGuess([s[0], ...s.slice(1).map((d) => (d + 1) % 10)]);
    expect(host.localBoard!.lockedPositions).toContain(0);
    expect(host.lockedValues[0]).toBe(s[0]);

    const w2 = makeWorld();
    const h2 = await w2.host('Ada', { lockCorrect: false });
    await w2.start(h2);
    const s2 = w2.secretOf(h2);
    await h2.submitGuess([s2[0], ...s2.slice(1).map((d) => (d + 1) % 10)]);
    expect(h2.localBoard!.lockedPositions).toEqual([]);
  });
});

describe('boosters (the "stuck after a power" bugs)', () => {
  async function setup(config = {}) {
    const w = makeWorld();
    const host = await w.host('Ada', config); // alpha
    const enemy = await w.join(host, 'Bob'); // bravo
    const mate = await w.join(host, 'Cy', 'alpha');
    await w.start(host);
    return { w, host, enemy, mate };
  }

  it('Team Boost and Sabotage leave every client with the same pools', async () => {
    const { w, host, enemy, mate } = await setup();
    await w.solve(host);
    await host.chooseBooster('sabotage');
    await w.flush(10);
    for (const c of [host, enemy, mate]) c.tick();
    expect(enemy.teamRemaining('bravo')).toBe(host.teamRemaining('alpha') - 60);
    expectConverged([host, enemy, mate]);
    expect(enemy.notifications.some((n) => n.kind === 'sabotage')).toBe(true);

    await w.solve(enemy);
    await enemy.chooseBooster('teamBoost');
    await w.flush(10);
    for (const c of [host, enemy, mate]) c.tick();
    expect(enemy.teamRemaining('bravo')).toBe(host.teamRemaining('alpha'));
    expectConverged([host, enemy, mate]);
  });

  it('a hint only drains the buyer\'s team and never rewinds other clocks', async () => {
    const { w, host, enemy, mate } = await setup();
    await w.flush(30_000);
    for (const c of [host, enemy, mate]) c.tick();
    const bravoBefore = mate.teamRemaining('bravo');
    const hint = await host.buyHint();
    expect(hint).toBeTruthy();
    await w.flush(10);
    for (const c of [host, enemy, mate]) c.tick();
    expect(mate.teamRemaining('bravo')).toBe(bravoBefore);
    expect(mate.teamRemaining('alpha')).toBe(bravoBefore - 60);
    expectConverged([host, enemy, mate]);
    expect(mate.notifications.some((n) => n.kind === 'hint')).toBe(true);
  });

  it('Difficulty Up resizes the victim on the server first, then everywhere — and they can still solve', async () => {
    const { w, host, enemy, mate } = await setup();
    await w.solve(host);
    await host.chooseBooster('difficultyUp');
    await w.flush(20);
    expect(w.secretOf(enemy)).toHaveLength(5);
    expect(enemy.localBoard!.codeLength).toBe(5);
    expect(host.boards[enemy.localPlayerId].codeLength).toBe(5);
    expect(mate.boards[enemy.localPlayerId].codeLength).toBe(5);
    // Teammate of the actor is untouched.
    expect(w.secretOf(mate)).toHaveLength(4);
    expect((await w.solve(enemy))?.solved).toBe(true);
  });

  it('two Difficulty Ups at once end with the same length on screen and server', async () => {
    const w = makeWorld();
    w.server.delay('resizeCode', 30);
    const host = await w.host('Ada');
    const victim = await w.join(host, 'Bob');
    const mate = await w.join(host, 'Cy', 'alpha');
    await w.start(host);
    await w.solve(host);
    await w.solve(mate);
    await Promise.all([host.chooseBooster('difficultyUp'), mate.chooseBooster('difficultyUp')]);
    await w.flush(200);
    expect(w.secretOf(victim)).toHaveLength(6);
    expect(victim.localBoard!.codeLength).toBe(6);
    expect(host.boards[victim.localPlayerId].codeLength).toBe(6);
    expect((await w.solve(victim))?.solved).toBe(true);
  });

  it('a guess typed during a resize waits for it instead of failing', async () => {
    const w = makeWorld();
    w.server.delay('resizeCode', 100);
    const host = await w.host('Ada');
    const victim = await w.join(host, 'Bob');
    await w.start(host);
    await w.solve(host);
    await host.chooseBooster('difficultyUp');
    await w.flush(5); // victim got the event; resize in flight
    const pending = victim.submitGuess(w.secretOf(victim).slice(0, 4));
    await w.flush(150);
    // Old-length guess is refused locally (no server error), board is 5 long.
    expect(await pending).toBeNull();
    expect(victim.localBoard!.codeLength).toBe(5);
    expect((await w.solve(victim))?.solved).toBe(true);
  });

  it('if the server code changed size anyway, the player resyncs (409) and is not stuck', async () => {
    const { w, host, enemy } = await setup();
    // Simulate a resize the client never heard about.
    w.server.setSecret(enemy.roomCode, enemy.round, enemy.localPlayerId, [1, 2, 3, 4, 5]);
    expect(await enemy.submitGuess([9, 8, 7, 6])).toBeNull();
    expect(enemy.localBoard!.codeLength).toBe(5);
    await w.flush(10);
    expect(host.boards[enemy.localPlayerId].codeLength).toBe(5);
    expect((await enemy.submitGuess([1, 2, 3, 4, 5]))?.solved).toBe(true);
  });

  it('a failed resize keeps the old length everywhere (screen matches server)', async () => {
    const { w, host, enemy } = await setup();
    w.server.failNext('resizeCode', 5);
    await w.solve(host);
    await host.chooseBooster('difficultyUp');
    await w.flush(20);
    expect(enemy.localBoard!.codeLength).toBe(4);
    expect(w.secretOf(enemy)).toHaveLength(4);
    expect(enemy.notifications.some((n) => n.title === 'RESIZE FAILED')).toBe(true);
    expect((await w.solve(enemy))?.solved).toBe(true);
  });

  it('works with the older deployed API that omits changedPositions', async () => {
    const { w, host, enemy } = await setup();
    const real = w.server.api.resizeCode;
    w.server.api.resizeCode = async (args) => {
      const { changedPositions: _omit, ...rest } = await real(args);
      return rest as never;
    };
    await w.solve(host);
    await host.chooseBooster('difficultyUp');
    await w.flush(20);
    expect(enemy.localBoard!.codeLength).toBe(5);
    expect((await w.solve(enemy))?.solved).toBe(true);
  });

  it('Mercy shrinks a teammate\'s code', async () => {
    const { w, host, mate } = await setup();
    await w.solve(host);
    await host.chooseBooster('mercy', mate.localPlayerId);
    await w.flush(20);
    expect(w.secretOf(mate)).toHaveLength(3);
    expect(mate.localBoard!.codeLength).toBe(3);
    expect(mate.notifications.some((n) => n.kind === 'mercy')).toBe(true);
    expect((await w.solve(mate))?.solved).toBe(true);
  });

  it('Mercy in hard mode cannot leave a locked green pointing at a changed digit', async () => {
    const { w, host, mate } = await setup({ hardMode: true, lockCorrect: true });
    const room = mate.roomCode;
    w.server.setSecret(room, 1, mate.localPlayerId, [7, 7, 7, 2], true, true);
    // Mate locks positions 0-2 (all 7s).
    await mate.submitGuess([7, 7, 7, 9]);
    expect(mate.localBoard!.lockedPositions).toEqual([0, 1, 2]);
    await w.solve(host);
    await host.chooseBooster('mercy', mate.localPlayerId);
    await w.flush(20);
    const secret = w.secretOf(mate);
    expect(secret).toHaveLength(3);
    expect(secret.every((d) => d === secret[0])).toBe(false);
    // Position 2 changed on the server, so it must be unlocked now.
    expect(mate.localBoard!.lockedPositions).toEqual([0, 1]);
    expect(mate.lockedValues).toEqual({ 0: 7, 1: 7 });
    expect((await mate.submitGuess(secret))?.solved).toBe(true);
  });

  it('a solver who never picks gets a booster auto-picked so the round can end', async () => {
    const w = makeWorld();
    const host = await w.host('Ada');
    const g = await w.join(host, 'Bob');
    await w.start(host);
    await w.solve(host);
    await w.solve(g);
    expect(host.phase).toBe('playing'); // both still choosing
    await host.chooseBooster('teamBoost');
    await w.flush(BOOSTER_PICK_SECONDS * 1000 + 100);
    g.tick();
    await w.flush(10);
    expect(g.showBoosterModal).toBe(false);
    expect(w.bus.ofType('boosterChosen').some((e) => e.payload.auto)).toBe(true);
    expect(host.phase).toBe('roundTransition');
  });

  it('a booster can only be chosen once', async () => {
    const { w, host } = await setup();
    await w.solve(host);
    await Promise.all([host.chooseBooster('sabotage'), host.chooseBooster('sabotage')]);
    await w.flush(10);
    expect(w.bus.ofType('boosterChosen')).toHaveLength(1);
  });
});

describe('tries mode (players stuck forever before)', () => {
  it('lets a player use their LAST try (no off-by-one)', async () => {
    const w = makeWorld();
    const host = await w.host('Ada', { mode: 'tries', totalTries: 3, hintCost: 1 });
    await w.start(host);
    await w.miss(host);
    await w.miss(host);
    expect(host.remaining).toBe(1);
    expect(host.localBoard!.status).toBe('cracking');
    expect((await w.solve(host))?.solved).toBe(true);
  });

  it('when a team runs out of tries, ALL its players are out and the round ends', async () => {
    const w = makeWorld();
    const host = await w.host('Ada', { mode: 'tries', totalTries: 3, hintCost: 1 });
    const enemy = await w.join(host, 'Bob');
    const mate = await w.join(host, 'Cy', 'alpha');
    await w.start(host);
    await w.solve(enemy);
    await enemy.chooseBooster('teamBoost');
    await w.flush(10);
    await w.miss(mate);
    await w.miss(mate);
    await w.miss(mate);
    for (const c of [host, enemy, mate]) c.tick();
    await w.flush(10);
    expect(mate.localBoard?.status ?? mate.boards[mate.localPlayerId]?.status).not.toBe('cracking');
    expect(host.phase).toBe('roundTransition');
    expect(host.players[host.localPlayerId].stats.totalTries).toBe(0);
  });

  it('Sabotage that empties an enemy pool ends their round instead of freezing it', async () => {
    const w = makeWorld();
    const host = await w.host('Ada', { mode: 'tries', totalTries: 3, hintCost: 1 });
    const enemy = await w.join(host, 'Bob');
    await w.start(host);
    await w.miss(enemy);
    await w.solve(host);
    await host.chooseBooster('sabotage');
    await w.flush(20);
    expect(enemy.boards[enemy.localPlayerId].status).toBe('failed');
    expect(host.phase).toBe('roundTransition');
  });

  it('concurrent guesses from teammates both consume a try', async () => {
    const w = makeWorld();
    const host = await w.host('Ada', { mode: 'tries', totalTries: 10, hintCost: 1 });
    const mate = await w.join(host, 'Cy', 'alpha');
    await w.start(host);
    await Promise.all([host.submitGuess(w.wrongGuess(host)), mate.submitGuess(w.wrongGuess(mate))]);
    await w.flush(10);
    expect(host.remaining).toBe(8);
    expect(mate.remaining).toBe(8);
  });
});

describe('time mode', () => {
  it('running out of time fails everyone on that team and ends the round', async () => {
    const w = makeWorld();
    const host = await w.host('Ada', { totalTimeSeconds: 60, hintCost: 10 });
    const g = await w.join(host, 'Bob');
    await w.start(host);
    await w.flush(61_000);
    for (const c of [host, g]) c.tick();
    await w.flush(10);
    expect(g.boards[g.localPlayerId].status).toBe('failed');
    // Default is 3 rounds, so the game moves on to round 2.
    expect(host.phase).toBe('roundTransition');
  });

  it('time used in a round carries into the next (it used to be refunded)', async () => {
    const w = makeWorld();
    const host = await w.host('Ada', { totalTimeSeconds: 600 });
    const g = await w.join(host, 'Bob');
    await w.start(host);
    await w.flush(100_000);
    await w.solve(host);
    await host.chooseBooster('teamBoost');
    await w.solve(g);
    await g.chooseBooster('teamBoost');
    await w.flush(10);
    expect(host.phase).toBe('roundTransition');
    // 600 − 100s used + 60s boost.
    expect(host.teamPools.alpha).toBe(560);
    expect(g.teamPools.alpha).toBe(560);
    // The transition screen doesn't drain anyone.
    await w.flush(30_000);
    host.tick();
    expect(host.teamRemaining('alpha')).toBe(560);
    await host.nextRound();
    await w.flush(4000);
    g.tick();
    expect(g.teamRemaining('alpha')).toBe(560);
  });

  it('all clients agree on a clock even when the server clock is skewed', async () => {
    const w = makeWorld();
    w.bus.serverSkew = 45_000; // every client sees server time 45s ahead
    const host = await w.host('Ada');
    const g = await w.join(host, 'Bob');
    expect(host.clockOffset).toBe(45_000);
    await w.start(host);
    await w.flush(20_000);
    for (const c of [host, g]) c.tick();
    expect(g.remaining).toBe(580);
    expectConverged([host, g]);
  });

  it('a backgrounded host still closes the round when events arrive', async () => {
    const w = makeWorld();
    const host = await w.host('Ada');
    const g = await w.join(host, 'Bob');
    await w.start(host);
    await w.solve(host);
    await host.chooseBooster('teamBoost');
    // Host never ticks; the guest's events alone must drive the round end.
    await w.solve(g);
    await g.chooseBooster('sabotage');
    await w.flush(10);
    expect(host.phase).toBe('roundTransition');
  });
});

describe('disconnects, host migration, rejoin', () => {
  it('a player who closes their tab mid-round does not block the round', async () => {
    const w = makeWorld();
    const host = await w.host('Ada');
    const quitter = await w.join(host, 'Bob');
    await w.start(host);
    w.bus.kill(quitter.localPlayerId);
    await w.flush(10);
    await w.solve(host);
    await host.chooseBooster('teamBoost');
    await w.flush(10);
    expect(host.phase).toBe('roundTransition');
  });

  it('when the host leaves, the next player takes over and the game goes on', async () => {
    const w = makeWorld();
    const host = await w.host('Ada', { rounds: 3 });
    const g1 = await w.join(host, 'Bob');
    const g2 = await w.join(host, 'Cy');
    await w.start(host);
    w.bus.kill(host.localPlayerId);
    await w.flush(10);
    const newHost = [g1, g2].find((c) => c.isHost)!;
    const other = [g1, g2].find((c) => c !== newHost)!;
    expect(newHost).toBeDefined();
    expect(other.isHost).toBe(false);
    expect(other.players[newHost.localPlayerId].isHost).toBe(true);
    await w.solve(g1);
    await g1.chooseBooster('teamBoost');
    await w.solve(g2);
    await g2.chooseBooster('teamBoost');
    await w.flush(10);
    expect(newHost.phase).toBe('roundTransition');
    await newHost.nextRound();
    await w.flush(4000);
    expect(other.round).toBe(2);
    expect(other.phase).toBe('playing');
  });

  it('a refreshed player rejoins the same seat and keeps their progress', async () => {
    const w = makeWorld();
    const host = await w.host('Ada');
    const g = await w.join(host, 'Bob');
    await w.start(host);
    await w.miss(g);
    const id = g.localPlayerId;
    w.bus.kill(id); // tab closed / refreshed
    await w.flush(10);
    const again = w.client();
    const p = again.joinRoom('Bob', host.roomCode, { playerId: id });
    await w.flush(10);
    await p;
    expect(again.localPlayerId).toBe(id);
    expect(again.localBoard?.attemptsUsed).toBe(1);
    expect(again.localBoard?.status).toBe('cracking');
    expect(again.players[id].teamId).toBe('bravo');
    expect((await w.solve(again))?.solved).toBe(true);
  });

  it('resumeSession uses the saved seat after a page reload', async () => {
    const w = makeWorld();
    const host = await w.host('Ada');
    const g = await w.join(host, 'Bob');
    const id = g.localPlayerId;
    w.bus.kill(id);
    await w.flush(10);
    const again = w.client();
    const p = again.resumeSession();
    await w.flush(10);
    expect(await p).toBe(true);
    expect(again.localPlayerId).toBe(id);
  });

  it('a client that missed messages resyncs and converges', async () => {
    const w = makeWorld();
    const host = await w.host('Ada');
    const g = await w.join(host, 'Bob');
    const mate = await w.join(host, 'Cy', 'alpha');
    await w.start(host);
    g.transport.dropIncoming(50);
    await w.solve(mate);
    await mate.chooseBooster('sabotage');
    await w.flush(10);
    expect(g.boards[mate.localPlayerId].status).toBe('cracking'); // missed it
    g.transport.dropIncoming(-50);
    g.transport.triggerResync();
    await w.flush(10);
    for (const c of [host, g, mate]) c.tick();
    expectConverged([host, g, mate]);
    expect(g.boards[mate.localPlayerId].status).toBe('solved');
  });

  it('a host snapshot never rolls back a guess still in flight', async () => {
    const w = makeWorld();
    const host = await w.host('Ada');
    const g = await w.join(host, 'Bob');
    await w.start(host);
    w.bus.latency = 50;
    await g.submitGuess(w.wrongGuess(g));
    // Host syncs before it has seen the guess.
    await host.syncState();
    await w.flush(60);
    expect(g.localBoard!.history).toHaveLength(1);
    expect(g.localBoard!.attemptsUsed).toBe(1);
  });

  it('players who join mid-round spectate until the next round', async () => {
    const w = makeWorld();
    const host = await w.host('Ada', { rounds: 2 });
    await w.start(host);
    const late = await w.join(host, 'Late');
    expect(late.phase).toBe('playing');
    expect(late.isSpectator).toBe(true);
    expect(await late.submitGuess([1, 2, 3, 4])).toBeNull();
    await w.solve(host);
    await host.chooseBooster('teamBoost');
    await w.flush(10);
    await host.nextRound();
    await w.flush(4000);
    expect(late.isSpectator).toBe(false);
    expect(late.localBoard).toBeDefined();
  });

  it('retries a failed publish once', async () => {
    const w = makeWorld();
    const host = await w.host('Ada');
    const g = await w.join(host, 'Bob');
    await w.start(host);
    w.bus.failPublishes = 1;
    await w.miss(g);
    await w.flush(500);
    expect(host.boards[g.localPlayerId].attemptsUsed).toBe(1);
  });
});

describe('sound cues', () => {
  it('plays hit when attacked, rival/team stings on solves, victory/defeat at the end', async () => {
    const w = makeWorld();
    const host = await w.host('Ada', { rounds: 1 });
    const enemy = await w.join(host, 'Bob');
    const mate = await w.join(host, 'Cy', 'alpha');
    const played = new Map<string, string[]>();
    for (const [name, c] of [['host', host], ['enemy', enemy], ['mate', mate]] as const) {
      played.set(name, []);
      c.deps.sound = { play: (s: string) => played.get(name)!.push(s) } as never;
    }
    await w.start(host);
    await w.solve(host);
    await host.chooseBooster('sabotage');
    await w.flush(20);
    expect(played.get('enemy')).toEqual(expect.arrayContaining(['rivalSolved', 'hit']));
    expect(played.get('mate')).toContain('teamSolved');
    await w.solve(mate);
    await mate.chooseBooster('teamBoost');
    await w.solve(enemy);
    await enemy.chooseBooster('teamBoost');
    await w.flush(20);
    expect(host.phase).toBe('finished');
    const winnerIsAlpha = host.leaderboard[0].teamId === 'alpha';
    expect(played.get('host')).toContain(winnerIsAlpha ? 'victory' : 'defeat');
    expect(played.get('enemy')).toContain(winnerIsAlpha ? 'defeat' : 'victory');
  });

  it('a near miss sounds different from a plain miss', async () => {
    const w = makeWorld();
    const host = await w.host('Ada');
    await w.start(host);
    const played: string[] = [];
    host.deps.sound = { play: (s: string) => played.push(s) } as never;
    const s = w.secretOf(host);
    await host.submitGuess([s[0], s[1], s[2], (s[3] + 1) % 10 === s[0] ? (s[3] + 2) % 10 : (s[3] + 1) % 10]);
    expect(played).toContain('close');
    await w.miss(host);
    expect(played).toContain('wrong');
  });
});

describe('a full game', () => {
  it('plays 3 rounds and every client ends with the same leaderboard', async () => {
    const w = makeWorld();
    const host = await w.host('Ada', { rounds: 3 });
    const bob = await w.join(host, 'Bob');
    const cy = await w.join(host, 'Cy', 'alpha');
    const dee = await w.join(host, 'Dee', 'bravo');
    const all = [host, bob, cy, dee];
    await w.start(host);

    for (let round = 1; round <= 3; round++) {
      expect(all.every((c) => c.round === round && c.phase === 'playing')).toBe(true);
      await w.miss(bob);
      await w.solve(cy);
      await cy.chooseBooster(round === 2 ? 'difficultyUp' : 'sabotage');
      await w.flush(20);
      await w.solve(bob);
      await bob.chooseBooster('teamBoost');
      await w.solve(host);
      await host.chooseBooster('mercy', cy.localPlayerId); // cy already solved: no-op
      await w.solve(dee);
      await dee.chooseBooster('teamBoost');
      await w.flush(20);
      if (round < 3) {
        expect(all.every((c) => c.phase === 'roundTransition')).toBe(true);
        await host.nextRound();
        await w.flush(4000);
      }
    }
    await w.flush(20);
    expect(all.every((c) => c.phase === 'finished')).toBe(true);
    const lb = JSON.stringify(host.leaderboard);
    for (const c of all) expect(JSON.stringify(c.leaderboard)).toBe(lb);
    const rows = host.leaderboard;
    expect(rows[0].players.every((p) => p.roundsSolved === 3)).toBe(true);
    // Scores are banked once per round — never double counted.
    for (const r of rows) expect(r.score).toBe(r.players.reduce((a, p) => a + p.score, 0));
    expect(rows.find((r) => r.teamId === 'bravo')!.totalTries).toBe(3 * 3);
  });

  it('the host can end the game early for everyone', async () => {
    const w = makeWorld();
    const host = await w.host('Ada', { rounds: 5 });
    const g = await w.join(host, 'Bob');
    await w.start(host);
    await w.solve(g);
    await host.endGameNow();
    await w.flush(10);
    expect(g.phase).toBe('finished');
    expect(g.showBoosterModal).toBe(false);
    expect(g.leaderboard[0].teamId).toBe('bravo');
  });

  it('the host can skip a round where everyone is stuck', async () => {
    const w = makeWorld();
    const host = await w.host('Ada', { rounds: 2 });
    const g = await w.join(host, 'Bob');
    await w.start(host);
    await host.forceEndRound();
    await w.flush(10);
    expect(g.phase).toBe('roundTransition');
    expect(g.boards[g.localPlayerId].status).toBe('failed');
  });

  it('reset clears the room but keeps chat identity', async () => {
    const w = makeWorld();
    const host = await w.host('Ada');
    host.chatAlias = 'NeonFox42';
    host.reset();
    await w.flush(10);
    expect(host.roomCode).toBe('');
    expect(host.players).toEqual({});
    expect(host.chatAlias).toBe('NeonFox42');
    expect(sessionStorage.getItem('mpu:session')).toBeNull();
  });
});
