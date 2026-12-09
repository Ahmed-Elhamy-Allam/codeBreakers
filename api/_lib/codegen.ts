/**
 * Secret-code generation and Mastermind-style feedback scoring.
 * Pure functions, server-side only.
 */
import type { GuessResult, SlotFeedback } from '../../src/types/game.js';

/**
 * Generate a secret code.
 * Hard mode => repeats ALLOWED (harder: ambiguous feedback, more combos).
 * Easy (default) => UNIQUE digits only (easier to deduce).
 */
export function generateCode(length: number, hardMode: boolean, existing: number[] = []): number[] {
  // Preserve already-locked / existing leading digits when resizing.
  const digits: number[] = existing.slice(0, length);

  while (digits.length < length) {
    const d = Math.floor(Math.random() * 10);
    // Easy mode enforces uniqueness; hard mode permits repeats.
    if (!hardMode && digits.includes(d)) continue;
    digits.push(d);
  }

  // If shrinking, just truncate.
  const code = digits.slice(0, length);

  // Anti-cheat: never let every digit be identical (e.g. 7777) — it's
  // trivially guessable. Only possible in hard mode (repeats allowed) with
  // length >= 2; fix it by changing the last digit to a different one.
  if (code.length >= 2 && code.every((d) => d === code[0])) {
    let replacement = Math.floor(Math.random() * 10);
    if (replacement === code[0]) replacement = (replacement + 1) % 10;
    code[code.length - 1] = replacement;
  }

  return code;
}

/**
 * Score a guess against the secret using standard Mastermind counting
 * with repeats handled correctly:
 *  - A position is `correct` when digit and place match.
 *  - Remaining matched-by-value (not position) digits are `present`.
 *  - Everything else is `absent`.
 */
export function scoreGuess(
  secret: number[],
  guess: number[],
  priorLocked: number[],
  lockCorrect: boolean = true,
): GuessResult {
  const len = secret.length;
  const feedback: SlotFeedback[] = new Array(len).fill('absent');

  // Pass 1: exact matches.
  const secretRemaining: (number | null)[] = secret.slice();
  const guessRemaining: (number | null)[] = guess.slice();

  for (let i = 0; i < len; i++) {
    if (guess[i] === secret[i]) {
      feedback[i] = 'correct';
      secretRemaining[i] = null;
      guessRemaining[i] = null;
    }
  }

  // Pass 2: present-but-misplaced.
  for (let i = 0; i < len; i++) {
    if (guessRemaining[i] === null) continue;
    const g = guessRemaining[i];
    const idx = secretRemaining.findIndex((s) => s !== null && s === g);
    if (idx !== -1) {
      feedback[i] = 'present';
      secretRemaining[idx] = null;
    }
  }

  const correctCount = feedback.filter((f) => f === 'correct').length;
  const presentCount = feedback.filter((f) => f === 'present').length;
  const solved = correctCount === len;

  if (!lockCorrect) {
    // "Think harder" mode: reveal ONLY the counts, never any per-position
    // information. We return an all-'absent' feedback array so the client
    // can't read which slots are correct/present from the network payload,
    // and we never lock anything. (When solved, all slots are correct and
    // the round is over, so it's safe to show green.)
    const hidden: SlotFeedback[] = new Array(len).fill('absent');
    return {
      guess,
      feedback: solved ? feedback : hidden,
      correctCount,
      presentCount,
      lockedPositions: [],
      solved,
      attemptNumber: 0, // filled by caller
    };
  }

  // Lock mode: cumulative locked positions (green). Once locked, always locked.
  const lockedSet = new Set<number>(priorLocked);
  feedback.forEach((f, i) => {
    if (f === 'correct') lockedSet.add(i);
  });
  const lockedPositions = [...lockedSet].sort((a, b) => a - b);

  return {
    guess,
    feedback,
    correctCount,
    presentCount,
    lockedPositions,
    solved,
    attemptNumber: 0, // filled by caller
  };
}

/**
 * Positions (within the shorter of the two codes) whose digit differs.
 * Used after a resize so the client can unlock any green slot whose digit
 * the server had to change.
 */
export function changedPositions(before: number[], after: number[]): number[] {
  const out: number[] = [];
  const n = Math.min(before.length, after.length);
  for (let i = 0; i < n; i++) if (before[i] !== after[i]) out.push(i);
  return out;
}

/** True when `guess` is a well-formed array of integer digits 0-9. */
export function isValidGuess(guess: unknown): guess is number[] {
  return (
    Array.isArray(guess) &&
    guess.length > 0 &&
    guess.every((d) => typeof d === 'number' && Number.isInteger(d) && d >= 0 && d <= 9)
  );
}

/**
 * Every clue we can give about a code: plain math, plus position clues that
 * narrow things down without naming a digit. Never reveals a digit outright.
 */
export function allHints(secret: number[]): string[] {
  const sum = secret.reduce((a, b) => a + b, 0);
  const product = secret.reduce((a, b) => a * b, 1);
  const avg = sum / secret.length;
  const even = secret.filter((d) => d % 2 === 0).length;
  const max = Math.max(...secret);
  const min = Math.min(...secret);
  const len = secret.length;
  const hints = [
    `The sum of all digits is ${sum}.`,
    `The average of the digits is ${avg.toFixed(2)}.`,
    product === 0
      ? `Multiplying all digits together equals 0 (at least one digit is zero).`
      : `Multiplying all digits together equals ${product}.`,
    `${even} of the digits ${even === 1 ? 'is' : 'are'} even.`,
    `The largest and smallest digit differ by ${max - min}.`,
    `The sum of digits is ${sum % 2 === 0 ? 'even' : 'odd'}.`,
  ];
  // Position clues.
  for (let i = 0; i < len; i++) {
    hints.push(`Slot ${i + 1} is ${secret[i] % 2 === 0 ? 'even' : 'odd'}.`);
    hints.push(`Slot ${i + 1} is ${secret[i] >= 5 ? '5 or more' : 'less than 5'}.`);
  }
  const maxAt = secret.indexOf(max);
  const half = Math.ceil(len / 2);
  hints.push(`The biggest digit sits in the ${maxAt < half ? 'left' : 'right'} half of the code.`);
  if (len >= 2) {
    hints.push(`The first and last digits add up to ${secret[0] + secret[len - 1]}.`);
    const a = 0;
    const b = len - 1;
    if (secret[a] !== secret[b]) {
      hints.push(`Slot ${a + 1} is ${secret[a] > secret[b] ? 'bigger' : 'smaller'} than slot ${b + 1}.`);
    }
  }
  return hints;
}

/** Pick a clue the player hasn't seen yet (any clue once they've seen them all). */
export function buildHint(secret: number[], rand: () => number = Math.random, previous: string[] = []): string {
  const all = allHints(secret);
  const fresh = all.filter((h) => !previous.includes(h));
  const pool = fresh.length ? fresh : all;
  return pool[Math.floor(rand() * pool.length)];
}

/** X-Ray: reveal one digit the player doesn't know yet. */
export function buildReveal(
  secret: number[],
  known: number[] = [],
  rand: () => number = Math.random,
): { hint: string; position: number } {
  const unknown = secret.map((_, i) => i).filter((i) => !known.includes(i));
  const pool = unknown.length ? unknown : secret.map((_, i) => i);
  const position = pool[Math.floor(rand() * pool.length)];
  return { hint: `X-Ray: slot ${position + 1} is ${secret[position]}.`, position };
}
