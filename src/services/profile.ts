/**
 * Local player profile: XP, level, lifetime stats and unlockable tile skins.
 * Stored in localStorage only (no account needed).
 */

export type SkinId = 'classic' | 'neon' | 'candy' | 'gold';

export const SKINS: Record<SkinId, { label: string; icon: string; level: number; blurb: string }> = {
  classic: { label: 'Classic', icon: '🟩', level: 1, blurb: 'The original arcade tiles.' },
  neon: { label: 'Neon', icon: '💠', level: 2, blurb: 'Glowing outline tiles.' },
  candy: { label: 'Candy', icon: '🍬', level: 4, blurb: 'Sweet striped tiles.' },
  gold: { label: 'Gold', icon: '👑', level: 6, blurb: 'Solid gold. Show-off.' },
};

export interface Profile {
  id: string;
  name: string;
  xp: number;
  gamesPlayed: number;
  wins: number;
  codesCracked: number;
  dailyStreak: number;
  lastDaily: string | null;
  skin: SkinId;
}

export interface XpResult {
  gained: number;
  levelBefore: number;
  levelAfter: number;
  unlocked: SkinId[];
  breakdown: { label: string; xp: number }[];
}

const KEY = 'mpu:profile';

function newId(): string {
  return Math.random().toString(36).slice(2, 10) + Math.random().toString(36).slice(2, 10);
}

/** Level n needs 100·(n−1)² XP: 0, 100, 400, 900, ... */
export function levelFor(xp: number): number {
  return Math.floor(Math.sqrt(Math.max(0, xp) / 100)) + 1;
}

export function xpForLevel(level: number): number {
  return 100 * (level - 1) ** 2;
}

/** Progress (0-1) from the current level to the next. */
export function levelProgress(xp: number): number {
  const l = levelFor(xp);
  const lo = xpForLevel(l);
  const hi = xpForLevel(l + 1);
  return (xp - lo) / (hi - lo);
}

export function unlockedSkins(xp: number): SkinId[] {
  const l = levelFor(xp);
  return (Object.keys(SKINS) as SkinId[]).filter((s) => SKINS[s].level <= l);
}

export function loadProfile(): Profile {
  const blank: Profile = {
    id: newId(),
    name: '',
    xp: 0,
    gamesPlayed: 0,
    wins: 0,
    codesCracked: 0,
    dailyStreak: 0,
    lastDaily: null,
    skin: 'classic',
  };
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) {
      saveProfile(blank);
      return blank;
    }
    return { ...blank, ...(JSON.parse(raw) as Partial<Profile>) };
  } catch {
    return blank;
  }
}

export function saveProfile(p: Profile): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(p));
  } catch {
    /* private mode */
  }
}

function grant(p: Profile, breakdown: XpResult['breakdown']): XpResult {
  const gained = breakdown.reduce((a, b) => a + b.xp, 0);
  const levelBefore = levelFor(p.xp);
  const before = new Set(unlockedSkins(p.xp));
  p.xp += gained;
  const levelAfter = levelFor(p.xp);
  const unlocked = unlockedSkins(p.xp).filter((s) => !before.has(s));
  saveProfile(p);
  applySkin(p.skin);
  return { gained, levelBefore, levelAfter, unlocked, breakdown };
}

/** XP for a finished multiplayer game. */
export function recordGame(opts: {
  won: boolean;
  roundsSolved: number;
  awards: number;
  name?: string;
}): XpResult {
  const p = loadProfile();
  p.gamesPlayed += 1;
  if (opts.won) p.wins += 1;
  p.codesCracked += opts.roundsSolved;
  if (opts.name) p.name = opts.name;
  const breakdown = [{ label: 'Game played', xp: 50 }];
  if (opts.roundsSolved) breakdown.push({ label: `${opts.roundsSolved} code(s) cracked`, xp: opts.roundsSolved * 30 });
  if (opts.won) breakdown.push({ label: 'Victory', xp: 100 });
  if (opts.awards) breakdown.push({ label: `${opts.awards} award(s)`, xp: opts.awards * 25 });
  return grant(p, breakdown);
}

/** XP for cracking the Daily Vault (once per day), keeping a day streak. */
export function recordDaily(date: string, tries: number): XpResult | null {
  const p = loadProfile();
  if (p.lastDaily === date) return null;
  const yesterday = new Date(Date.parse(`${date}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
  p.dailyStreak = p.lastDaily === yesterday ? p.dailyStreak + 1 : 1;
  p.lastDaily = date;
  p.codesCracked += 1;
  const breakdown = [{ label: 'Daily Vault cracked', xp: 40 }];
  if (tries <= 5) breakdown.push({ label: 'Cracked in 5 or fewer', xp: 30 });
  if (p.dailyStreak > 1) breakdown.push({ label: `${p.dailyStreak}-day streak`, xp: Math.min(p.dailyStreak, 7) * 10 });
  return grant(p, breakdown);
}

export function setSkin(skin: SkinId): boolean {
  const p = loadProfile();
  if (!unlockedSkins(p.xp).includes(skin)) return false;
  p.skin = skin;
  saveProfile(p);
  applySkin(skin);
  return true;
}

/** Tile skins are CSS classes on <html>. */
export function applySkin(skin: SkinId): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  for (const s of Object.keys(SKINS)) root.classList.remove(`skin-${s}`);
  root.classList.add(`skin-${skin}`);
}
