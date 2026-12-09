/** UI for the new features: What's New, emotes, effects, modes, awards, profile, Daily Vault, TV. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mount, flushPromises } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import App from '@/App.vue';
import WhatsNewModal from '@/components/WhatsNewModal.vue';
import EmoteBar from '@/components/EmoteBar.vue';
import EmoteLayer from '@/components/EmoteLayer.vue';
import TeamScoreboard from '@/components/TeamScoreboard.vue';
import CodeInput from '@/components/CodeInput.vue';
import GuessHistory from '@/components/GuessHistory.vue';
import Leaderboard from '@/components/Leaderboard.vue';
import ProfileCard from '@/components/ProfileCard.vue';
import GameRoom from '@/views/GameRoom.vue';
import LobbyView from '@/views/LobbyView.vue';
import HomeView from '@/views/HomeView.vue';
import DailyView from '@/views/DailyView.vue';
import TvView from '@/views/TvView.vue';
import { useGameStore, defaultDeps } from '@/stores/gameStore';
import * as E from '@/game/engine';
import { DEFAULT_ROOM_CONFIG, emptyStats, type GuessResult, type Player, type TeamId } from '@/types/game';
import { loadProfile, saveProfile } from '@/services/profile';
import { FakeServer } from '../helpers/fakeServer';

const push = vi.fn();
vi.mock('vue-router', () => ({ useRouter: () => ({ push }), useRoute: () => ({ path: '/' }) }));
vi.mock('canvas-confetti', () => ({ default: vi.fn() }));
vi.mock('@/services/analytics', () => ({
  initAnalytics: vi.fn(),
  grantConsent: vi.fn(),
  identifyPlayer: vi.fn(),
  setTag: vi.fn(),
  trackEvent: vi.fn(),
}));

const stubs = { RouterLink: { template: '<a><slot /></a>' }, RouterView: { template: '<div />' } };

function player(id: string, teamId: TeamId, extra: Partial<Player> = {}): Player {
  return { id, name: id.toUpperCase(), teamId, isHost: false, connected: true, totalScore: 0, stats: emptyStats(), ...extra };
}

function playingStore() {
  const store = useGameStore();
  store.localPlayerId = 'me';
  store.roomCode = 'ROOM1';
  store.phase = 'playing';
  store.config = { ...DEFAULT_ROOM_CONFIG };
  store.players = {
    me: player('me', 'alpha', { isHost: true }),
    mate: player('mate', 'alpha'),
    rival: player('rival', 'bravo'),
  };
  store.teams = E.makeTeams(2);
  E.rebuildMembers(store.teams, store.players);
  store.boards = { me: E.emptyBoard('me', 4), mate: E.emptyBoard('mate', 4), rival: E.emptyBoard('rival', 4) };
  store.teamPools = { alpha: 600, bravo: 600 };
  store.roundStartedAt = Date.now() - 5000;
  store.nowMs = Date.now();
  return store;
}

function guess(correct: number, present: number, extra: Partial<GuessResult> = {}): GuessResult {
  return {
    guess: [1, 2, 3, 4],
    feedback: ['correct', 'present', 'absent', 'absent'],
    correctCount: correct,
    presentCount: present,
    lockedPositions: [],
    solved: false,
    attemptNumber: 1,
    ...extra,
  };
}

beforeEach(() => {
  setActivePinia(createPinia());
  push.mockReset();
  localStorage.clear();
  sessionStorage.clear();
});
afterEach(() => {
  document.body.innerHTML = '';
});

describe("What's New", () => {
  it('the header has a button next to How to play, with a NEW badge until opened', async () => {
    const store = useGameStore();
    store.chatDisabled = true;
    const w = mount(App, { global: { stubs } });
    const header = w.find('header');
    const buttons = header.findAll('button');
    const help = buttons.findIndex((b) => b.text().includes('How to play'));
    const news = buttons.findIndex((b) => b.text().includes("What's new"));
    expect(help).toBeGreaterThanOrEqual(0);
    expect(news).toBe(help + 1); // right next to it
    expect(buttons[news].text()).toContain('NEW');
    await buttons[news].trigger('click');
    await flushPromises();
    expect(w.text()).toContain('Patch notes');
    expect(w.find('header').text()).not.toContain('NEW');
    w.unmount();
  });

  it('lists every new feature and power-up', () => {
    const w = mount(WhatsNewModal, { props: { open: true } });
    const text = w.text();
    for (const s of [
      'Power-up draft',
      'Freeze',
      'Shield',
      'Steal',
      'Fog',
      'Keypad Scramble',
      'X-Ray',
      'Double Down',
      'Live rival progress',
      'Emote taunts',
      'Streaks',
      'End-of-game awards',
      'Rematch',
      'Smarter hints',
      'Relay',
      'Boss Vault',
      'Blitz',
      'Sudden-death finale',
      'Daily Vault',
      'TV mode',
      'XP & levels',
      'Tile skins',
      'Share your result',
    ]) {
      expect(text).toContain(s);
    }
  });

  it('closes with the button and with Escape', async () => {
    const w = mount(WhatsNewModal, { props: { open: true } });
    await w.findAll('button').find((b) => b.text().includes("Let's play"))!.trigger('click');
    expect(w.emitted('close')).toHaveLength(1);
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(w.emitted('close')).toHaveLength(2);
  });
});

describe('emotes UI', () => {
  it('the bar sends the tapped emote', async () => {
    const store = playingStore();
    const spy = vi.spyOn(store, 'sendEmote').mockResolvedValue();
    const w = mount(EmoteBar);
    expect(w.findAll('button')).toHaveLength(8);
    await w.find('button[aria-label="React 🔥"]').trigger('click');
    expect(spy).toHaveBeenCalledWith('🔥');
  });

  it('the layer shows flying emotes with the sender’s name', () => {
    const store = playingStore();
    store.emotes = [{ id: '1', playerId: 'rival', emoji: '😈', x: 40 }];
    const w = mount(EmoteLayer);
    expect(w.text()).toContain('😈');
    expect(w.text()).toContain('RIVAL');
  });
});

describe('scoreboard extras', () => {
  it('shows live progress, fire and team effects', () => {
    const store = playingStore();
    Object.assign(store.boards.rival, { bestCorrect: 3, attemptsUsed: 5, streak: 2 });
    store.effects = {
      s: { id: 's', kind: 'shield', teamId: 'alpha', actorId: 'me' },
      f: { id: 'f', kind: 'freeze', teamId: 'bravo', actorId: 'me', until: store.nowMs + 5000 },
    };
    const w = mount(TeamScoreboard);
    expect(w.text()).toContain('3/4');
    expect(w.text()).toContain('5g');
    expect(w.text()).toContain('🔥');
    expect(w.find('[title="Shield up"]').exists()).toBe(true);
    expect(w.find('[title="Frozen"]').exists()).toBe(true);
    // One digit away: the bar goes red.
    expect(w.html()).toContain('bg-arcade-red');
  });

  it('marks whose turn it is in Relay', () => {
    const store = playingStore();
    store.config.variant = 'relay';
    const w = mount(TeamScoreboard);
    expect(w.text()).toContain('TURN');
  });
});

describe('effects on the code input & history', () => {
  it('Scramble shuffles the keypad and remaps typed keys', async () => {
    const w = mount(CodeInput, {
      props: { length: 4, lockedPositions: [], lockedValues: {}, disabled: false, scrambleSeed: 'abc' },
      attachTo: document.body,
    });
    expect(w.text()).toContain('SCRAMBLED');
    const keys = w.findAll('[aria-label="Keypad"] button').map((b) => Number(b.text()));
    expect([...keys].sort()).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(keys).not.toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 0]);
    const inputs = w.findAll('input');
    for (const el of inputs) await el.trigger('keydown', { key: '1' });
    await inputs[3].trigger('keydown', { key: 'Enter' });
    // Every '1' was remapped to the same other digit... which makes all four
    // identical, so it isn't submitted.
    expect(w.text()).toContain('mix it up');
    w.unmount();
  });

  it('on fire tiles glow', () => {
    const w = mount(CodeInput, { props: { length: 4, lockedPositions: [], lockedValues: {}, disabled: false, onFire: true } });
    expect(w.html()).toContain('tile-fire');
    expect(w.text()).toContain('ON FIRE');
  });

  it('Fog blurs the guess list; shared feeds show who guessed', () => {
    const store = playingStore();
    const w = mount(GuessHistory, {
      props: { history: [{ ...guess(1, 1), by: 'mate' }], fogged: true, shared: 'team' },
    });
    expect(w.text()).toContain('FOGGED');
    expect(w.text()).toContain('Team guesses');
    expect(w.text()).toContain('your team sees this');
    expect(store).toBeDefined();
  });

  it('Daily-style full feedback colours every slot', () => {
    playingStore();
    const w = mount(GuessHistory, { props: { history: [guess(1, 1)], revealAll: true } });
    expect(w.html()).toContain('tile-correct');
    expect(w.html()).toContain('tile-present');
  });
});

describe('GameRoom extras', () => {
  it('shows a frozen overlay with a countdown', () => {
    const store = playingStore();
    store.effects = { f: { id: 'f', kind: 'freeze', teamId: 'alpha', actorId: 'rival', until: store.nowMs + 6000 } };
    const w = mount(GameRoom, { global: { stubs } });
    expect(w.text()).toContain('FROZEN 6s');
    expect(store.canGuess).toBe(false);
  });

  it('Relay shows whose turn it is', () => {
    const store = playingStore();
    store.config.variant = 'relay';
    const w = mount(GameRoom, { global: { stubs } });
    expect(w.text()).toContain('RELAY');
    expect(w.text()).toMatch(/YOUR TURN|’s turn/);
  });

  it('sudden death and boss rounds are labelled', async () => {
    const store = playingStore();
    store.config = { ...store.config, suddenDeath: true, rounds: 1 };
    const w = mount(GameRoom, { global: { stubs } });
    expect(w.text()).toContain('SUDDEN DEATH');
    store.config.variant = 'bossVault';
    await flushPromises();
    expect(w.text()).toContain('BOSS VAULT');
  });

  it('shows X-Ray reveals and the stuck discount on hints', () => {
    const store = playingStore();
    store.boards.me.reveals = ['X-Ray: slot 2 is 7.'];
    store.boards.me.attemptsUsed = 5;
    const w = mount(GameRoom, { global: { stubs } });
    expect(w.text()).toContain('X-Ray: slot 2 is 7.');
    expect(w.text()).toContain('Buy · −36s');
    expect(w.text()).toContain('40% off');
  });

  it('round transition previews a sudden-death finale', () => {
    const store = playingStore();
    store.phase = 'roundTransition';
    store.config = { ...store.config, suddenDeath: true, rounds: 2 };
    const w = mount(GameRoom, { global: { stubs } });
    expect(w.text()).toContain('NEXT UP');
    expect(w.text()).toContain('SUDDEN DEATH');
  });

  it('sends TV screens to the TV view', () => {
    const store = playingStore();
    store.players.me.spectator = true;
    mount(GameRoom, { global: { stubs } });
    expect(push).toHaveBeenCalledWith('/tv');
  });
});

describe('podium extras', () => {
  function finishedStore(host = true) {
    const store = playingStore();
    store.players.me.isHost = host;
    store.players.me.stats = { ...emptyStats(), attacks: 3, roundsSolved: 1, fastestSolve: 2, totalTries: 4 };
    store.phase = 'finished';
    store.roundFolded = true;
    store.leaderboard = E.buildLeaderboard(store);
    return store;
  }

  it('shows awards and XP', () => {
    const store = finishedStore();
    store.xpResult = { gained: 175, levelBefore: 1, levelAfter: 2, unlocked: ['neon'], breakdown: [{ label: 'Game played', xp: 50 }] };
    const w = mount(Leaderboard, { global: { stubs } });
    expect(w.text()).toContain('Awards');
    expect(w.text()).toContain('Saboteur');
    expect(w.text()).toContain('Sniper');
    expect(w.text()).toContain('+175 XP');
    expect(w.text()).toContain('LEVEL UP');
    expect(w.text()).toContain('Neon');
  });

  it('the host gets a Rematch button; guests wait for it', async () => {
    const store = finishedStore();
    const spy = vi.spyOn(store, 'rematch').mockResolvedValue();
    const w = mount(Leaderboard, { global: { stubs } });
    await w.findAll('button').find((b) => b.text().includes('Rematch'))!.trigger('click');
    expect(spy).toHaveBeenCalled();
    setActivePinia(createPinia());
    finishedStore(false);
    const g = mount(Leaderboard, { global: { stubs } });
    expect(g.findAll('button').some((b) => b.text().includes('Rematch'))).toBe(false);
    expect(g.text()).toContain('host can start a rematch');
  });

  it('Share result falls back to copying the text', async () => {
    finishedStore();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    const w = mount(Leaderboard, { global: { stubs } });
    await w.findAll('button').find((b) => b.text().includes('Share result'))!.trigger('click');
    await flushPromises();
    expect(writeText).toHaveBeenCalledWith(expect.stringContaining('MAUIPOWERUP'));
    expect(w.text()).toMatch(/copied|saved/i);
  });
});

describe('lobby & home extras', () => {
  it('the host picks a game type and the sudden-death finale', async () => {
    const store = playingStore();
    store.phase = 'lobby';
    const cfg = vi.spyOn(store, 'updateConfig').mockResolvedValue();
    const w = mount(LobbyView, { global: { stubs } });
    await w.findAll('button').find((b) => b.text().includes('Relay'))!.trigger('click');
    expect(cfg).toHaveBeenLastCalledWith(expect.objectContaining({ variant: 'relay' }));
    const sd = w.findAll('input[type="checkbox"]').find((i) => i.element.closest('label')?.textContent?.includes('Sudden-death'))!;
    await sd.setValue(true);
    expect(cfg).toHaveBeenLastCalledWith(expect.objectContaining({ suddenDeath: true }));
    await w.findAll('button').find((b) => b.text().includes('Blitz'))!.trigger('click');
    expect(cfg).toHaveBeenLastCalledWith(expect.objectContaining({ variant: 'blitz' }));
  });

  it('home has the TV tab, the Daily Vault and your profile', async () => {
    const store = useGameStore();
    const join = vi.spyOn(store, 'joinRoom').mockResolvedValue();
    const w = mount(HomeView, { global: { stubs } });
    expect(w.text()).toContain('Daily Vault');
    expect(w.text()).toContain('Tile skin');
    await w.findAll('button').find((b) => b.text().includes('TV'))!.trigger('click');
    expect(w.find('#player-name').exists()).toBe(false);
    await w.find('#room-code').setValue('abcde');
    await w.findAll('button').find((b) => b.text().includes('Watch on this screen'))!.trigger('click');
    await flushPromises();
    expect(join).toHaveBeenCalledWith('📺 TV', 'ABCDE', { spectator: true });
    expect(push).toHaveBeenCalledWith('/tv');
  });

  it('the profile card shows level and only lets you pick unlocked skins', async () => {
    const p = loadProfile();
    p.xp = 150;
    p.name = 'Ada';
    saveProfile(p);
    const w = mount(ProfileCard);
    expect(w.text()).toContain('Ada');
    expect(w.text()).toContain('150 XP');
    const neon = w.findAll('button').find((b) => b.text().includes('Neon'))!;
    const gold = w.findAll('button').find((b) => b.text().includes('Lv 6'))!;
    expect(gold.attributes('disabled')).toBeDefined();
    await neon.trigger('click');
    expect(loadProfile().skin).toBe('neon');
  });
});

describe('Daily Vault view', () => {
  beforeEach(() => {
    const store = useGameStore();
    store.deps = defaultDeps({ api: new FakeServer().api, sound: { play: () => undefined } });
  });

  it('plays a full day: guess, crack, post a score, see the board', async () => {
    const w = mount(DailyView, { global: { stubs }, attachTo: document.body });
    await flushPromises();
    expect(w.text()).toContain('DAILY VAULT');
    expect(w.findAll('input[inputmode="numeric"]')).toHaveLength(5);

    const store = (globalThis as Record<string, unknown>).__fakeRedis as Map<string, unknown>;
    const typeAndSend = async (digits: number[]) => {
      const inputs = w.findAll('input[inputmode="numeric"]');
      for (const [i, d] of digits.entries()) await inputs[i].trigger('keydown', { key: String(d) });
      await inputs[4].trigger('keydown', { key: 'Enter' });
      await flushPromises();
    };
    await typeAndSend([0, 1, 2, 3, 4]);
    expect(w.text()).toContain('1 guesses');
    const date = new Date().toISOString().slice(0, 10);
    const code = JSON.parse(store.get(`cb:daily:${date}:code`) as string) as number[];
    await typeAndSend(code);
    expect(w.text()).toContain('VAULT CRACKED!');
    expect(w.text()).toContain('+70 XP'); // 40 + 30 for 5 or fewer
    expect(w.text()).toContain('🟩🟩🟩🟩🟩');

    await w.find('#daily-name').setValue('Ada');
    await w.findAll('button').find((b) => b.text() === 'Post')!.trigger('click');
    await flushPromises();
    expect(w.text()).toContain('Today\'s top crackers');
    expect(w.find('ol').text()).toContain('Ada');
    expect(w.text()).toContain('1 cracker today');
    w.unmount();

    // Coming back the same day remembers the run.
    const again = mount(DailyView, { global: { stubs } });
    await flushPromises();
    expect(again.text()).toContain('VAULT CRACKED!');
  });
});

describe('TV view', () => {
  it('shows every team big, with the room code to join', () => {
    const store = playingStore();
    store.players.tv = player('tv', 'alpha', { spectator: true });
    store.localPlayerId = 'tv';
    E.rebuildMembers(store.teams, store.players);
    store.boards.rival.bestCorrect = 2;
    const w = mount(TvView, { global: { stubs } });
    expect(w.text()).toContain('TV MODE');
    expect(w.text()).toContain('ROOM1');
    expect(w.text()).toContain('Neon Foxes');
    expect(w.text()).toContain('Pink Krakens');
    expect(w.text()).toContain('RIVAL');
    expect(w.text()).not.toContain('TV\n'); // the TV isn't listed as a player
    w.unmount();
  });

  it('shows the lobby call to join', () => {
    const store = playingStore();
    store.phase = 'lobby';
    const w = mount(TvView, { global: { stubs } });
    expect(w.text()).toContain('GET IN HERE');
    w.unmount();
  });
});
