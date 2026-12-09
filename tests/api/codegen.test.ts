import { describe, expect, it } from 'vitest';
import {
  allHints,
  buildHint,
  buildReveal,
  changedPositions,
  generateCode,
  isValidGuess,
  scoreGuess,
} from '../../api/_lib/codegen';

describe('generateCode', () => {
  it('produces codes of the requested length with digits 0-9', () => {
    for (let len = 3; len <= 8; len++) {
      const code = generateCode(len, false);
      expect(code).toHaveLength(len);
      code.forEach((d) => expect(d).toBeGreaterThanOrEqual(0));
      code.forEach((d) => expect(d).toBeLessThanOrEqual(9));
    }
  });

  it('easy mode never repeats a digit', () => {
    for (let i = 0; i < 300; i++) {
      const code = generateCode(8, false);
      expect(new Set(code).size).toBe(8);
    }
  });

  it('never produces an all-identical code, even in hard mode', () => {
    for (let i = 0; i < 2000; i++) {
      const code = generateCode(3, true);
      expect(code.every((d) => d === code[0])).toBe(false);
    }
  });

  it('keeps existing leading digits when growing', () => {
    const grown = generateCode(5, false, [1, 2, 3, 4]);
    expect(grown.slice(0, 4)).toEqual([1, 2, 3, 4]);
    expect(new Set(grown).size).toBe(5);
  });

  it('truncates when shrinking', () => {
    expect(generateCode(3, false, [9, 8, 7, 6])).toEqual([9, 8, 7]);
  });

  it('shrinking a hard-mode code into all-identical changes only the last digit', () => {
    const out = generateCode(3, true, [7, 7, 7, 2]);
    expect(out.slice(0, 2)).toEqual([7, 7]);
    expect(out[2]).not.toBe(7);
    expect(changedPositions([7, 7, 7, 2], out)).toEqual([2]);
  });
});

describe('scoreGuess', () => {
  it('marks a perfect guess as solved', () => {
    const r = scoreGuess([1, 2, 3, 4], [1, 2, 3, 4], []);
    expect(r.solved).toBe(true);
    expect(r.correctCount).toBe(4);
    expect(r.feedback).toEqual(['correct', 'correct', 'correct', 'correct']);
    expect(r.lockedPositions).toEqual([0, 1, 2, 3]);
  });

  it('counts right-place and wrong-place digits (rules example)', () => {
    const r = scoreGuess([1, 2, 3, 4], [1, 3, 2, 8], []);
    expect(r.correctCount).toBe(1);
    expect(r.presentCount).toBe(2);
    expect(r.feedback).toEqual(['correct', 'present', 'present', 'absent']);
    expect(r.solved).toBe(false);
  });

  it('handles repeated digits without double counting', () => {
    // Secret has one 5; guess has three.
    const r = scoreGuess([5, 1, 2, 3], [5, 5, 5, 9], []);
    expect(r.correctCount).toBe(1);
    expect(r.presentCount).toBe(0);
    // Secret has two 7s, guess one misplaced 7.
    const r2 = scoreGuess([7, 7, 1, 2], [3, 4, 7, 9], []);
    expect(r2.presentCount).toBe(1);
  });

  it('lock mode keeps previously locked positions cumulatively', () => {
    const r = scoreGuess([1, 2, 3, 4], [0, 2, 9, 9], [0]);
    expect(r.lockedPositions).toEqual([0, 1]);
  });

  it('count-only mode hides per-slot feedback and never locks', () => {
    const r = scoreGuess([1, 2, 3, 4], [1, 3, 2, 8], [], false);
    expect(r.feedback).toEqual(['absent', 'absent', 'absent', 'absent']);
    expect(r.correctCount).toBe(1);
    expect(r.presentCount).toBe(2);
    expect(r.lockedPositions).toEqual([]);
  });

  it('count-only mode reveals green once solved', () => {
    const r = scoreGuess([1, 2, 3], [1, 2, 3], [], false);
    expect(r.solved).toBe(true);
    expect(r.feedback.every((f) => f === 'correct')).toBe(true);
  });
});

describe('helpers', () => {
  it('changedPositions compares the overlapping prefix', () => {
    expect(changedPositions([1, 2, 3], [1, 2, 3, 4])).toEqual([]);
    expect(changedPositions([1, 2, 3], [1, 9, 3])).toEqual([1]);
  });

  it('isValidGuess rejects junk', () => {
    expect(isValidGuess([1, 2, 3])).toBe(true);
    expect(isValidGuess([])).toBe(false);
    expect(isValidGuess([1, 2, 10])).toBe(false);
    expect(isValidGuess([1, 2.5, 3])).toBe(false);
    expect(isValidGuess(['1', 2, 3])).toBe(false);
    expect(isValidGuess('123')).toBe(false);
  });

  it('buildHint never reveals the digits themselves', () => {
    const secret = [3, 8, 1, 6];
    const all = allHints(secret);
    for (const h of all) {
      expect(h).not.toContain('3816');
      // No clue names a slot's digit outright.
      expect(h).not.toMatch(/slot \d+ is \d\.$/i);
    }
    expect(all).toContain('The sum of all digits is 18.');
    expect(all).toContain('Multiplying all digits together equals 144.');
    expect(all).toContain('2 of the digits are even.');
  });

  it('includes position clues that are true for the code', () => {
    const all = allHints([3, 8, 1, 6]);
    expect(all).toContain('Slot 1 is odd.');
    expect(all).toContain('Slot 2 is 5 or more.');
    expect(all).toContain('The biggest digit sits in the left half of the code.');
    expect(all).toContain('The first and last digits add up to 9.');
    expect(all).toContain('Slot 1 is smaller than slot 4.');
  });

  it('buildHint explains a zero product', () => {
    expect(allHints([0, 1, 2])).toContain('Multiplying all digits together equals 0 (at least one digit is zero).');
  });

  it('buildHint never repeats a clue until every clue was shown', () => {
    const secret = [3, 8, 1, 6];
    const total = allHints(secret).length;
    const seen: string[] = [];
    for (let i = 0; i < total; i++) seen.push(buildHint(secret, Math.random, seen));
    expect(new Set(seen).size).toBe(total);
    // Once all were shown it still answers.
    expect(allHints(secret)).toContain(buildHint(secret, Math.random, seen));
  });

  it('buildReveal names one digit the player does not know yet', () => {
    const secret = [3, 8, 1, 6];
    for (let i = 0; i < 20; i++) {
      const r = buildReveal(secret, [0, 1, 2]);
      expect(r.position).toBe(3);
      expect(r.hint).toBe('X-Ray: slot 4 is 6.');
    }
    // Everything known: still reveals something valid.
    const r = buildReveal(secret, [0, 1, 2, 3], () => 0);
    expect(r.hint).toBe('X-Ray: slot 1 is 3.');
  });
});
