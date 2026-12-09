/**
 * What the game store needs from the realtime layer. Ably implements it in
 * production; tests use an in-memory bus that connects several stores.
 */
import type { GameEvent, Player } from '@/types/game';

export type GameEventHandler = (event: GameEvent) => void;
export type PresenceHandler = (action: 'enter' | 'leave', playerId: string) => void;
export type ResyncHandler = () => void;

export interface GameTransport {
  connect(clientId: string, roomCode: string): Promise<void>;
  publish(event: GameEvent): Promise<void>;
  onEvent(handler: GameEventHandler): () => void;
  onPresence(handler: PresenceHandler): () => void;
  /** Called when the connection came back but messages may have been missed. */
  onResync(handler: ResyncHandler): () => void;
  enterPresence(player: Player): Promise<void>;
  /** Current server time in epoch ms. */
  serverTime(): Promise<number>;
  disconnect(): Promise<void>;
}
