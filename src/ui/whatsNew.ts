/** "What's new" badge: shown until the player opens the patch notes. */

/** Bump when there's a new batch of features to announce. */
export const WHATS_NEW_VERSION = '2026-12-spice';
const SEEN_KEY = 'mpu:whatsNewSeen';

export function hasUnseenNews(): boolean {
  try {
    return localStorage.getItem(SEEN_KEY) !== WHATS_NEW_VERSION;
  } catch {
    return false;
  }
}

export function markNewsSeen(): void {
  try {
    localStorage.setItem(SEEN_KEY, WHATS_NEW_VERSION);
  } catch {
    /* ignore */
  }
}
