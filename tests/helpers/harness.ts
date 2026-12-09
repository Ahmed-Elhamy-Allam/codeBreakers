/** Spin up several independent game clients wired to one fake bus + server. */
import { createPinia } from 'pinia';
import { vi } from 'vitest';
import { useGameStore, defaultDeps } from '@/stores/gameStore';
import { DEFAULT_ROOM_CONFIG, type BoosterType, type RoomConfig, type TeamId } from '@/types/game';
import { FakeBus } from './fakeBus';
import { FakeServer } from './fakeServer';

export type Client = ReturnType<typeof useGameStore> & { transport: ReturnType<FakeBus['client']> };

export const silent = { play: vi.fn() };

export function makeWorld() {
  const bus = new FakeBus();
  const server = new FakeServer();

  function client(): Client {
    const store = useGameStore(createPinia());
    const transport = bus.client();
    store.deps = defaultDeps({ transport, api: server.api, sound: { play: () => undefined } });
    (store as Client).transport = transport;
    return store as Client;
  }

  /** Let queued messages, promises and timers run. */
  async function flush(ms = 0): Promise<void> {
    await vi.advanceTimersByTimeAsync(ms);
    // A few extra passes for chains of async handlers.
    for (let i = 0; i < 5; i++) await vi.advanceTimersByTimeAsync(0);
  }

  async function host(name = 'Host', config: Partial<RoomConfig> = {}): Promise<Client> {
    const c = client();
    await c.hostRoom(name, { ...DEFAULT_ROOM_CONFIG, ...config });
    return c;
  }

  async function join(hostClient: Client, name: string, team?: TeamId): Promise<Client> {
    const c = client();
    const p = c.joinRoom(name, hostClient.roomCode);
    await flush(10);
    await p;
    if (team) {
      await c.assignTeam(c.localPlayerId, team);
      await flush(10);
    }
    return c;
  }

  /** Start the game and run past the 3-2-1 countdown. */
  async function start(hostClient: Client): Promise<void> {
    await hostClient.startGame();
    await flush(4000);
  }

  function secretOf(c: Client): number[] {
    return server.secret(c.roomCode, c.round, c.localPlayerId);
  }

  /** A guess guaranteed to be wrong but valid (not all identical). */
  function wrongGuess(c: Client): number[] {
    const s = secretOf(c);
    const g = s.map((d) => (d + 1) % 10);
    if (g.every((d) => d === g[0])) g[0] = (g[0] + 1) % 10;
    return g;
  }

  async function solve(c: Client) {
    const r = await c.submitGuess(secretOf(c));
    await flush(10);
    return r;
  }

  async function miss(c: Client) {
    const r = await c.submitGuess(wrongGuess(c));
    await flush(10);
    return r;
  }

  /**
   * Play a specific power-up. Hands are dealt at random, so tests stack the
   * deck: the card is put into the hand first (only while the pick is open).
   */
  function play(c: Client, type: BoosterType, target?: string) {
    if (c.showBoosterModal && !c.boosterHand.includes(type)) c.boosterHand = [...c.boosterHand, type];
    return c.chooseBooster(type, target);
  }

  return { bus, server, client, flush, host, join, start, solve, miss, secretOf, wrongGuess, play };
}
