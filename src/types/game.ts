/**
 * MAUIPOWERUP — Domain models, game-state types, and Ably messaging contracts.
 *
 * SECURITY INVARIANT: The secret code is NEVER represented in any client-facing
 * type. `secretLength` (how many digits) is public; the digits themselves live
 * only in Vercel KV and are checked by the serverless validator in /api.
 */

// ------------------------------------------------------------------
// Configuration enums / unions
// ------------------------------------------------------------------

/** How a round is bounded. The clock is a SHARED team pool. */
export type GameMode = 'time' | 'tries';

/**
 * How codes are dealt:
 *  - classic: everyone cracks their own code.
 *  - relay: each team shares one code and teammates take turns guessing.
 *  - bossVault: the whole room cracks one huge code together.
 *  - blitz: classic, but every round is a short sprint with quick power-ups.
 */
export type GameVariant = 'classic' | 'relay' | 'bossVault' | 'blitz';

export const VARIANTS: Record<GameVariant, { label: string; icon: string; blurb: string }> = {
  classic: { label: 'Classic', icon: '🔐', blurb: 'Everyone cracks their own code.' },
  relay: { label: 'Relay', icon: '🤝', blurb: 'One code per team. Take turns guessing.' },
  bossVault: { label: 'Boss Vault', icon: '🐉', blurb: 'The whole room vs one giant code.' },
  blitz: { label: 'Blitz', icon: '⚡', blurb: '1-minute rounds, quick power-ups.' },
};

/** What a given round plays like (sudden death can take over the last one). */
export type RoundKind = 'classic' | 'relay' | 'boss' | 'suddenDeath';

/** Default number of rounds; also the historical constant. */
export const TOTAL_ROUNDS = 3 as const;

/** Round-count options a host may pick. */
export const ROUND_OPTIONS = [1, 3, 5] as const;

/** Max teams a host may create. */
export type TeamCount = 2 | 3 | 4;

/** Stable team identifiers / colors. */
export type TeamId = 'alpha' | 'bravo' | 'charlie' | 'delta';

export const TEAM_ORDER: TeamId[] = ['alpha', 'bravo', 'charlie', 'delta'];

export type TeamColor = 'cyan' | 'magenta' | 'yellow' | 'green';

export interface TeamMeta {
  id: TeamId;
  name: string;
  /** Color key used across the UI. */
  color: TeamColor;
  /** Team mascot shown on badges. */
  mascot: string;
}

export const TEAM_META: Record<TeamId, TeamMeta> = {
  alpha: { id: 'alpha', name: 'Neon Foxes', color: 'cyan', mascot: '🦊' },
  bravo: { id: 'bravo', name: 'Pink Krakens', color: 'magenta', mascot: '🐙' },
  charlie: { id: 'charlie', name: 'Gold Lions', color: 'yellow', mascot: '🦁' },
  delta: { id: 'delta', name: 'Lime Frogs', color: 'green', mascot: '🐸' },
};

/** Code length bounds (boosters can never push a code outside these). */
export const MIN_CODE_LENGTH = 3;
export const MAX_CODE_LENGTH = 8;

/** Seconds a solver has to pick a booster before one is auto-picked. */
export const BOOSTER_PICK_SECONDS = 20;
/** Seconds after which the host stops waiting for a pending booster pick. */
export const BOOSTER_WAIT_LIMIT_SECONDS = 30;
/** Pool step used by Team Boost / Sabotage. */
export const BOOST_STEP = { time: 60, tries: 2 } as const;
/** Pool moved by Steal (from the leading enemy team to yours). */
export const STEAL_STEP = { time: 45, tries: 2 } as const;
/** How long timed attacks last. */
export const EFFECT_MS = { freeze: 8000, fog: 12000, scramble: 15000 } as const;
/** Cards dealt to a solver; they keep one. */
export const HAND_SIZE = 3;
/** Blitz: every round gets a fresh, short pool and a quicker power-up pick. */
export const BLITZ = { time: 60, tries: 8, pickSeconds: 10 } as const;
/** Sudden death: a fresh minimum pool so nobody starts the finale dry. */
export const SUDDEN_DEATH = { time: 90, tries: 10, bonus: 1500 } as const;
/** Extra digits on the Boss Vault code. */
export const BOSS_EXTRA_DIGITS = 3;
/** Bonus per streak step once you're on fire (2+ improving guesses). */
export const STREAK_BONUS = 75;
/** Streak steps that count towards the bonus. */
export const STREAK_CAP = 6;
/** Quick reactions anyone can fling across the screen. */
export const EMOTES = ['😂', '🔥', '💀', '👀', '🐢', '😈', '🎉', '😱'] as const;
export type Emote = (typeof EMOTES)[number];
/** Minimum gap between two emotes from one player. */
export const EMOTE_COOLDOWN_MS = 700;

// ------------------------------------------------------------------
// Players & teams
// ------------------------------------------------------------------

/** Cumulative per-player stats across all rounds (for the final standings). */
export interface PlayerStats {
  /** Total guesses made across all rounds. */
  totalTries: number;
  /** Total seconds spent on rounds the player solved. */
  totalSolveTime: number;
  /** How many of the rounds this player solved. */
  roundsSolved: number;
  /** Total hints purchased across all rounds. */
  hintsUsed: number;
  /** Attack power-ups played (Sabotage, Freeze, Fog, ...). */
  attacks: number;
  /** Codes cracked with the team pool nearly empty. */
  clutches: number;
  /** Longest streak of improving guesses. */
  bestStreak: number;
  /** Fewest guesses on a code this player cracked themselves (0 = none). */
  fastestSolve: number;
}

export function emptyStats(): PlayerStats {
  return {
    totalTries: 0,
    totalSolveTime: 0,
    roundsSolved: 0,
    hintsUsed: 0,
    attacks: 0,
    clutches: 0,
    bestStreak: 0,
    fastestSolve: 0,
  };
}

export interface Player {
  id: string; // stable client id (also used as Ably clientId)
  name: string;
  teamId: TeamId;
  isHost: boolean;
  connected: boolean;
  /** Score banked from all FINISHED rounds (live round score is on the board). */
  totalScore: number;
  /** Cumulative stats across rounds. */
  stats: PlayerStats;
  /** Watching only (TV mode): never on a team, never dealt a code. */
  spectator?: boolean;
}

export interface Team {
  id: TeamId;
  name: string;
  memberIds: string[];
}

// ------------------------------------------------------------------
// Room configuration (set by host in the lobby)
// ------------------------------------------------------------------

export interface RoomConfig {
  mode: GameMode;
  /** Time mode: total SHARED seconds for the whole game (default 600 = 10 min). */
  totalTimeSeconds: number;
  /** Tries mode: total SHARED tries for the whole game (default 30). */
  totalTries: number;
  teamCount: TeamCount;
  /** Number of rounds in the game (default 3). */
  rounds: number;
  /** Hard mode => repeated digits allowed (harder). Easy => unique digits. */
  hardMode: boolean;
  /** Starting number of digits in each secret code (default 4). */
  codeLength: number;
  /** Hint cost. In time mode = seconds; in tries mode = tries. */
  hintCost: number;
  /**
   * When true, correct digits lock green in place and can't be changed.
   * When false (default, "think harder"), the server only reveals the COUNT
   * of correct-in-place digits — not which positions — so nothing locks and
   * players must keep reasoning. Mirrors the classic Mastermind feel.
   */
  lockCorrect: boolean;
  /** How codes are dealt (see GameVariant). */
  variant: GameVariant;
  /** The last round is a race: everyone gets the SAME code, first crack wins big. */
  suddenDeath: boolean;
}

export const DEFAULT_ROOM_CONFIG: RoomConfig = {
  mode: 'time',
  totalTimeSeconds: 600,
  totalTries: 30,
  teamCount: 2,
  rounds: TOTAL_ROUNDS,
  hardMode: false,
  codeLength: 4,
  hintCost: 60,
  lockCorrect: false,
  variant: 'classic',
  suddenDeath: false,
};

// ------------------------------------------------------------------
// Guessing & feedback
// ------------------------------------------------------------------

/** Per-slot feedback for a single guess. */
export type SlotFeedback = 'correct' | 'present' | 'absent';

/**
 * Result of validating one guess. Produced server-side so the secret
 * is never exposed. `locked` is the running set of positions that are
 * permanently solved (green) and must stay fixed on later tries.
 */
export interface GuessResult {
  guess: number[];
  /** Per-position feedback aligned to `guess`. */
  feedback: SlotFeedback[];
  /** Count of digits that are correct AND in the right place. */
  correctCount: number;
  /** Count of digits present in the code but in the wrong place. */
  presentCount: number;
  /** Positions permanently locked green (0-indexed), cumulative. */
  lockedPositions: number[];
  /** True once every position is correct. */
  solved: boolean;
  /** 1-indexed guess number for this player this round. */
  attemptNumber: number;
  /** Client-side: who made the guess (shared-code feeds). */
  by?: string;
  /** Client-side: shared-clock ms the guess landed (feed ordering). */
  at?: number;
}

// ------------------------------------------------------------------
// Boosters / destroyers (chosen after cracking a code)
// ------------------------------------------------------------------

export type BoosterType =
  | 'teamBoost'
  | 'sabotage'
  | 'difficultyUp'
  | 'mercy'
  | 'freeze'
  | 'shield'
  | 'steal'
  | 'fog'
  | 'scramble'
  | 'xray'
  | 'doubleDown';

export type BoosterRarity = 'common' | 'rare' | 'epic';
export type BoosterKind = 'buff' | 'attack' | 'support';

export interface Booster {
  type: BoosterType;
  label: string;
  description: string;
  /** Emoji/icon used in the modal. */
  icon: string;
  rarity: BoosterRarity;
  kind: BoosterKind;
  /** Needs a teammate who is still cracking (Mercy, X-Ray). */
  needsTeammate?: boolean;
  /** Changes a code's length: never offered when codes are shared. */
  resizes?: boolean;
}

export const BOOSTERS: Record<BoosterType, Booster> = {
  teamBoost: {
    type: 'teamBoost',
    label: 'Team Boost',
    description: '+1 min (or +2 tries) to your whole team.',
    icon: '⚡',
    rarity: 'common',
    kind: 'buff',
  },
  sabotage: {
    type: 'sabotage',
    label: 'Sabotage',
    description: '−1 min (or −2 tries) from every enemy team.',
    icon: '💣',
    rarity: 'common',
    kind: 'attack',
  },
  shield: {
    type: 'shield',
    label: 'Shield',
    description: 'Blocks the next attack on your team.',
    icon: '🛡️',
    rarity: 'common',
    kind: 'buff',
  },
  fog: {
    type: 'fog',
    label: 'Fog',
    description: 'Enemies lose sight of their clues for 12s.',
    icon: '🌫️',
    rarity: 'common',
    kind: 'attack',
  },
  scramble: {
    type: 'scramble',
    label: 'Keypad Scramble',
    description: 'Shuffles every enemy keypad for 15s.',
    icon: '🔀',
    rarity: 'common',
    kind: 'attack',
  },
  freeze: {
    type: 'freeze',
    label: 'Freeze',
    description: 'Enemies can’t submit a guess for 8s.',
    icon: '🧊',
    rarity: 'rare',
    kind: 'attack',
  },
  steal: {
    type: 'steal',
    label: 'Steal',
    description: 'Swipe 45s (or 2 tries) from the leading enemy team.',
    icon: '🦹',
    rarity: 'rare',
    kind: 'attack',
  },
  difficultyUp: {
    type: 'difficultyUp',
    label: 'Difficulty Up',
    description: '+1 digit to every enemy code still in play.',
    icon: '🔥',
    rarity: 'rare',
    kind: 'attack',
    resizes: true,
  },
  mercy: {
    type: 'mercy',
    label: 'Mercy',
    description: '−1 digit from a teammate who is still cracking.',
    icon: '🕊️',
    rarity: 'rare',
    kind: 'support',
    needsTeammate: true,
    resizes: true,
  },
  xray: {
    type: 'xray',
    label: 'X-Ray',
    description: 'Reveals one digit of a teammate’s code to them.',
    icon: '🔍',
    rarity: 'epic',
    kind: 'support',
    needsTeammate: true,
  },
  doubleDown: {
    type: 'doubleDown',
    label: 'Double Down',
    description: 'Your team’s next crack scores double.',
    icon: '✖️2',
    rarity: 'epic',
    kind: 'buff',
  },
};

/** Attacks a Shield can block. */
export const ATTACKS: BoosterType[] = ['sabotage', 'difficultyUp', 'freeze', 'fog', 'scramble', 'steal'];

/**
 * A lasting team effect. Entries never change once created (so merging two
 * copies is a plain union); a Shield or Double Down is used up by adding a
 * 'consume' entry that points at it.
 */
export interface Effect {
  id: string;
  kind: 'freeze' | 'fog' | 'scramble' | 'shield' | 'doubleDown' | 'consume';
  teamId: TeamId;
  actorId: string;
  /** Shared-clock ms when a timed effect wears off. */
  until?: number;
  /** For 'consume': the id of the Shield / Double Down used up. */
  ref?: string;
}

// ------------------------------------------------------------------
// Per-player round state (client-visible; no secret)
// ------------------------------------------------------------------

export type PlayerRoundStatus = 'cracking' | 'solved' | 'failed';

export interface PlayerBoard {
  playerId: string;
  status: PlayerRoundStatus;
  /** Current number of digits in this player's code (mutated by boosters). */
  codeLength: number;
  /** Full guess history this round. */
  history: GuessResult[];
  lockedPositions: number[];
  attemptsUsed: number;
  /** Points earned this round (0 if failed). */
  roundScore: number;
  /** Hints purchased this round (text clues). */
  hintsUsed: string[];
  /** Server-clock ms timestamp the player solved, used for finish ordering. */
  solvedAt: number | null;
  /** True between solving and picking a booster (host waits on this). */
  boosterPending: boolean;
  /** Best "right spot" count so far (live rival progress). */
  bestCorrect: number;
  /** Improving guesses in a row; 2+ means on fire. */
  streak: number;
  /** Longest streak this round. */
  maxStreak: number;
  /** Attack power-ups this player played this round. */
  attacks: number;
  /** Cracked with the team pool nearly empty. */
  clutch: boolean;
  /** Set when a teammate (Relay) or the room (Boss Vault) cracked the shared code. */
  assistedBy: string | null;
  /** X-Ray reveals received this round (free; not counted as hints). */
  reveals: string[];
  /**
   * Monotonic revision, bumped by the board's OWNER on every change. When two
   * copies of a board disagree, the higher revision wins, so a stale host
   * snapshot can never roll back a player's own guesses.
   */
  rev: number;
}

/**
 * One change to a team's pool (seconds or tries). Pools are never sent as
 * absolute values mid-round: every change is an entry with a unique id, so
 * concurrent changes from different players can't overwrite each other and
 * replaying an entry is harmless.
 */
export interface PoolDelta {
  id: string;
  teamId: TeamId;
  delta: number;
  reason: 'guess' | 'hint' | 'teamBoost' | 'sabotage' | 'steal';
  actorId: string;
}

// ------------------------------------------------------------------
// Overall game state
// ------------------------------------------------------------------

export type GamePhase = 'lobby' | 'playing' | 'roundTransition' | 'finished';

export interface GameState {
  roomCode: string;
  phase: GamePhase;
  config: RoomConfig;
  round: number; // 1..TOTAL_ROUNDS
  players: Record<string, Player>;
  teams: Record<string, Team>;
  boards: Record<string, PlayerBoard>;
  /**
   * Per-TEAM pool banked at the start of the current round: seconds (time
   * mode) or tries (tries mode). Live remaining = banked + ledger deltas
   * (− elapsed, in time mode).
   */
  teamPools: Record<string, number>;
  /** Pool changes made during the current round, keyed by delta id. */
  ledger: Record<string, PoolDelta>;
  /** Shared server-clock epoch ms when the current round's clock started. */
  roundStartedAt: number | null;
  /** Finish order (playerIds) for the current round. */
  finishOrder: string[];
  /** True once the current round's scores were banked into player totals. */
  roundFolded: boolean;
  /** Team effects (Freeze, Shield, ...) for the current round, keyed by id. */
  effects: Record<string, Effect>;
}

export interface LeaderboardPlayerRow {
  playerId: string;
  name: string;
  isHost: boolean;
  score: number;
  totalTries: number;
  totalSolveTime: number;
  roundsSolved: number;
  hintsUsed: number;
}

export interface LeaderboardRow {
  teamId: TeamId;
  teamName: string;
  score: number;
  totalTimeConsumed: number;
  totalTries: number;
  rank: number;
  /** Per-player breakdown, best scorer first. */
  players: LeaderboardPlayerRow[];
}

// ------------------------------------------------------------------
// Ably messaging contracts (discriminated union over `type`)
// ------------------------------------------------------------------

export type GameEventType =
  | 'stateSync'
  | 'playerJoined'
  | 'playerLeft'
  | 'teamChanged'
  | 'configUpdated'
  | 'gameStarted'
  | 'guessMade'
  | 'playerSolved'
  | 'playerFailed'
  | 'boosterChosen'
  | 'codeResized'
  | 'gameFinished'
  | 'hintPurchased'
  | 'emote';

// ------------------------------------------------------------------
// Chat
// ------------------------------------------------------------------

export interface ChatMessage {
  id: string;
  playerId: string;
  playerName: string;
  /** Team color for in-game messages; absent for pre-join lobby chatters. */
  teamId?: TeamId;
  text: string;
  ts: number;
  /** True if sent before the player joined a room (anonymous alias). */
  anonymous?: boolean;
}

// ------------------------------------------------------------------
// Client-side notifications (not synced; each client derives its own)
// ------------------------------------------------------------------

export type NotificationKind =
  | 'sabotage' // we lost pool to an enemy
  | 'boost' // our team gained pool
  | 'difficultyUp' // our code grew
  | 'mercy' // our/teammate code shrank
  | 'solved' // someone solved
  | 'hint' // a teammate bought a hint
  | 'failed' // out of time / tries
  | 'info'; // generic

export interface GameNotification {
  id: string;
  kind: NotificationKind;
  title: string;
  message: string;
  icon: string;
  /** Tailwind neon color key for styling. */
  color: 'green' | 'red' | 'magenta' | 'cyan' | 'yellow';
  /** Whether this is a big center-screen banner (vs. a corner toast). */
  banner: boolean;
  ts: number;
}

interface BaseEvent<T extends GameEventType, P> {
  type: T;
  payload: P;
  senderId: string;
  ts: number;
}

export type StateSyncEvent = BaseEvent<'stateSync', { state: GameState }>;
export type PlayerJoinedEvent = BaseEvent<'playerJoined', { player: Player }>;
export type PlayerLeftEvent = BaseEvent<'playerLeft', { playerId: string }>;
export type TeamChangedEvent = BaseEvent<'teamChanged', { playerId: string; teamId: TeamId }>;
export type ConfigUpdatedEvent = BaseEvent<'configUpdated', { config: RoomConfig }>;
export type GameStartedEvent = BaseEvent<'gameStarted', { state: GameState }>;
export type GuessMadeEvent = BaseEvent<
  'guessMade',
  { playerId: string; round: number; result: GuessResult; rev: number; delta?: PoolDelta }
>;
export type PlayerSolvedEvent = BaseEvent<
  'playerSolved',
  {
    playerId: string;
    round: number;
    roundScore: number;
    solvedAt: number;
    rev: number;
    /** Set when this board was solved by someone else on a shared code. */
    assistedBy?: string | null;
    /** e.g. using up the team's Double Down. */
    effects?: Effect[];
  }
>;
export type PlayerFailedEvent = BaseEvent<
  'playerFailed',
  { playerId: string; round: number; rev: number }
>;
export type BoosterChosenEvent = BaseEvent<
  'boosterChosen',
  {
    playerId: string;
    round: number;
    booster: BoosterType;
    targetPlayerId?: string;
    deltas: PoolDelta[];
    rev: number;
    auto?: boolean;
    /** Effects created (Freeze, Shield, ...) and shields used up. */
    effects?: Effect[];
    /** Enemy teams whose Shield blocked this attack. */
    blocked?: TeamId[];
  }
>;
export type CodeResizedEvent = BaseEvent<
  'codeResized',
  { playerId: string; round: number; codeLength: number; changedPositions: number[]; rev: number }
>;
export type GameFinishedEvent = BaseEvent<
  'gameFinished',
  { leaderboard: LeaderboardRow[]; state: GameState }
>;
export type HintPurchasedEvent = BaseEvent<
  'hintPurchased',
  { playerId: string; round: number; teamId: TeamId; hint: string; delta: PoolDelta; rev: number }
>;
export type EmoteEvent = BaseEvent<'emote', { playerId: string; emoji: string }>;
export type GameEvent =
  | EmoteEvent
  | StateSyncEvent
  | PlayerJoinedEvent
  | PlayerLeftEvent
  | TeamChangedEvent
  | ConfigUpdatedEvent
  | GameStartedEvent
  | GuessMadeEvent
  | PlayerSolvedEvent
  | PlayerFailedEvent
  | BoosterChosenEvent
  | CodeResizedEvent
  | GameFinishedEvent
  | HintPurchasedEvent;

// ------------------------------------------------------------------
// Serverless API request/response contracts
// ------------------------------------------------------------------

export interface AblyTokenResponse {
  // Shape of Ably.TokenRequest (passed straight to the client SDK).
  keyName: string;
  ttl: number;
  capability: string;
  clientId: string;
  timestamp: number;
  nonce: string;
  mac: string;
}

export interface CreateCodeRequest {
  roomCode: string;
  playerId: string;
  /**
   * Optional: deal ONE code to all of these players (Relay, Boss Vault,
   * sudden death). `playerId` must be one of them.
   */
  playerIds?: string[];
  codeLength: number;
  hardMode: boolean;
  round: number;
  /** Whether correct digits lock in place (stored server-side). */
  lockCorrect: boolean;
}

export interface CreateCodeResponse {
  ok: true;
  codeLength: number;
}

export interface ValidateGuessRequest {
  roomCode: string;
  playerId: string;
  round: number;
  guess: number[];
  /** Positions already locked (sent so the server can enforce them). */
  lockedPositions: number[];
  attemptNumber: number;
}

export interface ValidateGuessResponse {
  ok: true;
  result: GuessResult;
}

export interface HintRequest {
  roomCode: string;
  playerId: string;
  round: number;
  /** 'xray' reveals one digit; default is a math/position clue. */
  kind?: 'clue' | 'xray';
  /** Clues already shown, so the server picks a new one. */
  previous?: string[];
  /** X-Ray: positions the player already knows. */
  known?: number[];
}

export interface HintResponse {
  ok: true;
  hint: string;
  /** X-Ray only: the revealed position. */
  position?: number;
}

// ------------------------------------------------------------------
// Daily Vault (solo puzzle, one code per UTC day)
// ------------------------------------------------------------------

export const DAILY_CODE_LENGTH = 5;

export interface DailyEntry {
  rank: number;
  name: string;
  tries: number;
  seconds: number;
  playerId: string;
}

export type DailyRequest =
  | { action: 'info' }
  | { action: 'guess'; playerId: string; guess: number[] }
  | { action: 'submit'; playerId: string; name: string }
  | { action: 'board'; playerId?: string };

export interface DailyInfo {
  ok: true;
  date: string;
  codeLength: number;
}
export interface DailyGuessResponse {
  ok: true;
  result: GuessResult;
  tries: number;
  /** Seconds from first guess to the crack (only once solved). */
  seconds: number | null;
}
export interface DailyBoardResponse {
  ok: true;
  date: string;
  top: DailyEntry[];
  total: number;
  /** The asking player's own entry, if they submitted. */
  me: DailyEntry | null;
}

export interface ResizeCodeResponse {
  ok: true;
  codeLength: number;
  /** Positions (in the new code) whose digit changed; must be unlocked. */
  changedPositions: number[];
}

export interface ApiError {
  ok: false;
  error: string;
  /** Present on a length mismatch: the code's real current length. */
  codeLength?: number;
}
