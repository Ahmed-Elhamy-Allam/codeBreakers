/**
 * Remembers which room this tab is in, so a refresh (or a dropped phone
 * connection) can rejoin the same seat instead of stranding the player.
 */
export interface SavedSession {
  playerId: string;
  roomCode: string;
  name: string;
}

const KEY = 'mpu:session';

function storage(): Storage | null {
  try {
    return typeof sessionStorage !== 'undefined' ? sessionStorage : null;
  } catch {
    return null;
  }
}

export function saveSession(s: SavedSession): void {
  storage()?.setItem(KEY, JSON.stringify(s));
}

export function loadSession(): SavedSession | null {
  const raw = storage()?.getItem(KEY);
  if (!raw) return null;
  try {
    const s = JSON.parse(raw) as SavedSession;
    return s.playerId && s.roomCode && s.name ? s : null;
  } catch {
    return null;
  }
}

export function clearSession(): void {
  storage()?.removeItem(KEY);
}
