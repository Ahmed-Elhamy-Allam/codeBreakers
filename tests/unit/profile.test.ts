import { beforeEach, describe, expect, it } from 'vitest';
import {
  levelFor,
  levelProgress,
  loadProfile,
  recordDaily,
  recordGame,
  saveProfile,
  setSkin,
  unlockedSkins,
  xpForLevel,
} from '@/services/profile';
import { hasUnseenNews, markNewsSeen } from '@/ui/whatsNew';

beforeEach(() => {
  localStorage.clear();
  document.documentElement.className = '';
});

describe('levels', () => {
  it('needs 100·(n−1)² XP for level n', () => {
    expect(levelFor(0)).toBe(1);
    expect(levelFor(99)).toBe(1);
    expect(levelFor(100)).toBe(2);
    expect(levelFor(400)).toBe(3);
    expect(xpForLevel(3)).toBe(400);
    expect(levelProgress(250)).toBeCloseTo(0.5);
  });

  it('unlocks skins by level', () => {
    expect(unlockedSkins(0)).toEqual(['classic']);
    expect(unlockedSkins(100)).toEqual(['classic', 'neon']);
    expect(unlockedSkins(2500)).toEqual(['classic', 'neon', 'candy', 'gold']);
  });
});

describe('profile', () => {
  it('is created once with a stable id', () => {
    const a = loadProfile();
    expect(a.id).toMatch(/^[a-z0-9]{8,}$/);
    expect(loadProfile().id).toBe(a.id);
  });

  it('a game grants XP for playing, cracks, winning and awards', () => {
    const r = recordGame({ won: true, roundsSolved: 2, awards: 1, name: 'Ada' });
    expect(r.gained).toBe(50 + 60 + 100 + 25);
    expect(r.levelBefore).toBe(1);
    expect(r.levelAfter).toBe(2);
    expect(r.unlocked).toEqual(['neon']);
    const p = loadProfile();
    expect(p).toMatchObject({ xp: 235, gamesPlayed: 1, wins: 1, codesCracked: 2, name: 'Ada' });
  });

  it('a loss still earns XP', () => {
    expect(recordGame({ won: false, roundsSolved: 0, awards: 0 }).gained).toBe(50);
  });

  it('Daily Vault XP once a day, with a day streak', () => {
    const d1 = recordDaily('2026-12-09', 4)!;
    expect(d1.gained).toBe(40 + 30);
    expect(recordDaily('2026-12-09', 4)).toBeNull(); // same day again
    const d2 = recordDaily('2026-12-10', 9)!;
    expect(d2.breakdown.map((b) => b.label)).toContain('2-day streak');
    expect(loadProfile().dailyStreak).toBe(2);
    recordDaily('2026-12-15', 9);
    expect(loadProfile().dailyStreak).toBe(1); // missed days reset it
  });

  it('only unlocked skins can be picked; the skin is a class on <html>', () => {
    expect(setSkin('gold')).toBe(false);
    const p = loadProfile();
    p.xp = 2500;
    saveProfile(p);
    expect(setSkin('gold')).toBe(true);
    expect(document.documentElement.classList.contains('skin-gold')).toBe(true);
    expect(setSkin('neon')).toBe(true);
    expect(document.documentElement.classList.contains('skin-gold')).toBe(false);
    expect(document.documentElement.classList.contains('skin-neon')).toBe(true);
  });

  it('survives corrupt storage', () => {
    localStorage.setItem('mpu:profile', '{nope');
    expect(loadProfile().xp).toBe(0);
  });
});

describe("what's new badge", () => {
  it('shows until the notes are opened', () => {
    expect(hasUnseenNews()).toBe(true);
    markNewsSeen();
    expect(hasUnseenNews()).toBe(false);
  });
});
