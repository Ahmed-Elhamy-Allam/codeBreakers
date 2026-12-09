/** Visual helpers shared by components: team classes and player avatars. */
import { TEAM_META, type TeamColor, type TeamId } from '@/types/game';

/**
 * CSS class that sets --team / --team-dark for a team. Written out in full
 * (not built from a template string) so Tailwind keeps every class.
 */
const TEAM_CLASS: Record<TeamColor, string> = {
  cyan: 'team-cyan',
  magenta: 'team-magenta',
  yellow: 'team-yellow',
  green: 'team-green',
};

export function teamClass(teamId: TeamId | undefined): string {
  return teamId ? TEAM_CLASS[TEAM_META[teamId].color] : TEAM_CLASS.cyan;
}

const AVATARS = ['🐱', '🐼', '🐯', '🐨', '🐵', '🦄', '🐲', '🦉', '🐧', '🦖', '🐰', '🦝', '🐻', '🦈', '👾', '🤖'];

/** Stable, fun avatar for a player id. */
export function avatarFor(id: string): string {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return AVATARS[h % AVATARS.length];
}

export function formatClock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  return `${Math.floor(s / 60)}:${(s % 60).toString().padStart(2, '0')}`;
}

export function formatDuration(seconds: number): string {
  if (seconds <= 0) return '—';
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return m > 0 ? `${m}m ${s}s` : `${s}s`;
}
