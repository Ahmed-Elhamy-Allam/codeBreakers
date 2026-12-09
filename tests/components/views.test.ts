import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mount, flushPromises } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import HomeView from '@/views/HomeView.vue';
import LobbyView from '@/views/LobbyView.vue';
import GameRoom from '@/views/GameRoom.vue';
import HowToPlayModal from '@/components/HowToPlayModal.vue';
import ChatPanel from '@/components/ChatPanel.vue';
import SoundToggle from '@/components/SoundToggle.vue';
import { useGameStore } from '@/stores/gameStore';
import * as E from '@/game/engine';
import { DEFAULT_ROOM_CONFIG, emptyStats, type Player, type TeamId } from '@/types/game';
import { saveSession } from '@/services/session';

const push = vi.fn();
vi.mock('vue-router', () => ({ useRouter: () => ({ push }) }));
vi.mock('canvas-confetti', () => ({ default: vi.fn() }));

const stubs = { RouterLink: { template: '<a><slot /></a>' } };

function player(id: string, teamId: TeamId, extra: Partial<Player> = {}): Player {
  return { id, name: id.toUpperCase(), teamId, isHost: false, connected: true, totalScore: 0, stats: emptyStats(), ...extra };
}

function roomStore(phase: 'lobby' | 'playing' | 'roundTransition' | 'finished', host = true) {
  const store = useGameStore();
  store.localPlayerId = 'me';
  store.roomCode = 'ROOM1';
  store.phase = phase;
  store.config = { ...DEFAULT_ROOM_CONFIG };
  store.players = { me: player('me', 'alpha', { isHost: host }), rival: player('rival', 'bravo', { isHost: !host }) };
  store.teams = E.makeTeams(2);
  E.rebuildMembers(store.teams, store.players);
  if (phase !== 'lobby') {
    store.boards = { me: E.emptyBoard('me', 4), rival: E.emptyBoard('rival', 4) };
    store.teamPools = { alpha: 600, bravo: 600 };
    store.roundStartedAt = Date.now() - 5000;
    store.nowMs = Date.now();
  }
  return store;
}

beforeEach(() => {
  setActivePinia(createPinia());
  push.mockReset();
  sessionStorage.clear();
});
afterEach(() => {
  document.body.innerHTML = '';
});

describe('HomeView', () => {
  it('asks for a name before hosting', async () => {
    const w = mount(HomeView, { global: { stubs } });
    await w.findAll('button').find((b) => b.text().includes('Create room'))!.trigger('click');
    expect(w.text()).toContain('Pick a player name first');
  });

  it('hosts a room and goes to the lobby', async () => {
    const store = useGameStore();
    const spy = vi.spyOn(store, 'hostRoom').mockResolvedValue('ABCDE');
    const w = mount(HomeView, { global: { stubs } });
    await w.find('#player-name').setValue('Ada');
    await w.findAll('button').find((b) => b.text().includes('Create room'))!.trigger('click');
    await flushPromises();
    expect(spy).toHaveBeenCalledWith('Ada', expect.objectContaining({ mode: 'time' }));
    expect(push).toHaveBeenCalledWith('/lobby');
  });

  it('validates and uppercases the room code when joining', async () => {
    const store = useGameStore();
    const spy = vi.spyOn(store, 'joinRoom').mockResolvedValue();
    const w = mount(HomeView, { global: { stubs } });
    await w.find('[role="tab"]:nth-child(2)').trigger('click');
    await w.find('#player-name').setValue('Bob');
    await w.find('#room-code').setValue('ab');
    await w.findAll('button').find((b) => b.text().includes('Join room'))!.trigger('click');
    expect(w.text()).toContain('5 characters');
    await w.find('#room-code').setValue('abcde');
    await w.findAll('button').find((b) => b.text().includes('Join room'))!.trigger('click');
    await flushPromises();
    expect(spy).toHaveBeenCalledWith('Bob', 'ABCDE');
  });

  it('shows the join error (e.g. room not found)', async () => {
    const store = useGameStore();
    vi.spyOn(store, 'joinRoom').mockRejectedValue(new Error('Room ZZZZZ not found'));
    const w = mount(HomeView, { global: { stubs } });
    await w.find('[role="tab"]:nth-child(2)').trigger('click');
    await w.find('#player-name').setValue('Bob');
    await w.find('#room-code').setValue('ZZZZZ');
    await w.findAll('button').find((b) => b.text().includes('Join room'))!.trigger('click');
    await flushPromises();
    expect(w.find('[role="alert"]').text()).toContain('not found');
  });

  it('offers to rejoin a saved room after a refresh', async () => {
    saveSession({ playerId: 'p1', roomCode: 'QWERT', name: 'Ada' });
    const store = useGameStore();
    const spy = vi.spyOn(store, 'resumeSession').mockResolvedValue(true);
    const w = mount(HomeView, { global: { stubs } });
    await flushPromises();
    expect(w.text()).toContain('Back for more, Ada?');
    await w.findAll('button').find((b) => b.text() === 'Rejoin')!.trigger('click');
    await flushPromises();
    expect(spy).toHaveBeenCalled();
    expect(push).toHaveBeenCalledWith('/lobby');
  });
});

describe('LobbyView', () => {
  it('sends guests without a room back home', () => {
    mount(LobbyView, { global: { stubs } });
    expect(push).toHaveBeenCalledWith('/');
  });

  it('lets the host change settings and start', async () => {
    const store = roomStore('lobby');
    const cfg = vi.spyOn(store, 'updateConfig').mockResolvedValue();
    const start = vi.spyOn(store, 'startGame').mockResolvedValue();
    const w = mount(LobbyView, { global: { stubs } });
    expect(w.text()).toContain('ROOM1');
    expect(w.text()).toContain("You're host");
    await w.findAll('button').find((b) => b.text().includes('Tries'))!.trigger('click');
    expect(cfg).toHaveBeenCalledWith(expect.objectContaining({ mode: 'tries', hintCost: 3 }));
    await w.findAll('button').find((b) => b.text().includes('Start game'))!.trigger('click');
    await flushPromises();
    expect(start).toHaveBeenCalled();
    expect(push).toHaveBeenCalledWith('/game');
  });

  it('guests see a waiting message and can join a team', async () => {
    const store = roomStore('lobby', false);
    const assign = vi.spyOn(store, 'assignTeam').mockResolvedValue();
    const w = mount(LobbyView, { global: { stubs } });
    expect(w.text()).toContain('Waiting for the host');
    expect(w.find('fieldset').attributes('disabled')).toBeDefined();
    await w.findAll('button').find((b) => b.text() === 'Join')!.trigger('click');
    expect(assign).toHaveBeenCalledWith('me', 'bravo');
  });

  it('follows the room into the game when the host starts', async () => {
    const store = roomStore('lobby', false);
    mount(LobbyView, { global: { stubs } });
    store.phase = 'playing';
    await flushPromises();
    expect(push).toHaveBeenCalledWith('/game');
  });
});

describe('GameRoom', () => {
  it('shows the code input while cracking and submits guesses', async () => {
    const store = roomStore('playing');
    const spy = vi.spyOn(store, 'submitGuess').mockResolvedValue(null);
    const w = mount(GameRoom, { global: { stubs }, attachTo: document.body });
    expect(w.text()).toContain('Crack your');
    const inputs = w.findAll('input[inputmode="numeric"]');
    for (const [i, el] of inputs.entries()) await el.trigger('keydown', { key: String(i + 1) });
    await inputs[3].trigger('keydown', { key: 'Enter' });
    expect(spy).toHaveBeenCalledWith([1, 2, 3, 4]);
    w.unmount();
  });

  it('shows the solved and failed screens', async () => {
    const store = roomStore('playing');
    Object.assign(store.boards.me, { status: 'solved', roundScore: 1234 });
    const w = mount(GameRoom, { global: { stubs } });
    expect(w.text()).toContain('CRACKED!');
    expect(w.text()).toContain('+1234');
    store.boards.me.status = 'failed';
    await flushPromises();
    expect(w.text()).toContain('OUT OF TIME');
    w.unmount();
  });

  it('shows the spectator screen for mid-round joiners', () => {
    const store = roomStore('playing');
    delete store.boards.me;
    const w = mount(GameRoom, { global: { stubs } });
    expect(w.text()).toContain("You're spectating");
    w.unmount();
  });

  it('host controls: skip round and end game need a second tap', async () => {
    const store = roomStore('playing');
    const skip = vi.spyOn(store, 'forceEndRound').mockResolvedValue();
    const end = vi.spyOn(store, 'endGameNow').mockResolvedValue();
    const w = mount(GameRoom, { global: { stubs } });
    const skipBtn = () => w.findAll('button').find((b) => /Skip round|Sure\?/.test(b.text()) && !b.text().includes('End'))!;
    await skipBtn().trigger('click');
    expect(skip).not.toHaveBeenCalled();
    await skipBtn().trigger('click');
    expect(skip).toHaveBeenCalled();
    const endBtn = () => w.findAll('button').find((b) => b.classes().includes('btn-red'))!;
    await endBtn().trigger('click');
    await endBtn().trigger('click');
    expect(end).toHaveBeenCalled();
    w.unmount();
  });

  it('buys hints', async () => {
    const store = roomStore('playing');
    const spy = vi.spyOn(store, 'buyHint').mockResolvedValue('The sum of all digits is 10.');
    const w = mount(GameRoom, { global: { stubs } });
    await w.findAll('button').find((b) => b.text().startsWith('Buy'))!.trigger('click');
    expect(spy).toHaveBeenCalled();
    w.unmount();
  });

  it('round transition: host starts the next round, guests wait', async () => {
    const store = roomStore('roundTransition');
    const next = vi.spyOn(store, 'nextRound').mockResolvedValue();
    const w = mount(GameRoom, { global: { stubs } });
    expect(w.text()).toContain('ROUND CLEAR!');
    await w.findAll('button').find((b) => b.text().includes('Start round 2'))!.trigger('click');
    expect(next).toHaveBeenCalled();
    w.unmount();

    setActivePinia(createPinia());
    roomStore('roundTransition', false);
    const g = mount(GameRoom, { global: { stubs } });
    expect(g.text()).toContain('Waiting for the host');
    g.unmount();
  });

  it('shows the leaderboard when finished and redirects home without a room', () => {
    const store = roomStore('finished');
    store.leaderboard = E.buildLeaderboard(store);
    const w = mount(GameRoom, { global: { stubs } });
    expect(w.text()).toMatch(/VICTORY!|GAME OVER/);
    w.unmount();

    setActivePinia(createPinia());
    mount(GameRoom, { global: { stubs } }).unmount();
    expect(push).toHaveBeenCalledWith('/');
  });
});

describe('small components', () => {
  it('HowToPlayModal closes on the button and on Escape', async () => {
    const w = mount(HowToPlayModal, { props: { open: false } });
    await w.setProps({ open: true });
    expect(w.text()).toContain('How to play');
    await w.findAll('button').find((b) => b.text().includes("let's play"))!.trigger('click');
    expect(w.emitted('close')).toHaveLength(1);
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(w.emitted('close')).toHaveLength(2);
  });

  it('ChatPanel opens, shows messages and sends', async () => {
    const store = useGameStore();
    store.chatAlias = 'NeonFox42';
    const send = vi.spyOn(store, 'sendChat').mockResolvedValue();
    store.receiveChat({ id: 'm1', playerId: 'x', playerName: 'Zed', text: 'gl hf', ts: Date.now() });
    const w = mount(ChatPanel);
    expect(w.text()).toContain('1'); // unread badge
    await w.find('button[aria-label="Open chat"]').trigger('click');
    expect(w.text()).toContain('gl hf');
    expect(store.unreadChat).toBe(0);
    await w.find('input[aria-label="Chat message"]').setValue('hi!');
    await w.find('input[aria-label="Chat message"]').trigger('keyup', { key: 'Enter' });
    expect(send).toHaveBeenCalledWith('hi!');
  });

  it('SoundToggle flips mute', async () => {
    const w = mount(SoundToggle);
    const before = w.find('button').attributes('aria-pressed');
    await w.find('button').trigger('click');
    expect(w.find('button').attributes('aria-pressed')).not.toBe(before);
    await w.find('button').trigger('click');
  });
});
