/**
 * In-memory stand-in for Ably: every client on the same room receives every
 * published event (including its own echo, like Ably) asynchronously.
 * Supports presence, server time, dropped messages and disconnects.
 */
import type { GameEvent, Player } from '@/types/game';
import type {
  GameEventHandler,
  GameTransport,
  PresenceHandler,
  ResyncHandler,
} from '@/services/transport';

interface Conn {
  clientId: string;
  room: string;
  events: GameEventHandler[];
  presence: PresenceHandler[];
  resync: ResyncHandler[];
  present: boolean;
  /** Events this connection will silently miss (simulated packet loss). */
  dropIncoming: number;
}

export class FakeBus {
  conns = new Set<Conn>();
  published: GameEvent[] = [];
  /** Delivery latency in ms (setTimeout, so fake timers control it). */
  latency = 0;
  /** server clock = Date.now() + serverSkew */
  serverSkew = 0;
  failPublishes = 0;

  client(): GameTransport & { conn: () => Conn | null; dropIncoming(n: number): void; triggerResync(): void } {
    let conn: Conn | null = null;
    const bus = this;
    return {
      conn: () => conn,
      dropIncoming(n: number) {
        if (conn) conn.dropIncoming += n;
      },
      triggerResync() {
        conn?.resync.forEach((h) => h());
      },
      async connect(clientId, room) {
        conn = { clientId, room, events: [], presence: [], resync: [], present: false, dropIncoming: 0 };
        bus.conns.add(conn);
      },
      async publish(event) {
        if (!conn) throw new Error('not connected');
        if (bus.failPublishes > 0) {
          bus.failPublishes -= 1;
          throw new Error('publish failed');
        }
        const copy = JSON.parse(JSON.stringify(event)) as GameEvent;
        bus.published.push(copy);
        const room = conn.room;
        for (const c of bus.conns) {
          if (c.room !== room) continue;
          const deliver = () => {
            if (!bus.conns.has(c)) return;
            if (c.dropIncoming > 0) {
              c.dropIncoming -= 1;
              return;
            }
            const e = JSON.parse(JSON.stringify(copy)) as GameEvent;
            c.events.forEach((h) => h(e));
          };
          setTimeout(deliver, bus.latency);
        }
      },
      onEvent(h) {
        conn!.events.push(h);
        return () => {
          if (conn) conn.events = conn.events.filter((x) => x !== h);
        };
      },
      onPresence(h) {
        conn!.presence.push(h);
        return () => {
          if (conn) conn.presence = conn.presence.filter((x) => x !== h);
        };
      },
      onResync(h) {
        conn!.resync.push(h);
        return () => {
          if (conn) conn.resync = conn.resync.filter((x) => x !== h);
        };
      },
      async enterPresence(player: Player) {
        if (!conn) return;
        conn.present = true;
        bus.emitPresence(conn.room, 'enter', player.id, conn);
      },
      async serverTime() {
        return Date.now() + bus.serverSkew;
      },
      async disconnect() {
        if (!conn) return;
        const c = conn;
        bus.conns.delete(c);
        conn = null;
        if (c.present) bus.emitPresence(c.room, 'leave', c.clientId, c);
      },
    };
  }

  private emitPresence(room: string, action: 'enter' | 'leave', id: string, from: Conn): void {
    for (const c of this.conns) {
      if (c.room !== room || c === from) continue;
      setTimeout(() => c.presence.forEach((h) => h(action, id)), this.latency);
    }
  }

  /** Simulate a tab closing abruptly. */
  kill(clientId: string): void {
    for (const c of [...this.conns]) {
      if (c.clientId === clientId) {
        this.conns.delete(c);
        if (c.present) this.emitPresence(c.room, 'leave', c.clientId, c);
      }
    }
  }

  ofType<T extends GameEvent['type']>(type: T): Extract<GameEvent, { type: T }>[] {
    return this.published.filter((e) => e.type === type) as Extract<GameEvent, { type: T }>[];
  }
}
