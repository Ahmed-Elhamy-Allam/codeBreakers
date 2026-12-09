import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mount, flushPromises } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { nextTick } from 'vue';
import CodeInput from '@/components/CodeInput.vue';
import BoosterModal from '@/components/BoosterModal.vue';
import PoolMeter from '@/components/PoolMeter.vue';
import CountdownOverlay from '@/components/CountdownOverlay.vue';
import TeamScoreboard from '@/components/TeamScoreboard.vue';
import GuessHistory from '@/components/GuessHistory.vue';
import NotificationCenter from '@/components/NotificationCenter.vue';
import Leaderboard from '@/components/Leaderboard.vue';
import { useGameStore } from '@/stores/gameStore';
import * as E from '@/game/engine';
import { DEFAULT_ROOM_CONFIG, emptyStats, type Player, type TeamId } from '@/types/game';

vi.mock('canvas-confetti', () => ({ default: vi.fn() }));
vi.mock('vue-router', () => ({ useRouter: () => ({ push: vi.fn() }) }));

function player(id: string, teamId: TeamId, extra: Partial<Player> = {}): Player {
  return { id, name: id.toUpperCase(), teamId, isHost: false, connected: true, totalScore: 0, stats: emptyStats(), ...extra };
}

/** A store in the middle of a round: me (alpha) + mate (alpha) + rival (bravo). */
function playingStore() {
  setActivePinia(createPinia());
  const store = useGameStore();
  store.localPlayerId = 'me';
  store.roomCode = 'ROOM1';
  store.phase = 'playing';
  store.config = { ...DEFAULT_ROOM_CONFIG };
  store.players = { me: player('me', 'alpha', { isHost: true }), mate: player('mate', 'alpha'), rival: player('rival', 'bravo') };
  store.teams = E.makeTeams(2);
  E.rebuildMembers(store.teams, store.players);
  store.boards = { me: E.emptyBoard('me', 4), mate: E.emptyBoard('mate', 4), rival: E.emptyBoard('rival', 4) };
  store.teamPools = { alpha: 600, bravo: 600 };
  store.roundStartedAt = Date.now() - 1000;
  store.nowMs = Date.now();
  return store;
}

function mountInput(props: Partial<InstanceType<typeof CodeInput>['$props']> = {}) {
  return mount(CodeInput, {
    props: { length: 4, lockedPositions: [], lockedValues: {}, disabled: false, ...props },
    attachTo: document.body,
  });
}

const press = (el: { trigger: (e: string, o: object) => Promise<void> }, key: string) => el.trigger('keydown', { key });

afterEach(() => {
  document.body.innerHTML = '';
  vi.useRealTimers();
});

describe('CodeInput', () => {
  it('typing digits fills slots in order and Enter submits', async () => {
    const w = mountInput();
    const inputs = w.findAll('input');
    await press(inputs[0], '1');
    await press(inputs[1], '2');
    await press(inputs[2], '3');
    await press(inputs[3], '4');
    await press(inputs[3], 'Enter');
    expect(w.emitted('submit')?.[0]).toEqual([[1, 2, 3, 4]]);
  });

  it('typing moves focus to the next slot immediately', async () => {
    const w = mountInput();
    const inputs = w.findAll('input');
    (inputs[0].element as HTMLInputElement).focus();
    await press(inputs[0], '7');
    expect(document.activeElement).toBe(inputs[1].element);
  });

  it('a digit typed into a filled slot replaces it', async () => {
    const w = mountInput();
    const inputs = w.findAll('input');
    await press(inputs[0], '1');
    await press(inputs[0], '9');
    expect((w.vm.digits as (number | null)[])[0]).toBe(9);
  });

  it('blocks all-identical guesses with a warning', async () => {
    const w = mountInput();
    for (const i of w.findAll('input')) await press(i, '7');
    expect(w.text()).toContain('mix it up');
    await press(w.findAll('input')[3], 'Enter');
    expect(w.emitted('submit')).toBeUndefined();
  });

  it('locked slots keep their digit and cannot be edited', async () => {
    const w = mountInput({ lockedPositions: [1], lockedValues: { 1: 5 } });
    const inputs = w.findAll('input');
    expect((inputs[1].element as HTMLInputElement).disabled).toBe(true);
    expect((inputs[1].element as HTMLInputElement).value).toBe('5');
    await press(inputs[0], '1');
    // Skips the locked slot.
    await press(inputs[2], '3');
    await press(inputs[3], '4');
    await press(inputs[3], 'Enter');
    expect(w.emitted('submit')?.[0]).toEqual([[1, 5, 3, 4]]);
  });

  it('a "locked" slot whose digit is unknown stays editable (no dead end after rejoin)', () => {
    const w = mountInput({ lockedPositions: [0], lockedValues: {} });
    expect((w.findAll('input')[0].element as HTMLInputElement).disabled).toBe(false);
  });

  it('keeps typed digits when a booster resizes the code', async () => {
    const w = mountInput();
    const inputs = w.findAll('input');
    await press(inputs[0], '1');
    await press(inputs[1], '2');
    await w.setProps({ length: 5 });
    expect(w.findAll('input')).toHaveLength(5);
    expect(w.vm.digits).toEqual([1, 2, null, null, null]);
    await w.setProps({ length: 3 });
    expect(w.vm.digits).toEqual([1, 2, null]);
  });

  it('the on-screen keypad and delete key work', async () => {
    const w = mountInput({ length: 3 });
    const keys = w.findAll('[aria-label="Keypad"] button');
    await keys[0].trigger('click'); // 1
    await keys[1].trigger('click'); // 2
    await keys[9].trigger('click'); // 0
    expect(w.vm.digits).toEqual([1, 2, 0]);
    await w.find('[aria-label="Delete"]').trigger('click');
    expect(w.vm.digits).toEqual([1, 2, null]);
  });

  it('Backspace on an empty slot clears the previous one', async () => {
    const w = mountInput();
    const inputs = w.findAll('input');
    await press(inputs[0], '1');
    await press(inputs[1], 'Backspace');
    expect(w.vm.digits[0]).toBe(null);
  });

  it('arrow keys cycle digits', async () => {
    const w = mountInput();
    const i0 = w.findAll('input')[0];
    await press(i0, 'ArrowUp');
    expect(w.vm.digits[0]).toBe(0);
    await press(i0, 'ArrowDown');
    expect(w.vm.digits[0]).toBe(9);
  });

  it('does not submit while disabled or busy', async () => {
    const w = mountInput({ busy: true });
    for (const [i, el] of w.findAll('input').entries()) await press(el, String(i + 1));
    await press(w.findAll('input')[3], 'Enter');
    expect(w.emitted('submit')).toBeUndefined();
    expect(w.text()).toContain('Checking');
  });

  it('reset() clears typed digits but keeps locks', async () => {
    const w = mountInput({ lockedPositions: [2], lockedValues: { 2: 8 } });
    await press(w.findAll('input')[0], '1');
    (w.vm as unknown as { reset: () => void }).reset();
    await nextTick();
    expect(w.vm.digits).toEqual([null, null, 8, null]);
  });
});

describe('BoosterModal', () => {
  beforeEach(() => {
    const store = playingStore();
    Object.assign(store.boards.me, { status: 'solved', boosterPending: true, solvedAt: Date.now() });
    store.showBoosterModal = true;
    store.boosterDeadline = store.nowMs + 20_000;
    store.boosterHand = ['sabotage', 'mercy', 'xray'];
  });

  it('deals the hand as cards with rarity and a countdown', () => {
    const w = mount(BoosterModal);
    const cards = w.findAll('button[aria-label]');
    expect(cards).toHaveLength(3);
    expect(w.text()).toContain('POWER-UP!');
    expect(w.text()).toMatch(/20s/);
    expect(w.text()).toContain('COMMON');
    expect(w.text()).toContain('RARE');
    expect(w.text()).toContain('EPIC');
    expect(w.text()).toContain('You drew 3 cards');
  });

  it('only shows the cards that were dealt', () => {
    const store = useGameStore();
    store.boosterHand = ['freeze', 'shield', 'doubleDown'];
    const w = mount(BoosterModal);
    expect(w.find('button[aria-label^="Freeze"]').exists()).toBe(true);
    expect(w.find('button[aria-label^="Shield"]').exists()).toBe(true);
    expect(w.find('button[aria-label^="Double Down"]').exists()).toBe(true);
    expect(w.find('button[aria-label^="Sabotage"]').exists()).toBe(false);
  });

  it('X-Ray asks which teammate to scan', async () => {
    const store = useGameStore();
    const spy = vi.spyOn(store, 'chooseBooster').mockResolvedValue();
    const w = mount(BoosterModal);
    await w.find('button[aria-label^="X-Ray"]').trigger('click');
    expect(spy).not.toHaveBeenCalled();
    expect(w.text()).toContain('Which teammate gets the X-Ray?');
    await w.findAll('button').find((b) => b.text().includes('Send X-Ray'))!.trigger('click');
    expect(spy).toHaveBeenCalledWith('xray', 'mate');
  });

  it('the pick timer is 10s in Blitz', () => {
    const store = useGameStore();
    store.config.variant = 'blitz';
    store.boosterDeadline = null;
    const w = mount(BoosterModal);
    expect(w.text()).toMatch(/10s/);
  });

  it('picking a power-up calls the store', async () => {
    const store = useGameStore();
    const spy = vi.spyOn(store, 'chooseBooster').mockResolvedValue();
    const w = mount(BoosterModal);
    await w.find('button[aria-label^="Sabotage"]').trigger('click');
    expect(spy).toHaveBeenCalledWith('sabotage', undefined);
  });

  it('Mercy asks for a cracking teammate', async () => {
    const store = useGameStore();
    const spy = vi.spyOn(store, 'chooseBooster').mockResolvedValue();
    const w = mount(BoosterModal);
    await w.find('button[aria-label^="Mercy"]').trigger('click');
    expect(spy).not.toHaveBeenCalled();
    expect(w.text()).toContain('Which teammate gets the Mercy?');
    await w.findAll('button').find((b) => b.text().includes('MATE'))!.trigger('click');
    await w.findAll('button').find((b) => b.text().includes('Send Mercy'))!.trigger('click');
    expect(spy).toHaveBeenCalledWith('mercy', 'mate');
  });

  it('Mercy is disabled when no teammate is still cracking', () => {
    const store = useGameStore();
    store.boards.mate.status = 'solved';
    const w = mount(BoosterModal);
    expect(w.find('button[aria-label^="Mercy"]').attributes('disabled')).toBeDefined();
    expect(w.text()).toContain('No teammate still cracking');
  });
});

describe('PoolMeter', () => {
  it('shows the team clock as m:ss', () => {
    const store = playingStore();
    store.nowMs = store.roundStartedAt! + 75_000;
    const w = mount(PoolMeter);
    expect(w.text()).toContain('8:45');
  });

  it('shows tries in tries mode and warns when low', () => {
    const store = playingStore();
    store.config.mode = 'tries';
    store.teamPools = { alpha: 2, bravo: 30 };
    const w = mount(PoolMeter);
    expect(w.text()).toContain('2');
    expect(w.html()).toContain('text-arcade-red');
  });
});

describe('CountdownOverlay', () => {
  it('shows the round, then 3-2-1, then disappears', async () => {
    const store = playingStore();
    store.roundStartedAt = store.nowMs + 3400;
    const w = mount(CountdownOverlay);
    expect(w.find('.animate-slam').text()).toBe('ROUND 1');
    store.nowMs += 1000;
    await nextTick();
    expect(w.find('.animate-slam').text()).toBe('3');
    store.nowMs += 2500;
    await nextTick();
    await flushPromises();
    expect(w.text()).not.toContain('Get ready');
  });
});

describe('TeamScoreboard', () => {
  it('orders teams by live score and shows player status', () => {
    const store = playingStore();
    Object.assign(store.boards.rival, { status: 'solved', roundScore: 1500 });
    store.boards.mate.status = 'failed';
    const w = mount(TeamScoreboard);
    const text = w.text();
    expect(text.indexOf('Pink Krakens')).toBeLessThan(text.indexOf('Neon Foxes'));
    expect(text).toContain('1500');
    expect(text).toContain('cracked');
    expect(text).toContain('out');
  });
});

describe('GuessHistory', () => {
  it('shows an empty state, then rows with clue counts', async () => {
    playingStore();
    const w = mount(GuessHistory, { props: { history: [] } });
    expect(w.text()).toContain('Blank slate');
    await w.setProps({
      history: [
        { guess: [1, 2, 3, 4], feedback: ['absent', 'absent', 'absent', 'absent'], correctCount: 1, presentCount: 2, lockedPositions: [], solved: false, attemptNumber: 1 },
      ],
    });
    expect(w.text()).toContain('#1');
    expect(w.text()).toContain('🎯 1');
    expect(w.text()).toContain('🔄 2');
  });
});

describe('NotificationCenter', () => {
  it('renders banners and toasts; banners never block clicks', async () => {
    const store = playingStore();
    store.pushNotification({ kind: 'sabotage', title: 'SABOTAGED!', message: 'ouch', icon: '💣', color: 'red', banner: true });
    store.pushNotification({ kind: 'hint', title: 'HINT', message: 'sum is 9', icon: '🧩', color: 'yellow', banner: false });
    const w = mount(NotificationCenter);
    await nextTick();
    expect(w.text()).toContain('SABOTAGED!');
    expect(w.text()).toContain('sum is 9');
    expect(w.find('[aria-live="polite"]').classes()).toContain('pointer-events-none');
  });

  it('notifications expire on their own', async () => {
    vi.useFakeTimers();
    const store = playingStore();
    store.pushNotification({ kind: 'info', title: 'X', message: 'y', icon: 'i', color: 'cyan', banner: false });
    vi.advanceTimersByTime(3500);
    expect(store.notifications).toHaveLength(0);
  });
});

describe('Leaderboard', () => {
  it('shows a podium and VICTORY for the winning team', () => {
    const store = playingStore();
    store.phase = 'finished';
    store.leaderboard = [
      { teamId: 'alpha', teamName: 'Neon Foxes', score: 3000, totalTimeConsumed: 90, totalTries: 5, rank: 1, players: [{ playerId: 'me', name: 'ME', isHost: true, score: 3000, totalTries: 5, totalSolveTime: 90, roundsSolved: 3, hintsUsed: 1 }] },
      { teamId: 'bravo', teamName: 'Pink Krakens', score: 1000, totalTimeConsumed: 0, totalTries: 9, rank: 2, players: [] },
    ];
    const w = mount(Leaderboard);
    expect(w.text()).toContain('VICTORY!');
    expect(w.text()).toContain('Neon Foxes');
    expect(w.text()).toContain('1m 30s');
  });

  it('says GAME OVER for the losing team', () => {
    const store = playingStore();
    store.leaderboard = [
      { teamId: 'bravo', teamName: 'Pink Krakens', score: 3000, totalTimeConsumed: 0, totalTries: 0, rank: 1, players: [] },
      { teamId: 'alpha', teamName: 'Neon Foxes', score: 0, totalTimeConsumed: 0, totalTries: 0, rank: 2, players: [] },
    ];
    expect(mount(Leaderboard).text()).toContain('GAME OVER');
  });
});
