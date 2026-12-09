/**
 * Typed Ably wrapper: token auth, room channel pub/sub, presence and a
 * shared clock. Implements GameTransport so the store can be driven by an
 * in-memory bus in tests.
 *
 * The real Ably key never touches the client — we authenticate via the
 * /api/auth-ably serverless endpoint.
 */
import * as Ably from 'ably';
import type { GameEvent, Player } from '@/types/game';
import { fetchAblyToken } from './ablyAuth';
import type {
  GameEventHandler,
  GameTransport,
  PresenceHandler,
  ResyncHandler,
} from './transport';

const EVENT_NAME = 'game-event';
const CONNECT_TIMEOUT_MS = 15_000;

export class AblyService implements GameTransport {
  private client: Ably.Realtime | null = null;
  private channel: Ably.RealtimeChannel | null = null;
  private roomCode = '';
  private clientId = '';
  private resyncHandlers: ResyncHandler[] = [];

  get connected(): boolean {
    return this.client?.connection.state === 'connected';
  }

  /** Connect to Ably using serverless token auth and attach to the room. */
  async connect(clientId: string, roomCode: string): Promise<void> {
    // Never leak a previous connection (each one is billed + keeps presence).
    if (this.client) await this.disconnect();
    this.clientId = clientId;
    this.roomCode = roomCode;

    // Get the first token ourselves so a missing/broken /api fails fast with
    // a clear message instead of Ably retrying forever in the background.
    let first: Ably.TokenRequest | null = await fetchAblyToken({ clientId, roomCode });

    this.client = new Ably.Realtime({
      clientId,
      authCallback: async (_params, callback) => {
        try {
          const token = first ?? (await fetchAblyToken({ clientId: this.clientId, roomCode: this.roomCode }));
          first = null;
          callback(null, token);
        } catch (err) {
          callback((err as Error).message, null);
        }
      },
    });

    await this.waitForConnection();
    this.channel = this.client.channels.get(`cb:room:${roomCode}`);
    await this.channel.attach();

    // After a network drop Ably re-attaches by itself. If it could not
    // resume the stream, messages were missed: ask the room for a resync
    // instead of carrying on with stale state.
    this.channel.on('attached', (change) => {
      if (!change.resumed) this.resyncHandlers.forEach((h) => h());
    });
  }

  private waitForConnection(): Promise<void> {
    return new Promise((resolve, reject) => {
      const client = this.client;
      if (!client) return reject(new Error('No Ably client'));
      const timer = setTimeout(() => {
        client.close();
        reject(new Error('Timed out connecting to the game server. Check your connection and try again.'));
      }, CONNECT_TIMEOUT_MS);
      client.connection.once('connected', () => {
        clearTimeout(timer);
        resolve();
      });
      client.connection.once('failed', (stateChange) => {
        clearTimeout(timer);
        reject(new Error(stateChange.reason?.message ?? 'Ably connection failed'));
      });
    });
  }

  async publish(event: GameEvent): Promise<void> {
    if (!this.channel) throw new Error('Not attached to a channel');
    await this.channel.publish(EVENT_NAME, event);
  }

  onEvent(handler: GameEventHandler): () => void {
    if (!this.channel) throw new Error('Not attached to a channel');
    const listener = (msg: Ably.Message) => handler(msg.data as GameEvent);
    void this.channel.subscribe(EVENT_NAME, listener);
    return () => this.channel?.unsubscribe(EVENT_NAME, listener);
  }

  onResync(handler: ResyncHandler): () => void {
    this.resyncHandlers.push(handler);
    return () => {
      this.resyncHandlers = this.resyncHandlers.filter((h) => h !== handler);
    };
  }

  async enterPresence(player: Player): Promise<void> {
    if (!this.channel) throw new Error('Not attached to a channel');
    await this.channel.presence.enter(player);
  }

  onPresence(handler: PresenceHandler): () => void {
    if (!this.channel) throw new Error('Not attached to a channel');
    const listener = (msg: Ably.PresenceMessage) => {
      const p = msg.data as Player | undefined;
      const id = p?.id ?? msg.clientId;
      if (!id) return;
      handler(msg.action === 'leave' ? 'leave' : 'enter', id);
    };
    void this.channel.presence.subscribe(listener);
    return () => this.channel?.presence.unsubscribe(listener);
  }

  /** Ably server time, so every client measures rounds on the same clock. */
  async serverTime(): Promise<number> {
    if (!this.client) return Date.now();
    return this.client.time();
  }

  async disconnect(): Promise<void> {
    try {
      await this.channel?.presence.leave();
    } catch {
      /* ignore */
    }
    this.client?.close();
    this.client = null;
    this.channel = null;
    this.resyncHandlers = [];
  }
}

export const ablyService = new AblyService();
