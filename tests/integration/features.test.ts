/**
 * Multi-client simulations for the new features: every client is its own
 * store on the in-memory bus, and every code goes through the real
 * serverless handlers against fake Redis.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeWorld, type Client } from '../helpers/harness';
import * as E from '@/game/engine';
import { BOOSTERS, EFFECT_MS, SUDDEN_DEATH } from '@/types/game';

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-01-01T12:00:00Z') });
  sessionStorage.clear();
  localStorage.clear();
});
afterEach(() => {
  vi.useRealTimers();
});

function poolsAgree(clients: Client[]) {
  const [ref, ...rest] = clients;
  for (const c of rest) {
    for (const t of ref.activeTeams) expect(c.teamRemaining(t.id)).toBe(ref.teamRemaining(t.id));
  }
}

/** Digits that are NOT in the code (easy mode: unique digits), as a valid guess. */
function absentDigits(secret: number[], n: number): number[] {
  return [0, 1, 2, 3, 4, 5, 6, 7, 8, 9].filter((d) => !secret.includes(d)).slice(0, n);
}

describe('emotes', () => {
  it('fly to everyone and vanish after a moment', async () => {
    const w = makeWorld();
    const host = await w.host('Ada');
    const g = await w.join(host, 'Bob');
    await host.sendEmote('😂');
    await w.flush(10);
    for (const c of [host, g]) {
      expect(c.emotes.map((e) => [e.emoji, e.playerId])).toEqual([['😂', host.localPlayerId]]);
    }
    await w.flush(3000);
    expect(g.emotes).toEqual([]);
  });

  it('are rate-limited and only from the emote list', async () => {
    const w = makeWorld();
    const host = await w.host('Ada');
    const g = await w.join(host, 'Bob');
    await host.sendEmote('🔥');
    await host.sendEmote('🔥'); // too soon
    await host.sendEmote('<script>'); // not an emote
    await w.flush(10);
    expect(g.emotes).toHaveLength(1);
    await w.flush(800);
    await host.sendEmote('💀');
    await w.flush(10);
    expect(g.emotes.map((e) => e.emoji)).toContain('💀');
    // A forged event with a bad emoji is ignored too.
    g.handleEvent({ type: 'emote', payload: { playerId: 'x', emoji: 'lol' }, senderId: 'x', ts: 0 });
    expect(g.emotes.some((e) => e.emoji === 'lol')).toBe(false);
  });
});

describe('live rival progress & streaks', () => {
  it('everyone sees each player’s best progress, and gets a close-call warning', async () => {
    const w = makeWorld();
    const host = await w.host('Ada');
    const enemy = await w.join(host, 'Bob');
    await w.start(host);
    const s = w.secretOf(enemy);
    const [x] = absentDigits(s, 1);
    await enemy.submitGuess([s[0], s[1], s[2], x]);
    await w.flush(10);
    expect(host.boards[enemy.localPlayerId].bestCorrect).toBe(3);
    expect(host.notifications.some((n) => n.title === 'CLOSE CALL!')).toBe(true);
    // Only once per rival per round.
    await enemy.submitGuess([s[0], s[1], s[2], x]);
    await w.flush(10);
    expect(host.notifications.filter((n) => n.title === 'CLOSE CALL!')).toHaveLength(1);
  });

  it('improving guesses build a streak that pays out on the crack', async () => {
    const w = makeWorld();
    const host = await w.host('Ada', { rounds: 2 });
    const g = await w.join(host, 'Bob');
    await w.start(host);
    const played: string[] = [];
    host.deps.sound = { play: (n: string) => played.push(n) } as never;
    const s = w.secretOf(host);
    const no = absentDigits(s, 4);
    await host.submitGuess(no); // progress 0
    await host.submitGuess([s[0], no[1], no[2], no[3]]); // 10
    await host.submitGuess([s[0], s[1], no[2], no[3]]); // 20 → on fire
    expect(host.localBoard!.streak).toBe(2);
    expect(played).toContain('streak');
    await w.flush(10);
    expect(E.onFire(g.boards[host.localPlayerId])).toBe(true); // rivals see the 🔥 too
    await host.submitGuess(s);
    await w.flush(10);
    const b = host.localBoard!;
    expect(b.maxStreak).toBe(3);
    const without = E.computeRoundScore({
      finishRank: 1,
      remaining: host.teamRemaining('alpha'),
      mode: 'time',
      hintsUsed: 0,
    });
    expect(Math.abs(b.roundScore - (without + 3 * 75))).toBeLessThanOrEqual(4);
    expect(g.boards[host.localPlayerId].roundScore).toBe(b.roundScore);
  });
});

describe('power-up draft', () => {
  it('a crack deals 3 cards; only a dealt card can be played', async () => {
    const w = makeWorld();
    const host = await w.host('Ada');
    const g = await w.join(host, 'Bob');
    await w.start(host);
    await w.solve(host);
    expect(host.showBoosterModal).toBe(true);
    expect(host.boosterHand).toHaveLength(3);
    const notDealt = (Object.keys(BOOSTERS) as (keyof typeof BOOSTERS)[]).find((t) => !host.boosterHand.includes(t))!;
    await host.chooseBooster(notDealt);
    expect(host.showBoosterModal).toBe(true); // refused
    const card = host.boosterHand.find((t) => !BOOSTERS[t].needsTeammate)!;
    await host.chooseBooster(card);
    await w.flush(10);
    expect(host.showBoosterModal).toBe(false);
    expect(w.bus.ofType('boosterChosen').map((e) => e.payload.booster)).toEqual([card]);
    expect(g.boards[host.localPlayerId].boosterPending).toBe(false);
  });

  it('auto-plays a card from the hand when the timer runs out', async () => {
    const w = makeWorld();
    const host = await w.host('Ada');
    await w.join(host, 'Bob');
    await w.start(host);
    await w.solve(host);
    const hand = [...host.boosterHand];
    await w.flush(21_000);
    host.tick(); // the game screen ticks every 500ms
    await w.flush(10);
    const e = w.bus.ofType('boosterChosen')[0];
    expect(e.payload.auto).toBe(true);
    expect(hand).toContain(e.payload.booster);
  });

  it('solo hands never include Mercy / X-Ray (no teammate cracking)', async () => {
    const w = makeWorld();
    for (let i = 0; i < 5; i++) {
      const host = await w.host('Ada');
      await w.join(host, 'Bob');
      await w.start(host);
      await w.solve(host);
      expect(host.boosterHand).not.toContain('mercy');
      expect(host.boosterHand).not.toContain('xray');
      await host.leaveRoom();
    }
  });
});

describe('new power-ups', () => {
  /** Ada + Cy on alpha, Bob + Dee on bravo. */
  async function fourPlayers() {
    const w = makeWorld();
    const ada = await w.host('Ada');
    const bob = await w.join(ada, 'Bob', 'bravo');
    const cy = await w.join(ada, 'Cy', 'alpha');
    const dee = await w.join(ada, 'Dee', 'bravo');
    await w.start(ada);
    return { w, ada, bob, cy, dee, all: [ada, bob, cy, dee] };
  }

  it('Freeze stops enemies guessing for 8s, then lets them go', async () => {
    const { w, ada, bob, cy } = await fourPlayers();
    await w.solve(ada);
    await w.play(ada, 'freeze');
    await w.flush(10);
    expect(bob.frozenUntil).toBeGreaterThan(bob.nowMs);
    expect(bob.canGuess).toBe(false);
    expect(await bob.submitGuess(w.wrongGuess(bob))).toBeNull();
    expect(cy.canGuess).toBe(true); // own team untouched
    expect(bob.notifications.some((n) => n.title === 'FROZEN!')).toBe(true);
    await w.flush(EFFECT_MS.freeze);
    bob.tick();
    expect(bob.canGuess).toBe(true);
    expect(await bob.submitGuess(w.wrongGuess(bob))).not.toBeNull();
  });

  it('Fog and Scramble hit enemy screens for a while', async () => {
    const { w, ada, bob, cy, dee } = await fourPlayers();
    await w.solve(ada);
    await w.play(ada, 'fog');
    await w.solve(cy);
    await w.play(cy, 'scramble');
    await w.flush(10);
    for (const c of [bob, dee]) {
      c.tick();
      expect(c.fogUntil).toBeGreaterThan(c.nowMs);
      expect(c.scrambleUntil).toBeGreaterThan(c.nowMs);
    }
    expect(ada.teamEffects('bravo')).toMatchObject({ fogged: true, scrambled: true, frozen: false });
    await w.flush(EFFECT_MS.scramble + 10);
    bob.tick();
    expect(bob.fogUntil).toBe(0);
    expect(bob.scrambleUntil).toBe(0);
  });

  it('Shield soaks the next attack and tells the defenders', async () => {
    const { w, ada, bob, dee, all } = await fourPlayers();
    await w.solve(bob);
    await w.play(bob, 'shield');
    await w.flush(10);
    expect(ada.teamEffects('bravo').shield).toBe(true);
    const before = dee.teamRemaining('bravo');
    await w.solve(ada);
    await w.play(ada, 'sabotage');
    await w.flush(10);
    expect(dee.teamRemaining('bravo')).toBe(before);
    expect(dee.notifications.some((n) => n.title === 'SHIELD BLOCKED IT!')).toBe(true);
    expect(dee.teamEffects('bravo').shield).toBe(false);
    poolsAgree(all);
  });

  it('Steal moves pool from the leading enemy team to yours, the same everywhere', async () => {
    const { w, ada, bob, cy, all } = await fourPlayers();
    const a0 = ada.teamRemaining('alpha');
    const b0 = ada.teamRemaining('bravo');
    await w.solve(ada);
    await w.play(ada, 'steal');
    await w.flush(10);
    const elapsed = a0 - ada.teamRemaining('alpha') + 45; // time keeps ticking
    expect(ada.teamRemaining('alpha')).toBe(a0 - elapsed + 45);
    expect(ada.teamRemaining('bravo')).toBe(b0 - elapsed - 45);
    expect(bob.notifications.some((n) => n.title === 'STOLEN!')).toBe(true);
    expect(cy.notifications.some((n) => n.title === 'HEIST!')).toBe(true);
    poolsAgree(all);
  });

  it('X-Ray reveals one real digit of a teammate’s code to them', async () => {
    const { w, ada, cy } = await fourPlayers();
    await w.solve(ada);
    await w.play(ada, 'xray', cy.localPlayerId);
    await w.flush(20);
    const reveal = cy.localBoard!.reveals[0];
    const m = /slot (\d+) is (\d)/.exec(reveal)!;
    expect(w.secretOf(cy)[Number(m[1]) - 1]).toBe(Number(m[2]));
    expect(cy.notifications.some((n) => n.title === 'X-RAY!')).toBe(true);
    // X-Ray reveals don't count as bought hints.
    expect(cy.localBoard!.hintsUsed).toEqual([]);
  });

  it('Double Down doubles the next teammate crack, once', async () => {
    const { w, ada, cy, bob, all } = await fourPlayers();
    await w.solve(ada);
    await w.play(ada, 'doubleDown');
    await w.flush(10);
    expect(cy.teamEffects('alpha').doubleDown).toBe(true);
    await w.solve(cy);
    expect(cy.localBoard!.roundScore).toBeGreaterThan(4000);
    expect(cy.notifications.some((n) => n.title === 'DOUBLE DOWN!')).toBe(true);
    await w.flush(10);
    for (const c of all) {
      expect(c.boards[cy.localPlayerId].roundScore).toBe(cy.localBoard!.roundScore);
      expect(c.teamEffects('alpha').doubleDown).toBe(false);
    }
    expect(bob.teamEffects('alpha').doubleDown).toBe(false);
  });

  it('attacks are counted for the Saboteur award', async () => {
    const { w, ada, bob, cy, dee, all } = await fourPlayers();
    await w.solve(ada);
    await w.play(ada, 'sabotage');
    await w.solve(cy);
    await w.play(cy, 'teamBoost');
    await w.solve(bob);
    await w.play(bob, 'fog');
    await w.solve(dee);
    await w.play(dee, 'freeze');
    await w.flush(50);
    for (const c of all) expect(c.phase).toBe('roundTransition');
    for (const c of all) {
      expect(c.players[ada.localPlayerId].stats.attacks).toBe(1);
      expect(c.players[cy.localPlayerId].stats.attacks).toBe(0);
    }
  });
});

describe('Relay', () => {
  it('teammates share one code, take turns, and crack it together', async () => {
    const w = makeWorld();
    const ada = await w.host('Ada', { variant: 'relay', rounds: 1 });
    const bob = await w.join(ada, 'Bob', 'bravo');
    const cy = await w.join(ada, 'Cy', 'alpha');
    await w.start(ada);
    expect(ada.kind).toBe('relay');
    expect(w.secretOf(ada)).toEqual(w.secretOf(cy));
    expect(w.secretOf(bob)).not.toBe(w.secretOf(ada));

    const first = ada.relayTurnId === ada.localPlayerId ? ada : cy;
    const second = first === ada ? cy : ada;
    expect(second.myTurn).toBe(false);
    expect(await second.submitGuess(w.wrongGuess(second))).toBeNull();
    await w.miss(first);
    expect(second.myTurn).toBe(true);
    expect(first.myTurn).toBe(false);
    // The team feed shows the teammate's guess.
    expect(second.feed.map((g) => g.by)).toEqual([first.localPlayerId]);

    await w.solve(second);
    await w.flush(20);
    expect(second.showBoosterModal).toBe(true);
    expect(second.boosterHand).not.toContain('difficultyUp');
    expect(second.boosterHand).not.toContain('mercy');
    expect(first.showBoosterModal).toBe(false);
    expect(first.localBoard!.status).toBe('solved');
    expect(first.localBoard!.assistedBy).toBe(second.localPlayerId);
    expect(first.localBoard!.roundScore).toBe(second.localBoard!.roundScore);
    expect(first.notifications.some((n) => n.title === 'YOUR TEAM CRACKED IT!')).toBe(true);
    expect(bob.boards[first.localPlayerId].status).toBe('solved');
    // Bob's team is untouched.
    expect(bob.localBoard!.status).toBe('cracking');

    await w.play(second, second.boosterHand.find((t) => !BOOSTERS[t].needsTeammate)!);
    await w.solve(bob);
    await w.play(bob, bob.boosterHand[0]);
    await w.flush(20);
    expect(ada.phase).toBe('finished');
  });
});

describe('Boss Vault', () => {
  it('the whole room cracks one giant code together', async () => {
    const w = makeWorld();
    const ada = await w.host('Ada', { variant: 'bossVault', rounds: 1 });
    const bob = await w.join(ada, 'Bob', 'bravo');
    const cy = await w.join(ada, 'Cy', 'alpha');
    await w.start(ada);
    expect(ada.kind).toBe('boss');
    expect(ada.localBoard!.codeLength).toBe(7);
    expect(w.secretOf(bob)).toEqual(w.secretOf(ada));
    expect(w.secretOf(cy)).toEqual(w.secretOf(ada));

    await w.miss(bob);
    expect(ada.feed.map((g) => g.by)).toEqual([bob.localPlayerId]); // shared clues

    await w.solve(cy);
    await w.flush(30);
    for (const c of [ada, bob, cy]) {
      expect(c.localBoard!.status).toBe('solved');
      expect(c.showBoosterModal).toBe(false);
    }
    expect(bob.notifications.some((n) => n.title === 'BOSS VAULT CRACKED!')).toBe(true);
    expect(ada.phase).toBe('finished');
    expect(bob.phase).toBe('finished');
  });

  it('turns off the sudden-death finale (it is co-op)', async () => {
    const w = makeWorld();
    const ada = await w.host('Ada', { variant: 'bossVault', suddenDeath: true });
    expect(ada.config.suddenDeath).toBe(false);
  });
});

describe('sudden-death finale', () => {
  it('the last round is a race on one shared code; first crack wins big', async () => {
    const w = makeWorld();
    const ada = await w.host('Ada', { rounds: 2, suddenDeath: true });
    const bob = await w.join(ada, 'Bob', 'bravo');
    const cy = await w.join(ada, 'Cy', 'alpha');
    await w.start(ada);
    expect(ada.kind).toBe('classic');
    for (const c of [ada, bob, cy]) {
      await w.solve(c);
      await w.play(c, c.boosterHand.find((t) => !BOOSTERS[t].needsTeammate)!, undefined);
    }
    await w.flush(20);
    expect(ada.phase).toBe('roundTransition');
    await ada.nextRound();
    await w.flush(4000);
    expect(ada.kind).toBe('suddenDeath');
    expect(w.secretOf(bob)).toEqual(w.secretOf(ada));
    for (const t of ada.activeTeams) expect(ada.teamRemaining(t.id)).toBeGreaterThanOrEqual(SUDDEN_DEATH.time - 1);

    await w.solve(bob);
    await w.flush(30);
    expect(bob.showBoosterModal).toBe(false);
    expect(bob.localBoard!.roundScore).toBeGreaterThanOrEqual(1000 + 500 + SUDDEN_DEATH.bonus);
    expect(ada.localBoard!.status).toBe('failed');
    expect(cy.localBoard!.status).toBe('failed');
    expect(ada.notifications.some((n) => n.title === 'BEATEN TO IT!')).toBe(true);
    expect(ada.phase).toBe('finished');
    expect(cy.phase).toBe('finished');
  });

  it('the host closes the round even if a loser never answers', async () => {
    const w = makeWorld();
    const ada = await w.host('Ada', { rounds: 1, suddenDeath: true });
    const bob = await w.join(ada, 'Bob', 'bravo');
    await w.start(ada);
    bob.transport.dropIncoming(100); // Bob hears nothing
    await w.solve(ada);
    await w.flush(6000);
    ada.tick();
    await w.flush(20);
    expect(ada.phase).toBe('finished');
  });
});

describe('Blitz', () => {
  it('every round starts on a fresh 1-minute clock', async () => {
    const w = makeWorld();
    const ada = await w.host('Ada', { variant: 'blitz', rounds: 2 });
    const bob = await w.join(ada, 'Bob');
    await w.start(ada);
    expect(ada.teamRemaining('alpha')).toBe(60);
    await w.flush(30_000);
    ada.tick();
    expect(ada.teamRemaining('alpha')).toBe(30);
    await w.solve(ada);
    const pickMs = ada.boosterDeadline! - ada.serverNow();
    expect(pickMs).toBeGreaterThan(9_900);
    expect(pickMs).toBeLessThanOrEqual(10_000);
    await w.play(ada, ada.boosterHand.find((t) => !BOOSTERS[t].needsTeammate)!);
    await w.solve(bob);
    await w.play(bob, bob.boosterHand.find((t) => !BOOSTERS[t].needsTeammate)!);
    await w.flush(20);
    await ada.nextRound();
    await w.flush(4000);
    expect(ada.teamRemaining('alpha')).toBe(60);
    expect(bob.teamRemaining('alpha')).toBe(60);
  });
});

describe('smarter hints', () => {
  it('get cheaper the longer you guess, and never repeat', async () => {
    const w = makeWorld();
    const ada = await w.host('Ada');
    const bob = await w.join(ada, 'Bob');
    await w.start(ada);
    for (let i = 0; i < 5; i++) await w.miss(ada);
    expect(ada.hintCost).toBe(36);
    const before = bob.teamRemaining('alpha');
    const h1 = await ada.buyHint();
    await w.flush(10);
    expect(bob.teamRemaining('alpha')).toBe(before - 36);
    const h2 = await ada.buyHint();
    expect(h1).not.toBe(h2);
    expect(w.server.calls.filter((c) => c.method === 'hint').map((c) => (c.args as { previous: string[] }).previous)).toEqual([
      [],
      [h1],
    ]);
  });
});

describe('rematch', () => {
  it('the host takes everyone back to the lobby with clean scores', async () => {
    const w = makeWorld();
    const ada = await w.host('Ada', { rounds: 1 });
    const bob = await w.join(ada, 'Bob');
    await w.start(ada);
    await w.solve(ada);
    await w.play(ada, ada.boosterHand.find((t) => !BOOSTERS[t].needsTeammate)!);
    await w.solve(bob);
    await w.play(bob, bob.boosterHand.find((t) => !BOOSTERS[t].needsTeammate)!);
    await w.flush(20);
    expect(bob.phase).toBe('finished');
    expect(bob.leaderboard.length).toBe(2);

    await bob.rematch(); // not the host: no-op
    expect(ada.phase).toBe('finished');

    await ada.rematch();
    await w.flush(20);
    for (const c of [ada, bob]) {
      expect(c.phase).toBe('lobby');
      expect(c.leaderboard).toEqual([]);
      expect(c.xpResult).toBeNull();
      for (const p of Object.values(c.players)) expect(p.totalScore).toBe(0);
    }
    expect(bob.players[bob.localPlayerId].teamId).toBe('bravo'); // same teams
    await w.start(ada);
    expect(bob.phase).toBe('playing');
    expect(bob.round).toBe(1);
  });
});

describe('TV mode', () => {
  it('a TV joins as a watcher: no team, no code, sees everything', async () => {
    const w = makeWorld();
    const ada = await w.host('Ada', { rounds: 1 });
    const bob = await w.join(ada, 'Bob');
    const tv = w.client();
    const p = tv.joinRoom('📺 TV', ada.roomCode, { spectator: true });
    await w.flush(10);
    await p;
    expect(ada.players[tv.localPlayerId].spectator).toBe(true);
    expect(ada.competitors).toHaveLength(2);
    expect(ada.spectators).toHaveLength(1);
    expect(tv.isTv).toBe(true);
    for (const t of Object.values(ada.teams)) expect(t.memberIds).not.toContain(tv.localPlayerId);

    await w.start(ada);
    expect(ada.boards[tv.localPlayerId]).toBeUndefined();
    expect(w.server.calls.filter((c) => c.method === 'createCode')).toHaveLength(2);
    expect(tv.phase).toBe('playing');

    await bob.sendEmote('🎉');
    await w.flush(10);
    expect(tv.emotes.map((e) => e.emoji)).toEqual(['🎉']);

    // The round ends without waiting on the TV.
    await w.solve(ada);
    await w.play(ada, ada.boosterHand.find((t) => !BOOSTERS[t].needsTeammate)!);
    await w.solve(bob);
    await w.play(bob, bob.boosterHand.find((t) => !BOOSTERS[t].needsTeammate)!);
    await w.flush(20);
    expect(tv.phase).toBe('finished');
    expect(tv.leaderboard.flatMap((r) => r.players.map((x) => x.playerId))).not.toContain(tv.localPlayerId);
    expect(tv.xpResult).toBeNull(); // TVs don't earn XP
  });

  it('if the host leaves, a player (not the TV) takes over', async () => {
    const w = makeWorld();
    const ada = await w.host('Ada', { rounds: 2 });
    const tv = w.client();
    const p = tv.joinRoom('📺 TV', ada.roomCode, { spectator: true });
    await w.flush(10);
    await p;
    // Whatever the ids, a real player is preferred over the TV.
    const bob = await w.join(ada, 'Bob');
    await w.start(ada);
    w.bus.kill(ada.localPlayerId);
    await w.flush(20);
    expect(bob.isHost).toBe(true);
    expect(tv.isHost).toBe(false);
  });
});

describe('awards & XP', () => {
  it('every client hands out the same awards; XP is banked once', async () => {
    const w = makeWorld();
    const ada = await w.host('Ada', { rounds: 1 });
    const bob = await w.join(ada, 'Bob');
    await w.start(ada);
    await w.miss(bob);
    await w.miss(bob);
    await w.solve(ada);
    await w.play(ada, 'sabotage');
    await w.solve(bob);
    await w.play(bob, 'teamBoost');
    await w.flush(20);
    expect(ada.phase).toBe('finished');
    const awards = (c: Client) => c.awards.map((a) => `${a.id}:${a.playerId}`).sort();
    expect(awards(ada)).toEqual(awards(bob));
    expect(ada.awards.find((a) => a.id === 'saboteur')?.playerId).toBe(ada.localPlayerId);
    expect(ada.awards.find((a) => a.id === 'sniper')?.playerId).toBe(ada.localPlayerId);
    expect(ada.awards.find((a) => a.id === 'turtle')?.playerId).toBe(bob.localPlayerId);
    expect(ada.xpResult?.gained).toBeGreaterThan(0);
    const xp = ada.xpResult;
    ada.awardXp();
    expect(ada.xpResult).toBe(xp);
  });
});
