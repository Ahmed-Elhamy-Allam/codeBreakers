/**
 * gameStore — Pinia store that runs the game loop on top of the pure rules
 * in `@/game/engine`: lobby/team management, rounds, pools, scoring,
 * boosters, hints, and realtime event wiring.
 *
 * Authority model:
 *  - The HOST decides phase changes (start, round end, finish) and pushes
 *    compact snapshots. If the host disconnects, the connected player with
 *    the lowest id takes over (everyone computes the same answer).
 *  - Each player owns their own board and broadcasts its changes with a
 *    revision number; pool changes travel as idempotent ledger deltas.
 *  - Secret codes live only in Redis; this store never sees them.
 *
 * Network, API and sound are injected through `deps` so tests can run many
 * stores against an in-memory bus and a fake server.
 */
import { defineStore } from 'pinia';
import { markRaw } from 'vue';
import {
  BOOSTERS,
  DEFAULT_ROOM_CONFIG,
  EMOTE_COOLDOWN_MS,
  EMOTES,
  VARIANTS,
  emptyStats,
  type BoosterType,
  type Effect,
  type RoundKind,
  type ChatMessage,
  type GameEvent,
  type GameNotification,
  type GamePhase,
  type GameState,
  type GuessResult,
  type LeaderboardRow,
  type Player,
  type PlayerBoard,
  type PoolDelta,
  type RoomConfig,
  type Team,
  type TeamId,
  BOOST_STEP,
  MAX_CODE_LENGTH,
  MIN_CODE_LENGTH,
} from '@/types/game';
import * as engine from '@/game/engine';
import { ablyService } from '@/services/ably';
import type { GameTransport } from '@/services/transport';
import { api as httpApi, ApiRequestError, type GameApi } from '@/services/api';
import { chatService, randomAlias } from '@/services/chat';
import { sound as soundService, type SoundPlayer } from '@/services/SoundService';
import { identifyPlayer, setTag, trackEvent } from '@/services/analytics';
import { clearSession, loadSession, saveSession } from '@/services/session';
import { recordGame, type XpResult } from '@/services/profile';

/** Seconds of "3-2-1-GO" before a round's clock starts. */
export const ROUND_COUNTDOWN_MS = 3500;
/** How long a joiner waits for the host's answer before giving up. */
export const JOIN_TIMEOUT_MS = 8000;

export interface StoreDeps {
  transport: GameTransport;
  api: GameApi;
  sound: SoundPlayer;
  /** Non-reactive runtime bits that must not live in Pinia state. */
  runtime: {
    unsubs: (() => void)[];
    resizeChain: Promise<void>;
    joinWaiter: { resolve: () => void } | null;
    timers: Set<ReturnType<typeof setTimeout>>;
  };
}

export function defaultDeps(overrides: Partial<Omit<StoreDeps, 'runtime'>> = {}): StoreDeps {
  return markRaw({
    transport: ablyService,
    api: httpApi,
    sound: soundService,
    ...overrides,
    runtime: { unsubs: [], resizeChain: Promise.resolve(), joinWaiter: null, timers: new Set() },
  });
}

function genId(): string {
  return engine.uid();
}

function genRoomCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 5; i++) code += chars[Math.floor(Math.random() * chars.length)];
  return code;
}

/** One digit off, or every digit present but shuffled: worth an "ooh!". */
export function isNearMiss(r: GuessResult): boolean {
  const len = r.guess.length;
  return !r.solved && (r.correctCount >= len - 1 || r.correctCount + r.presentCount === len);
}

/** Clamp host-entered config to values the game can actually run with. */
export function sanitizeConfig(c: RoomConfig): RoomConfig {
  const clamp = (n: number, lo: number, hi: number, dflt: number) =>
    Number.isFinite(n) ? Math.max(lo, Math.min(hi, Math.round(n))) : dflt;
  const mode = c.mode === 'tries' ? 'tries' : 'time';
  const totalTimeSeconds = clamp(c.totalTimeSeconds, 60, 3600, DEFAULT_ROOM_CONFIG.totalTimeSeconds);
  const totalTries = clamp(c.totalTries, 3, 200, DEFAULT_ROOM_CONFIG.totalTries);
  const pool = mode === 'time' ? totalTimeSeconds : totalTries;
  return {
    mode,
    totalTimeSeconds,
    totalTries,
    teamCount: ([2, 3, 4].includes(c.teamCount) ? c.teamCount : 2) as RoomConfig['teamCount'],
    rounds: clamp(c.rounds, 1, 10, DEFAULT_ROOM_CONFIG.rounds),
    hardMode: Boolean(c.hardMode),
    codeLength: clamp(c.codeLength, MIN_CODE_LENGTH, MAX_CODE_LENGTH, 4),
    // A hint can never cost the whole pool.
    hintCost: clamp(c.hintCost, 1, Math.max(1, pool - 1), mode === 'time' ? 60 : 3),
    lockCorrect: Boolean(c.lockCorrect),
    variant: c.variant && c.variant in VARIANTS ? c.variant : 'classic',
    // Boss Vault is co-op from start to finish: no race at the end.
    suddenDeath: Boolean(c.suddenDeath) && c.variant !== 'bossVault',
  };
}

export interface FloatingEmote {
  id: string;
  playerId: string;
  emoji: string;
  /** Horizontal start position, % of the screen. */
  x: number;
}

interface GameStoreState {
  localPlayerId: string;
  roomCode: string;
  phase: GamePhase;
  config: RoomConfig;
  round: number;
  players: Record<string, Player>;
  teams: Record<string, Team>;
  boards: Record<string, PlayerBoard>;
  teamPools: Record<string, number>;
  ledger: Record<string, PoolDelta>;
  roundStartedAt: number | null;
  finishOrder: string[];
  roundFolded: boolean;
  effects: Record<string, Effect>;
  leaderboard: LeaderboardRow[];
  connecting: boolean;
  error: string | null;
  // UI state
  showBoosterModal: boolean;
  boosterDeadline: number | null;
  /** The power-up cards dealt to us for this crack. */
  boosterHand: BoosterType[];
  /** Reactions currently flying across the screen. */
  emotes: FloatingEmote[];
  lastEmoteAt: number;
  /** Rivals we already warned about being one digit away, this round. */
  closeCallAlerts: Record<string, boolean>;
  /** XP earned for the game that just ended (shown on the podium). */
  xpResult: XpResult | null;
  xpAwarded: boolean;
  guessInFlight: boolean;
  hintInFlight: boolean;
  /** Shared-clock "now", refreshed every tick; drives all countdowns. */
  nowMs: number;
  /** serverTime − localTime, measured on connect. */
  clockOffset: number;
  // Notifications & chat
  notifications: GameNotification[];
  chat: ChatMessage[];
  unreadChat: number;
  chatId: string;
  chatAlias: string;
  chatReady: boolean;
  /** Offline dev mode has no chat backend. */
  chatDisabled: boolean;
  poolFlash: Record<string, { id: string; delta: number; ts: number } | undefined>;
  deps: StoreDeps;
}

export const useGameStore = defineStore('game', {
  state: (): GameStoreState => ({
    localPlayerId: '',
    roomCode: '',
    phase: 'lobby',
    config: { ...DEFAULT_ROOM_CONFIG },
    round: 1,
    players: {},
    teams: {},
    boards: {},
    teamPools: {},
    ledger: {},
    roundStartedAt: null,
    finishOrder: [],
    roundFolded: false,
    effects: {},
    leaderboard: [],
    connecting: false,
    error: null,
    showBoosterModal: false,
    boosterDeadline: null,
    boosterHand: [],
    emotes: [],
    lastEmoteAt: 0,
    closeCallAlerts: {},
    xpResult: null,
    xpAwarded: false,
    guessInFlight: false,
    hintInFlight: false,
    nowMs: Date.now(),
    clockOffset: 0,
    notifications: [],
    chat: [],
    unreadChat: 0,
    chatId: '',
    chatAlias: '',
    chatReady: false,
    chatDisabled: false,
    poolFlash: {},
    deps: defaultDeps(),
  }),

  getters: {
    localPlayer(state): Player | undefined {
      return state.players[state.localPlayerId];
    },
    isHost(state): boolean {
      return state.players[state.localPlayerId]?.isHost ?? false;
    },
    localBoard(state): PlayerBoard | undefined {
      return state.boards[state.localPlayerId];
    },
    playerList(state): Player[] {
      return Object.values(state.players);
    },
    /** Everyone who plays (TV screens excluded). */
    competitors(state): Player[] {
      return Object.values(state.players).filter((p) => !p.spectator);
    },
    spectators(state): Player[] {
      return Object.values(state.players).filter((p) => p.spectator);
    },
    /** This client is a TV screen. */
    isTv(state): boolean {
      return !!state.players[state.localPlayerId]?.spectator;
    },
    /** What the current round plays like. */
    kind(state): RoundKind {
      return engine.roundKind(state.config, state.round);
    },
    activeTeams(state): Team[] {
      return engine
        .activeTeamIds(state.config)
        .map((id) => state.teams[id] ?? engine.makeTeams(4)[id]);
    },
    playersByTeam(state) {
      return (teamId: TeamId): Player[] =>
        Object.values(state.players).filter((p) => p.teamId === teamId && !p.spectator);
    },
    localTeamId(state): TeamId | undefined {
      return state.players[state.localPlayerId]?.teamId;
    },
    /** Live remaining pool for a team (seconds or tries). */
    teamRemaining(state) {
      return (teamId: TeamId): number => engine.teamRemaining(state, teamId, state.nowMs);
    },
    remaining(): number {
      const tid = this.localTeamId;
      return tid ? this.teamRemaining(tid) : 0;
    },
    teamScore(state) {
      return (teamId: TeamId): number => engine.teamScore(state, teamId);
    },
    playerScore(state) {
      return (playerId: string): number => engine.playerScore(state, playerId);
    },
    sortedTeamsByScore(): Team[] {
      return [...this.activeTeams].sort((a, b) => this.teamScore(b.id) - this.teamScore(a.id));
    },
    /** Joined mid-round: watching until the next round deals them a code. */
    isSpectator(state): boolean {
      return state.phase === 'playing' && !state.boards[state.localPlayerId];
    },
    /** Relay: whose turn it is on our team (null outside Relay). */
    relayTurnId(): string | null {
      if (this.kind !== 'relay' || !this.localTeamId) return null;
      return engine.relayTurn(this, this.localTeamId);
    },
    myTurn(): boolean {
      return this.kind !== 'relay' || this.relayTurnId === this.localPlayerId;
    },
    frozenUntil(state): number {
      return engine.effectUntil(state.effects, this.localTeamId, 'freeze', state.nowMs);
    },
    fogUntil(state): number {
      return engine.effectUntil(state.effects, this.localTeamId, 'fog', state.nowMs);
    },
    scrambleUntil(state): number {
      return engine.effectUntil(state.effects, this.localTeamId, 'scramble', state.nowMs);
    },
    /** Effects on a team right now, for badges. */
    teamEffects(state) {
      return (teamId: TeamId) => ({
        frozen: engine.effectUntil(state.effects, teamId, 'freeze', state.nowMs) > 0,
        fogged: engine.effectUntil(state.effects, teamId, 'fog', state.nowMs) > 0,
        scrambled: engine.effectUntil(state.effects, teamId, 'scramble', state.nowMs) > 0,
        shield: !!engine.unusedEffect(state.effects, teamId, 'shield'),
        doubleDown: !!engine.unusedEffect(state.effects, teamId, 'doubleDown'),
      });
    },
    /** Current hint price: drops the longer you've been guessing. */
    hintCost(state): number {
      return engine.hintCostFor(state.config, state.boards[state.localPlayerId]?.attemptsUsed ?? 0);
    },
    /** Guesses to show: your own, or everyone's on a shared code. */
    feed(state): (GuessResult & { by?: string })[] {
      const kind = engine.roundKind(state.config, state.round);
      if (kind === 'relay' || kind === 'boss') return engine.sharedFeed(state, state.localPlayerId, kind);
      return state.boards[state.localPlayerId]?.history ?? [];
    },
    /** Locked slots to show (a shared code shares its locks). */
    displayLocked(state): number[] {
      const kind = engine.roundKind(state.config, state.round);
      if (kind === 'relay' || kind === 'boss') return engine.sharedLocks(state, state.localPlayerId, kind);
      return state.boards[state.localPlayerId]?.lockedPositions ?? [];
    },
    awards(): engine.Award[] {
      return engine.computeAwards(this.playerList);
    },
    /** Ms until the round clock starts (pre-round countdown), else 0. */
    countdownMs(state): number {
      if (state.phase !== 'playing' || state.roundStartedAt == null) return 0;
      return Math.max(0, state.roundStartedAt - state.nowMs);
    },
    canGuess(): boolean {
      const b = this.localBoard;
      return (
        this.phase === 'playing' &&
        !!b &&
        b.status === 'cracking' &&
        this.countdownMs === 0 &&
        this.remaining > 0 &&
        !this.guessInFlight &&
        this.myTurn &&
        this.frozenUntil <= this.nowMs
      );
    },
    lockedValues(): Record<number, number> {
      if (this.kind === 'relay' || this.kind === 'boss') {
        return engine.sharedLockedValues(this, this.localPlayerId, this.kind);
      }
      return engine.lockedValues(this.localBoard);
    },
  },

  actions: {
    // ---------- Infrastructure ----------

    serverNow(): number {
      return Date.now() + this.clockOffset;
    },

    /** Publish without blocking gameplay; retry once on failure. */
    async send(event: GameEvent): Promise<void> {
      try {
        await this.deps.transport.publish(event);
      } catch {
        try {
          await new Promise((r) => setTimeout(r, 400));
          await this.deps.transport.publish(event);
        } catch {
          this.pushNotification({
            kind: 'info',
            title: 'CONNECTION HICCUP',
            message: 'A move may not have reached the others. Reconnecting…',
            icon: '📡',
            color: 'red',
            banner: false,
          });
        }
      }
    },

    event<T extends GameEvent['type']>(
      type: T,
      payload: Extract<GameEvent, { type: T }>['payload'],
    ): Extract<GameEvent, { type: T }> {
      return { type, payload, senderId: this.localPlayerId, ts: this.serverNow() } as Extract<
        GameEvent,
        { type: T }
      >;
    },

    later(fn: () => void, ms: number): void {
      const rt = this.deps.runtime;
      const t = setTimeout(() => {
        rt.timers.delete(t);
        fn();
      }, ms);
      rt.timers.add(t);
    },

    async syncClock(): Promise<void> {
      try {
        const t0 = Date.now();
        const server = await this.deps.transport.serverTime();
        const t1 = Date.now();
        this.clockOffset = Math.round(server - (t0 + t1) / 2);
      } catch {
        this.clockOffset = 0;
      }
      this.nowMs = this.serverNow();
    },

    async connect(roomCode: string): Promise<void> {
      const t = this.deps.transport;
      const rt = this.deps.runtime;
      await t.connect(this.localPlayerId, roomCode);
      rt.unsubs.push(t.onEvent((e) => this.handleEvent(e)));
      rt.unsubs.push(t.onPresence((action, id) => this.handlePresence(action, id)));
      rt.unsubs.push(t.onResync(() => void this.requestResync()));
      await this.syncClock();
      await t.enterPresence(this.players[this.localPlayerId]);
    },

    // ---------- Room lifecycle ----------

    async hostRoom(playerName: string, config: RoomConfig): Promise<string> {
      this.connecting = true;
      this.error = null;
      try {
        const roomCode = genRoomCode();
        this.localPlayerId = genId();
        this.roomCode = roomCode;
        this.config = sanitizeConfig(config);
        this.teams = engine.makeTeams(this.config.teamCount);
        const player: Player = {
          id: this.localPlayerId,
          name: playerName,
          teamId: 'alpha',
          isHost: true,
          connected: true,
          totalScore: 0,
          stats: emptyStats(),
        };
        this.players = { [player.id]: player };
        engine.rebuildMembers(this.teams, this.players);

        identifyPlayer(player.id, player.name);
        setTag('role', 'host');
        setTag('roomCode', roomCode);
        trackEvent('room_hosted');

        await this.connect(roomCode);
        saveSession({ playerId: player.id, roomCode, name: playerName });
        return roomCode;
      } catch (err) {
        this.error = (err as Error).message;
        throw err;
      } finally {
        this.connecting = false;
      }
    },

    /**
     * Join a room and wait until the host has seated us. Fails with a clear
     * message instead of leaving the player in an empty lobby forever when
     * the code is wrong or nobody is hosting.
     */
    async joinRoom(
      playerName: string,
      roomCode: string,
      opts: { playerId?: string; timeoutMs?: number; spectator?: boolean } = {},
    ): Promise<void> {
      this.connecting = true;
      this.error = null;
      const rt = this.deps.runtime;
      try {
        this.localPlayerId = opts.playerId ?? genId();
        this.roomCode = roomCode.trim().toUpperCase();
        const player: Player = {
          id: this.localPlayerId,
          name: playerName,
          teamId: 'alpha',
          isHost: false,
          connected: true,
          totalScore: 0,
          stats: emptyStats(),
          ...(opts.spectator ? { spectator: true } : {}),
        };
        this.players = { [player.id]: player };

        identifyPlayer(player.id, player.name);
        setTag('role', opts.spectator ? 'tv' : 'player');
        setTag('roomCode', this.roomCode);
        trackEvent('room_joined');

        await this.connect(this.roomCode);

        let timer: ReturnType<typeof setTimeout> | undefined;
        const seated = new Promise<void>((resolve, reject) => {
          rt.joinWaiter = { resolve };
          timer = setTimeout(
            () =>
              reject(
                new Error(`Room ${this.roomCode} not found — check the code, or ask the host to open it.`),
              ),
            opts.timeoutMs ?? JOIN_TIMEOUT_MS,
          );
        });
        await this.send(this.event('playerJoined', { player }));
        try {
          await seated;
        } finally {
          if (timer) clearTimeout(timer);
          rt.joinWaiter = null;
        }
        if (!opts.spectator) {
          saveSession({ playerId: this.localPlayerId, roomCode: this.roomCode, name: playerName });
        }
      } catch (err) {
        this.error = (err as Error).message;
        await this.leaveRoom();
        throw err;
      } finally {
        this.connecting = false;
      }
    },

    /** Rejoin the room saved for this tab (after a refresh), if any. */
    async resumeSession(): Promise<boolean> {
      const s = loadSession();
      if (!s || this.roomCode) return false;
      try {
        await this.joinRoom(s.name, s.roomCode, { playerId: s.playerId });
        return true;
      } catch {
        clearSession();
        return false;
      }
    },

    /** Re-announce ourselves so the host re-sends full state. */
    async requestResync(): Promise<void> {
      if (this.isHost) return this.syncState();
      const me = this.players[this.localPlayerId];
      if (me) await this.send(this.event('playerJoined', { player: { ...me, connected: true } }));
    },

    // ---------- Lobby ----------

    async updateConfig(config: RoomConfig): Promise<void> {
      if (!this.isHost || this.phase !== 'lobby') return;
      this.config = sanitizeConfig(config);
      this.teams = engine.makeTeams(this.config.teamCount);
      engine.rebuildMembers(this.teams, this.players);
      await this.syncState();
    },

    async assignTeam(playerId: string, teamId: TeamId): Promise<void> {
      const player = this.players[playerId];
      if (!player || !this.teams[teamId]) return;
      // Changing teams mid-round would corrupt pools; lobby only.
      if (this.phase !== 'lobby') return;
      if (!this.isHost && playerId !== this.localPlayerId) return;
      player.teamId = teamId;
      engine.rebuildMembers(this.teams, this.players);
      this.deps.sound.play('click');
      if (this.isHost) await this.syncState();
      else await this.send(this.event('teamChanged', { playerId, teamId }));
    },

    snapshot(): GameState {
      return {
        roomCode: this.roomCode,
        phase: this.phase,
        config: this.config,
        round: this.round,
        players: this.players,
        teams: this.teams,
        boards: this.boards,
        teamPools: this.teamPools,
        ledger: this.ledger,
        roundStartedAt: this.roundStartedAt,
        finishOrder: this.finishOrder,
        roundFolded: this.roundFolded,
        effects: this.effects,
      };
    },

    /** Host pushes authoritative (compact) state to everyone. */
    async syncState(): Promise<void> {
      if (!this.isHost) return;
      await this.send(this.event('stateSync', { state: engine.compactSnapshot(this.snapshot()) }));
    },

    applyRemoteState(remote: GameState): void {
      const merged = engine.mergeSnapshot(
        JSON.parse(JSON.stringify(this.snapshot())) as GameState,
        remote,
      );
      const me = this.players[this.localPlayerId];
      const seated = !!merged.players[this.localPlayerId];
      // The host hasn't processed our join yet: keep ourselves around.
      if (!seated && me) merged.players[this.localPlayerId] = me;
      engine.rebuildMembers(merged.teams, merged.players);

      const prevRound = this.round;
      const prevPhase = this.phase;
      this.roomCode = merged.roomCode;
      this.phase = merged.phase;
      this.config = merged.config;
      this.round = merged.round;
      this.players = merged.players;
      this.teams = merged.teams;
      this.boards = merged.boards;
      this.teamPools = merged.teamPools;
      this.ledger = merged.ledger;
      this.roundStartedAt = merged.roundStartedAt;
      this.finishOrder = merged.finishOrder;
      this.roundFolded = merged.roundFolded;
      this.effects = merged.effects ?? {};

      if (this.phase !== 'playing' || this.round !== prevRound) {
        this.showBoosterModal = false;
        this.boosterDeadline = null;
        this.boosterHand = [];
      }
      if (this.round !== prevRound || prevPhase !== this.phase) this.closeCallAlerts = {};
      if (this.phase === 'lobby') {
        // Rematch: back to the lobby with a clean slate.
        this.leaderboard = [];
        this.xpResult = null;
        this.xpAwarded = false;
      }
      if (this.phase === 'playing' && (prevPhase !== 'playing' || prevRound !== this.round)) {
        this.deps.sound.play('countdown');
      }
      if (seated) this.deps.runtime.joinWaiter?.resolve();
    },

    // ---------- Game start & rounds ----------

    async startGame(): Promise<void> {
      if (!this.isHost) return;
      this.round = 1;
      const initial = engine.initialPool(this.config);
      const pools: Record<string, number> = {};
      for (const id of engine.activeTeamIds(this.config)) pools[id] = initial;
      this.teamPools = pools;
      for (const p of Object.values(this.players)) {
        p.totalScore = 0;
        p.stats = emptyStats();
      }
      this.xpAwarded = false;
      this.xpResult = null;

      setTag('mode', this.config.mode);
      setTag('variant', this.config.variant);
      setTag('teams', String(this.config.teamCount));
      setTag('rounds', String(this.config.rounds));
      trackEvent('game_started');

      await this.beginRound();
    },

    /**
     * Host deals fresh server codes to every connected player IN PARALLEL
     * (it used to be one request after another, which made big rooms wait
     * seconds at every round start), then starts the clock after a short
     * 3-2-1 countdown.
     */
    async beginRound(): Promise<void> {
      if (!this.isHost) return;
      const round = this.round;
      const kind = engine.roundKind(this.config, round);
      const codeLength = engine.roundCodeLength(this.config, kind);
      const players = Object.values(this.players).filter((p) => p.connected && !p.spectator);
      try {
        // One request per code: solo codes go one per player, shared codes
        // (Relay teams, Boss Vault, sudden death) one per group.
        await Promise.all(
          engine.codeGroups(players, kind).map((ids) =>
            this.deps.api.createCode({
              roomCode: this.roomCode,
              playerId: ids[0],
              ...(ids.length > 1 ? { playerIds: ids } : {}),
              codeLength,
              hardMode: this.config.hardMode,
              round,
              lockCorrect: this.config.lockCorrect,
            }),
          ),
        );
      } catch (err) {
        this.error = `Couldn't deal codes: ${(err as Error).message}`;
        throw err;
      }
      const boards: Record<string, PlayerBoard> = {};
      for (const p of players) boards[p.id] = engine.emptyBoard(p.id, codeLength);
      this.boards = boards;
      this.teamPools = engine.roundPools(this.config, kind, this.teamPools);
      this.effects = {};
      this.closeCallAlerts = {};
      this.ledger = {};
      this.finishOrder = [];
      this.roundFolded = false;
      this.roundStartedAt = this.serverNow() + ROUND_COUNTDOWN_MS;
      this.phase = 'playing';
      this.showBoosterModal = false;
      this.nowMs = this.serverNow();
      this.deps.sound.play('countdown');
      await this.send(this.event('gameStarted', { state: engine.compactSnapshot(this.snapshot()) }));
    },

    async nextRound(): Promise<void> {
      if (!this.isHost || this.phase !== 'roundTransition') return;
      this.round += 1;
      try {
        await this.beginRound();
      } catch {
        this.round -= 1;
      }
    },

    /** Host: close the round, banking pools and scores exactly once. */
    async endRound(): Promise<void> {
      if (!this.isHost || this.phase !== 'playing') return;
      const now = this.serverNow();
      this.teamPools = engine.bankPools(this.snapshot(), now);
      this.ledger = {};
      engine.foldRound(this);
      this.roundStartedAt = null;
      if (this.round >= this.config.rounds) {
        await this.finishGame();
      } else {
        this.phase = 'roundTransition';
        this.showBoosterModal = false;
        await this.syncState();
      }
    },

    async finishGame(): Promise<void> {
      this.phase = 'finished';
      this.showBoosterModal = false;
      this.boosterDeadline = null;
      this.leaderboard = engine.buildLeaderboard(this);
      trackEvent('game_finished');
      this.deps.sound.play(this.isTv || this.winnerIsLocalTeam(this.leaderboard) ? 'victory' : 'defeat');
      this.awardXp();
      if (this.isHost) {
        await this.send(
          this.event('gameFinished', {
            leaderboard: this.leaderboard,
            state: engine.compactSnapshot(this.snapshot()),
          }),
        );
      }
    },

    /** Host-only: end the game now for everyone with scores as they stand. */
    async endGameNow(): Promise<void> {
      if (!this.isHost || this.phase === 'finished' || this.phase === 'lobby') return;
      if (this.phase === 'playing') {
        this.teamPools = engine.bankPools(this.snapshot(), this.serverNow());
        this.ledger = {};
        engine.foldRound(this);
        this.roundStartedAt = null;
      }
      this.pushNotification({
        kind: 'info',
        title: 'GAME OVER',
        message: 'The host ended the game. Final standings are in!',
        icon: '🏁',
        color: 'cyan',
        banner: true,
      });
      await this.finishGame();
    },

    /** Host: skip the rest of the current round (e.g. everyone is stuck). */
    async forceEndRound(): Promise<void> {
      if (!this.isHost || this.phase !== 'playing') return;
      for (const b of Object.values(this.boards)) {
        if (b.status === 'cracking') {
          b.status = 'failed';
          b.roundScore = 0;
        }
        b.boosterPending = false;
      }
      await this.endRound();
    },

    /** Bank XP for the game that just ended (once per game, players only). */
    awardXp(): void {
      const me = this.players[this.localPlayerId];
      if (this.xpAwarded || !me || me.spectator) return;
      this.xpAwarded = true;
      this.xpResult = recordGame({
        won: this.winnerIsLocalTeam(this.leaderboard),
        roundsSolved: me.stats.roundsSolved,
        awards: this.awards.filter((a) => a.playerId === me.id).length,
        name: me.name,
      });
    },

    /** Host: same room, same teams, fresh scores — straight back to the lobby. */
    async rematch(): Promise<void> {
      if (!this.isHost || this.phase !== 'finished') return;
      for (const [id, p] of Object.entries(this.players)) {
        if (!p.connected) {
          delete this.players[id];
          continue;
        }
        p.totalScore = 0;
        p.stats = emptyStats();
      }
      engine.rebuildMembers(this.teams, this.players);
      this.phase = 'lobby';
      this.round = 1;
      this.boards = {};
      this.ledger = {};
      this.effects = {};
      this.teamPools = {};
      this.finishOrder = [];
      this.roundFolded = false;
      this.roundStartedAt = null;
      this.leaderboard = [];
      this.xpResult = null;
      this.xpAwarded = false;
      trackEvent('rematch');
      this.deps.sound.play('go');
      await this.syncState();
    },

    winnerIsLocalTeam(lb: LeaderboardRow[]): boolean {
      const me = this.players[this.localPlayerId];
      return lb.length > 0 && me != null && lb[0].teamId === me.teamId;
    },

    /**
     * Runs after every event and every tick on every client: fails boards
     * whose team ran dry (same answer everywhere, so nobody waits on a
     * message that might never come), and lets the host close the round.
     */
    evaluateRound(): void {
      if (this.phase !== 'playing') return;
      const now = this.serverNow();
      this.nowMs = now;
      for (const id of engine.boardsToFail(this.snapshot(), now)) {
        const b = this.boards[id];
        b.status = 'failed';
        b.roundScore = 0;
        if (id === this.localPlayerId) {
          b.rev += 1;
          this.deps.sound.play('lose');
          this.pushNotification({
            kind: 'failed',
            title: this.config.mode === 'time' ? "TIME'S UP!" : 'OUT OF TRIES!',
            message: 'Your team pool ran dry. Cheer on the others!',
            icon: '💀',
            color: 'red',
            banner: true,
          });
          void this.send(this.event('playerFailed', { playerId: id, round: this.round, rev: b.rev }));
        }
      }
      if (!this.isHost) return;
      if (engine.isRoundComplete(this.snapshot(), now)) {
        void this.endRound();
        return;
      }
      // Sudden death: once someone has cracked it, don't wait long on the rest.
      if (this.kind === 'suddenDeath') {
        const winner = this.boards[this.finishOrder[0] ?? ''];
        if (winner?.solvedAt != null && now - winner.solvedAt > 5000) void this.forceEndRound();
      }
    },

    // ---------- Guessing ----------

    async submitGuess(guess: number[]): Promise<GuessResult | null> {
      if (this.guessInFlight) return null; // double Enter / double click
      this.nowMs = this.serverNow(); // don't trust a throttled background tick
      if (!this.canGuess) return null;
      const me = this.localPlayerId;
      const round = this.round;
      this.guessInFlight = true;
      try {
        // A booster may be resizing our code right now: wait for it.
        await this.deps.runtime.resizeChain;
        let board = this.boards[me];
        if (!board || board.status !== 'cracking') return null;
        if (guess.length !== board.codeLength) return null;

        this.deps.sound.play('submit');
        const result = await this.deps.api.validateGuess({
          roomCode: this.roomCode,
          playerId: me,
          round,
          guess,
          lockedPositions: this.displayLocked,
          attemptNumber: board.attemptsUsed + 1,
        });

        // The round may have ended (or a snapshot replaced our board object)
        // while the request was in flight.
        board = this.boards[me];
        if (round !== this.round || this.phase !== 'playing' || !board) return null;
        if (board.status !== 'cracking') return null;

        const prevLocked = board.lockedPositions.length;
        const prevStreak = board.streak;
        result.by = me;
        result.at = this.serverNow();
        engine.recordGuess(board, result);
        board.rev += 1;
        if (this.config.lockCorrect && result.lockedPositions.length > prevLocked) {
          this.deps.sound.play('lockIn');
        }
        if (board.streak >= 2 && board.streak > prevStreak && !result.solved) {
          this.deps.sound.play('streak');
          this.pushNotification({
            kind: 'info',
            title: `ON FIRE ×${board.streak}`,
            message: 'Every improving guess in a row adds bonus points to your crack.',
            icon: '🔥',
            color: 'yellow',
            banner: false,
          });
        }

        let delta: PoolDelta | undefined;
        if (this.config.mode === 'tries') {
          delta = engine.makeDelta(this.players[me].teamId, -1, 'guess', me);
          engine.applyDelta(this.ledger, delta);
        }
        void this.send(
          this.event('guessMade', { playerId: me, round, result, rev: board.rev, delta }),
        );

        if (result.solved) this.markSolved();
        else this.deps.sound.play(isNearMiss(result) ? 'close' : 'wrong');
        this.evaluateRound();
        return result;
      } catch (err) {
        const data = err instanceof ApiRequestError ? err.data : {};
        const board = this.boards[me];
        if (data.codeLength && board && round === this.round) {
          // Our code changed size under us: adopt the real length.
          engine.applyResize(board, data.codeLength, []);
          board.rev += 1;
          this.pushNotification({
            kind: 'difficultyUp',
            title: 'CODE CHANGED SIZE',
            message: `Your code is now ${data.codeLength} digits. Try again!`,
            icon: '🔀',
            color: 'magenta',
            banner: false,
          });
          void this.send(
            this.event('codeResized', {
              playerId: me,
              round,
              codeLength: data.codeLength,
              changedPositions: [],
              rev: board.rev,
            }),
          );
        } else {
          this.error = (err as Error).message;
          this.pushNotification({
            kind: 'info',
            title: 'GUESS NOT SENT',
            message: (err as Error).message,
            icon: '⚠️',
            color: 'red',
            banner: false,
          });
        }
        return null;
      } finally {
        this.guessInFlight = false;
      }
    },

    markSolved(): void {
      const me = this.localPlayerId;
      const board = this.boards[me];
      const player = this.players[me];
      if (!board || !player || board.status !== 'cracking') return;
      const now = this.serverNow();
      const kind = this.kind;
      const remaining = engine.teamRemaining(this, player.teamId, now);
      board.status = 'solved';
      board.solvedAt = now;
      if (!this.finishOrder.includes(me)) this.finishOrder.push(me);
      const rank = this.finishOrder.indexOf(me) + 1;

      // A waiting Double Down doubles this crack and is used up.
      const effects: Effect[] = [];
      const dd = engine.dealsPowerUps(kind) ? engine.unusedEffect(this.effects, player.teamId, 'doubleDown') : undefined;
      if (dd) {
        const used: Effect = { id: engine.uid(), kind: 'consume', teamId: player.teamId, actorId: me, ref: dd.id };
        engine.addEffects(this.effects, [used]);
        effects.push(used);
      }
      board.clutch = remaining < engine.CLUTCH[this.config.mode];
      board.roundScore = engine.computeRoundScore({
        finishRank: rank,
        remaining,
        mode: this.config.mode,
        hintsUsed: board.hintsUsed.length,
        streak: board.streak,
        double: !!dd,
        suddenDeathWinner: kind === 'suddenDeath' && rank === 1,
      });

      if (engine.dealsPowerUps(kind)) {
        const teammatesCracking =
          kind === 'classic' &&
          this.playersByTeam(player.teamId).some((p) => p.id !== me && this.boards[p.id]?.status === 'cracking');
        this.boosterHand = engine.drawHand(Math.random, {
          hasCrackingTeammate: teammatesCracking,
          allowResize: engine.codeSharing(kind) === 'solo',
          blitz: this.config.variant === 'blitz',
        });
        board.boosterPending = true;
        this.showBoosterModal = true;
        this.boosterDeadline = now + engine.pickSeconds(this.config) * 1000;
      } else {
        board.boosterPending = false;
      }
      board.rev += 1;
      this.deps.sound.play('win');
      if (dd) {
        this.pushNotification({
          kind: 'boost',
          title: 'DOUBLE DOWN!',
          message: `Your crack scored double: +${board.roundScore}.`,
          icon: '✖️2',
          color: 'yellow',
          banner: true,
        });
      }
      if (kind === 'suddenDeath' && rank === 1) {
        this.pushNotification({
          kind: 'solved',
          title: 'SUDDEN DEATH WINNER!',
          message: `First to crack it: +${board.roundScore} points!`,
          icon: '⚔️',
          color: 'yellow',
          banner: true,
        });
      }
      trackEvent('code_solved');
      void this.send(
        this.event('playerSolved', {
          playerId: me,
          round: this.round,
          roundScore: board.roundScore,
          solvedAt: now,
          rev: board.rev,
          effects,
        }),
      );
    },

    /**
     * Someone sharing our code cracked it. Relay / Boss Vault: we cracked it
     * with them (same score, no power-up pick). Sudden death: we were beaten.
     */
    onSharedSolve(solverId: string, roundScore: number, solvedAt: number): void {
      const me = this.localPlayerId;
      const board = this.boards[me];
      const solver = this.players[solverId];
      const mine = this.players[me];
      if (!board || !solver || !mine || board.status !== 'cracking' || solverId === me) return;
      const kind = this.kind;
      const shares =
        (kind === 'relay' && solver.teamId === mine.teamId) || kind === 'boss' || kind === 'suddenDeath';
      if (!shares) return;

      if (kind === 'suddenDeath') {
        board.status = 'failed';
        board.roundScore = 0;
        board.rev += 1;
        this.deps.sound.play('lose');
        this.pushNotification({
          kind: 'failed',
          title: 'BEATEN TO IT!',
          message: `${solver.name} cracked the sudden-death code first.`,
          icon: '⚔️',
          color: 'red',
          banner: true,
        });
        void this.send(this.event('playerFailed', { playerId: me, round: this.round, rev: board.rev }));
        return;
      }

      board.status = 'solved';
      board.solvedAt = solvedAt;
      board.roundScore = roundScore;
      board.assistedBy = solverId;
      board.boosterPending = false;
      board.rev += 1;
      this.deps.sound.play('win');
      this.pushNotification({
        kind: 'solved',
        title: kind === 'boss' ? 'BOSS VAULT CRACKED!' : 'YOUR TEAM CRACKED IT!',
        message: `${solver.name} landed the final guess. +${roundScore} for you too!`,
        icon: kind === 'boss' ? '🐉' : '🤝',
        color: 'green',
        banner: true,
      });
      void this.send(
        this.event('playerSolved', {
          playerId: me,
          round: this.round,
          roundScore,
          solvedAt,
          rev: board.rev,
          assistedBy: solverId,
        }),
      );
    },

    // ---------- Hints ----------

    async buyHint(): Promise<string | null> {
      if (this.hintInFlight) return null;
      const me = this.localPlayerId;
      const board = this.boards[me];
      const tid = this.localTeamId;
      if (!board || board.status !== 'cracking' || !tid || this.phase !== 'playing') return null;
      this.nowMs = this.serverNow();
      const cost = this.hintCost;
      if (this.remaining <= cost) {
        this.pushNotification({
          kind: 'info',
          title: 'NOT ENOUGH IN THE POOL',
          message: `A hint costs ${cost}${this.config.mode === 'time' ? 's' : ' tries'}.`,
          icon: '🪙',
          color: 'yellow',
          banner: false,
        });
        return null;
      }
      const round = this.round;
      this.hintInFlight = true;
      try {
        const hint = await this.deps.api.hint({
          roomCode: this.roomCode,
          playerId: me,
          round,
          previous: [...board.hintsUsed],
        });
        const b = this.boards[me];
        if (!b || round !== this.round || this.phase !== 'playing' || b.status !== 'cracking') return null;
        b.hintsUsed.push(hint);
        b.rev += 1;
        const delta = engine.makeDelta(tid, -cost, 'hint', me);
        engine.applyDelta(this.ledger, delta);
        this.flashPool(tid, -cost);
        this.deps.sound.play('hint');
        trackEvent('hint_purchased');
        void this.send(
          this.event('hintPurchased', { playerId: me, round, teamId: tid, hint, delta, rev: b.rev }),
        );
        this.evaluateRound();
        return hint;
      } catch (err) {
        this.error = (err as Error).message;
        return null;
      } finally {
        this.hintInFlight = false;
      }
    },

    // ---------- Boosters ----------

    async chooseBooster(type: BoosterType, targetPlayerId?: string, auto = false): Promise<void> {
      const me = this.players[this.localPlayerId];
      const board = this.boards[this.localPlayerId];
      if (!this.showBoosterModal || !me || !board || !board.boosterPending) return;
      // Only cards from the dealt hand (an empty hand means an older flow).
      if (this.boosterHand.length && !this.boosterHand.includes(type)) return;
      this.showBoosterModal = false;
      this.boosterDeadline = null;
      this.boosterHand = [];

      const now = this.serverNow();
      const play = engine.playBooster(this.snapshot(), me, type, now);
      for (const d of play.deltas) engine.applyDelta(this.ledger, d);
      engine.addEffects(this.effects, play.effects);
      board.boosterPending = false;
      if (engine.isAttack(type)) board.attacks = (board.attacks ?? 0) + 1;
      board.rev += 1;
      this.announceOwnBooster(type, play);
      trackEvent(`booster_${type}`);

      // Targets are computed BEFORE we broadcast so everyone uses the same
      // board statuses; our own code may be one of them (Mercy on self).
      const targets = engine.resizeTargets(this, this.localPlayerId, type, targetPlayerId, play.blocked);
      await this.send(
        this.event('boosterChosen', {
          playerId: this.localPlayerId,
          round: this.round,
          booster: type,
          targetPlayerId,
          deltas: play.deltas,
          rev: board.rev,
          auto,
          effects: play.effects,
          blocked: play.blocked,
        }),
      );
      for (const t of targets) if (t.playerId === this.localPlayerId) this.queueResize(t.delta);
      this.evaluateRound();
    },

    /** AFK on the power-up screen: play the first card that needs no target. */
    autoPickBooster(): void {
      const me = this.players[this.localPlayerId];
      const hand = this.boosterHand.length ? this.boosterHand : (['teamBoost'] as BoosterType[]);
      const pick = hand.find((t) => !BOOSTERS[t].needsTeammate) ?? hand[0];
      const target = BOOSTERS[pick].needsTeammate && me
        ? this.playersByTeam(me.teamId).find((p) => p.id !== me.id && this.boards[p.id]?.status === 'cracking')?.id
        : undefined;
      void this.chooseBooster(pick, target, true);
    },

    /** Feedback for the power-up WE just played. */
    announceOwnBooster(type: BoosterType, play: engine.BoosterPlay): void {
      const me = this.players[this.localPlayerId];
      if (!me) return;
      const unit = this.config.mode === 'time' ? 's' : ' tries';
      const b = BOOSTERS[type];
      const blockedNote = play.blocked.length
        ? ` ${play.blocked.length === 1 ? 'A shield' : `${play.blocked.length} shields`} soaked part of it!`
        : '';
      const n = (message: string, color: GameNotification['color'], kind: GameNotification['kind'] = 'info') =>
        this.pushNotification({ kind, title: b.label.toUpperCase() + '!', message: message + blockedNote, icon: b.icon, color, banner: true });
      switch (type) {
        case 'teamBoost':
          this.flashPool(me.teamId, BOOST_STEP[this.config.mode]);
          n(`+${BOOST_STEP[this.config.mode]}${unit} to your team.`, 'green', 'boost');
          this.deps.sound.play('powerup');
          break;
        case 'sabotage':
          n(`−${BOOST_STEP[this.config.mode]}${unit} from every enemy team.`, 'red', 'sabotage');
          this.deps.sound.play('sabotage');
          break;
        case 'difficultyUp':
          n('Every enemy code still in play just grew a digit.', 'magenta', 'difficultyUp');
          this.deps.sound.play('sabotage');
          break;
        case 'freeze':
          n('Enemy keypads are frozen solid for 8 seconds.', 'cyan', 'sabotage');
          this.deps.sound.play('freeze');
          break;
        case 'fog':
          n('Enemies can’t see their clues for 12 seconds.', 'magenta', 'sabotage');
          this.deps.sound.play('whoosh');
          break;
        case 'scramble':
          n('Enemy keypads are scrambled for 15 seconds.', 'magenta', 'sabotage');
          this.deps.sound.play('sabotage');
          break;
        case 'steal': {
          const gain = play.deltas.find((d) => d.teamId === me.teamId)?.delta ?? 0;
          if (gain) this.flashPool(me.teamId, gain);
          n(gain ? `You swiped ${gain}${unit} from the leaders.` : 'Nothing to steal this time.', 'yellow', 'boost');
          this.deps.sound.play('steal');
          break;
        }
        case 'shield':
          n('Your team is protected from the next attack.', 'cyan', 'boost');
          this.deps.sound.play('shield');
          break;
        case 'doubleDown':
          n('Your team’s next crack scores double.', 'yellow', 'boost');
          this.deps.sound.play('powerup');
          break;
        case 'mercy':
        case 'xray':
          this.deps.sound.play('powerup');
          break;
      }
    },

    /** A teammate played X-Ray on us: ask the server for one digit. */
    async receiveXray(actorId: string): Promise<void> {
      const me = this.localPlayerId;
      const board = this.boards[me];
      if (!board || board.status !== 'cracking') return;
      const round = this.round;
      const revealed = board.reveals
        .map((r) => /slot (\d+)/i.exec(r)?.[1])
        .filter((x): x is string => !!x)
        .map((x) => Number(x) - 1);
      try {
        const { hint } = await this.deps.api.xray({
          roomCode: this.roomCode,
          playerId: me,
          round,
          known: [...new Set([...this.displayLocked, ...revealed])],
        });
        const b = this.boards[me];
        if (!b || round !== this.round || b.status !== 'cracking') return;
        b.reveals.push(hint);
        b.rev += 1;
        this.deps.sound.play('hint');
        this.pushNotification({
          kind: 'hint',
          title: 'X-RAY!',
          message: `${this.players[actorId]?.name ?? 'A teammate'} scanned your code. ${hint}`,
          icon: '🔍',
          color: 'cyan',
          banner: true,
        });
      } catch {
        /* the reveal is a bonus; ignore failures */
      }
    },

    /**
     * Resize OUR code on the server, one request at a time. The board only
     * changes once the server confirms, so the screen and the server can no
     * longer disagree (the old code changed the screen first; if the request
     * failed or two raced, every later guess was rejected).
     */
    queueResize(delta: number): void {
      const rt = this.deps.runtime;
      const me = this.localPlayerId;
      rt.resizeChain = rt.resizeChain
        .then(async () => {
          const round = this.round;
          const board = this.boards[me];
          if (!board || board.status !== 'cracking' || this.phase !== 'playing') return;
          const target = engine.clampCodeLength(board.codeLength + delta);
          if (target === board.codeLength) return;
          const res = await this.deps.api.resizeCode({
            roomCode: this.roomCode,
            playerId: me,
            round,
            newLength: target,
          });
          const b = this.boards[me];
          if (!b || round !== this.round) return;
          // Older API deployments don't send changedPositions.
          const changed = res.changedPositions ?? [];
          engine.applyResize(b, res.codeLength, changed);
          b.rev += 1;
          await this.send(
            this.event('codeResized', {
              playerId: me,
              round,
              codeLength: res.codeLength,
              changedPositions: changed,
              rev: b.rev,
            }),
          );
        })
        .catch((err: Error) => {
          this.pushNotification({
            kind: 'info',
            title: 'RESIZE FAILED',
            message: `${err.message} Your code keeps its current size.`,
            icon: '⚠️',
            color: 'red',
            banner: false,
          });
        });
    },

    // ---------- Presence & host migration ----------

    handlePresence(action: 'enter' | 'leave', playerId: string): void {
      const p = this.players[playerId];
      if (!p) return;
      if (action === 'enter') {
        p.connected = true;
        return;
      }
      if (playerId === this.localPlayerId) return;
      p.connected = false;
      if (this.phase === 'lobby' && this.isHost) {
        // Clear lobby ghosts; a refresh re-adds them on rejoin.
        delete this.players[playerId];
        engine.rebuildMembers(this.teams, this.players);
        void this.syncState();
        return;
      }
      if (p.isHost) this.migrateHost();
      this.evaluateRound();
    },

    /** Host left: everyone elects the same new host; that player takes over. */
    migrateHost(): void {
      const newHost = engine.electHost(this.players);
      if (!newHost) return;
      for (const pl of Object.values(this.players)) pl.isHost = pl.id === newHost;
      if (newHost === this.localPlayerId) {
        this.pushNotification({
          kind: 'info',
          title: "YOU'RE THE HOST NOW",
          message: 'The host left, so you are running the room.',
          icon: '👑',
          color: 'yellow',
          banner: true,
        });
        void this.syncState();
        this.evaluateRound();
      }
    },

    // ---------- Inbound events ----------

    handleEvent(e: GameEvent): void {
      if (!e || e.senderId === this.localPlayerId) return; // own echo
      const roundOk = (r: number) => r === this.round && this.phase === 'playing';

      switch (e.type) {
        case 'stateSync':
        case 'gameStarted':
          this.applyRemoteState(e.payload.state);
          break;

        case 'gameFinished':
          this.applyRemoteState(e.payload.state);
          this.phase = 'finished';
          this.leaderboard = e.payload.leaderboard;
          this.showBoosterModal = false;
          this.deps.sound.play(this.isTv || this.winnerIsLocalTeam(this.leaderboard) ? 'victory' : 'defeat');
          this.awardXp();
          break;

        case 'playerJoined': {
          const incoming = e.payload.player;
          const existing = this.players[incoming.id];
          if (existing) {
            existing.connected = true;
            existing.name = incoming.name;
            if (existing.isHost && incoming.id !== this.localPlayerId && this.isHost) {
              // The old host came back after we took over: they rejoin as a player.
              existing.isHost = false;
            }
          } else if (this.isHost) {
            this.players[incoming.id] = {
              ...incoming,
              isHost: false,
              connected: true,
              teamId: engine.smallestTeam(this.teams, this.players),
              totalScore: 0,
              stats: emptyStats(),
            };
            engine.rebuildMembers(this.teams, this.players);
          }
          if (this.isHost) void this.syncState();
          break;
        }

        case 'playerLeft':
          this.handlePresence('leave', e.payload.playerId);
          break;

        case 'teamChanged':
          if (this.isHost && e.payload.playerId === e.senderId) {
            void this.assignTeam(e.payload.playerId, e.payload.teamId);
          }
          break;

        case 'configUpdated':
          break; // config travels in stateSync

        case 'guessMade': {
          if (!roundOk(e.payload.round)) break;
          if (e.payload.delta) engine.applyDelta(this.ledger, e.payload.delta);
          const b = this.boards[e.payload.playerId];
          const r = e.payload.result;
          if (b && r.attemptNumber > b.attemptsUsed) {
            engine.recordGuess(b, { ...r, by: r.by ?? e.payload.playerId, at: r.at ?? e.ts });
            b.rev = Math.max(b.rev, e.payload.rev);
            this.warnCloseCall(e.payload.playerId);
          }
          break;
        }

        case 'playerSolved': {
          if (!roundOk(e.payload.round)) break;
          const { playerId, roundScore, solvedAt, rev } = e.payload;
          const assistedBy = e.payload.assistedBy ?? null;
          engine.addEffects(this.effects, e.payload.effects);
          const b = this.boards[playerId];
          if (b && b.rev <= rev) {
            b.status = 'solved';
            b.roundScore = roundScore;
            b.solvedAt = solvedAt;
            b.boosterPending = !assistedBy && engine.dealsPowerUps(this.kind);
            b.assistedBy = assistedBy;
            b.rev = rev;
          }
          if (assistedBy) break; // a passenger on a shared code: already announced
          if (!this.finishOrder.includes(playerId)) this.finishOrder.push(playerId);
          this.onSharedSolve(playerId, roundScore, solvedAt);
          const p = this.players[playerId];
          const me = this.players[this.localPlayerId];
          if (p && me && (this.kind === 'classic' || (this.kind === 'relay' && p.teamId !== me.teamId))) {
            const sameTeam = p.teamId === me.teamId;
            this.deps.sound.play(sameTeam ? 'teamSolved' : 'rivalSolved');
            this.pushNotification({
              kind: 'solved',
              title: sameTeam ? 'TEAMMATE CRACKED IT!' : 'RIVAL CRACKED IT',
              message: `${p.name} solved their code (+${roundScore}).`,
              icon: sameTeam ? '🎉' : '🏁',
              color: sameTeam ? 'green' : 'yellow',
              banner: false,
            });
          }
          break;
        }

        case 'playerFailed': {
          if (!roundOk(e.payload.round)) break;
          const b = this.boards[e.payload.playerId];
          if (b && b.status !== 'solved') {
            b.status = 'failed';
            b.roundScore = 0;
            b.rev = Math.max(b.rev, e.payload.rev);
          }
          break;
        }

        case 'hintPurchased': {
          if (!roundOk(e.payload.round)) break;
          const fresh = engine.applyDelta(this.ledger, e.payload.delta);
          const hb = this.boards[e.payload.playerId];
          if (hb) {
            if (!hb.hintsUsed.includes(e.payload.hint)) hb.hintsUsed.push(e.payload.hint);
            hb.rev = Math.max(hb.rev, e.payload.rev);
          }
          const hp = this.players[e.payload.playerId];
          const me = this.players[this.localPlayerId];
          if (fresh && hp && me && hp.teamId === me.teamId) {
            this.flashPool(e.payload.teamId, e.payload.delta.delta);
            this.pushNotification({
              kind: 'hint',
              title: 'TEAMMATE BOUGHT A HINT',
              message: `${hp.name} spent ${-e.payload.delta.delta}${this.config.mode === 'time' ? 's' : ' tries'} of your pool.`,
              icon: '🧩',
              color: 'yellow',
              banner: false,
            });
          }
          break;
        }

        case 'boosterChosen': {
          if (!roundOk(e.payload.round)) break;
          const { playerId: actorId, booster, targetPlayerId, deltas, rev } = e.payload;
          const blocked = e.payload.blocked ?? [];
          for (const d of deltas) engine.applyDelta(this.ledger, d);
          engine.addEffects(this.effects, e.payload.effects);
          const ab = this.boards[actorId];
          if (ab) {
            ab.boosterPending = false;
            if (engine.isAttack(booster)) ab.attacks = (ab.attacks ?? 0) + 1;
            ab.rev = Math.max(ab.rev, rev);
          }
          const targets = engine.resizeTargets(this, actorId, booster, targetPlayerId, blocked);
          for (const t of targets) if (t.playerId === this.localPlayerId) this.queueResize(t.delta);
          if (booster === 'xray' && targetPlayerId === this.localPlayerId) void this.receiveXray(actorId);
          this.notifyBooster(actorId, booster, targetPlayerId, deltas, blocked);
          break;
        }

        case 'emote':
          this.pushEmote(e.payload.playerId, e.payload.emoji);
          break;

        case 'codeResized': {
          if (!roundOk(e.payload.round)) break;
          const b = this.boards[e.payload.playerId];
          if (b && e.payload.rev >= b.rev) {
            engine.applyResize(b, e.payload.codeLength, e.payload.changedPositions);
            b.rev = e.payload.rev;
          }
          break;
        }
      }
      this.evaluateRound();
    },

    // ---------- Notifications ----------

    pushNotification(n: Omit<GameNotification, 'id' | 'ts'>): void {
      const note: GameNotification = { ...n, id: engine.uid(), ts: Date.now() };
      this.notifications.push(note);
      // Keep the screen readable when lots happens at once.
      if (this.notifications.length > 6) this.notifications = this.notifications.slice(-6);
      this.later(() => this.dismissNotification(note.id), note.banner ? 3200 : 3000);
    },

    dismissNotification(id: string): void {
      this.notifications = this.notifications.filter((n) => n.id !== id);
    },

    flashPool(teamId: TeamId, delta: number): void {
      if (delta === 0) return;
      const id = engine.uid();
      this.poolFlash[teamId] = { id, delta, ts: Date.now() };
      this.later(() => {
        if (this.poolFlash[teamId]?.id === id) this.poolFlash[teamId] = undefined;
      }, 1600);
    },

    /** Raise a notification for someone else's booster, relative to us. */
    notifyBooster(
      actorId: string,
      booster: BoosterType,
      targetPlayerId: string | undefined,
      deltas: PoolDelta[] = [],
      blocked: TeamId[] = [],
    ): void {
      const me = this.players[this.localPlayerId];
      const actor = this.players[actorId];
      if (!me || !actor || me.spectator) return;
      if (blocked.includes(me.teamId)) {
        this.pushNotification({
          kind: 'boost',
          title: 'SHIELD BLOCKED IT!',
          message: `Your shield soaked ${actor.name}'s ${BOOSTERS[booster].label}.`,
          icon: '🛡️',
          color: 'cyan',
          banner: true,
        });
        this.deps.sound.play('shield');
        return;
      }
      const sameTeam = actor.teamId === me.teamId;
      const step = BOOST_STEP[this.config.mode];
      const unit = this.config.mode === 'time' ? 's' : ' tries';
      const actorTeam = this.teams[actor.teamId]?.name ?? 'A rival team';
      const myCracking = this.boards[this.localPlayerId]?.status === 'cracking';

      switch (booster) {
        case 'teamBoost':
          if (sameTeam) {
            this.flashPool(me.teamId, +step);
            this.pushNotification({
              kind: 'boost',
              title: 'TEAM BOOST!',
              message: `${actor.name} added +${step}${unit} to your team.`,
              icon: '⚡',
              color: 'green',
              banner: true,
            });
            this.deps.sound.play('powerup');
          }
          break;
        case 'sabotage':
          if (!sameTeam) {
            this.flashPool(me.teamId, -step);
            this.pushNotification({
              kind: 'sabotage',
              title: 'SABOTAGED!',
              message: `${actorTeam} ripped −${step}${unit} from your team!`,
              icon: '💣',
              color: 'red',
              banner: true,
            });
            this.deps.sound.play('hit');
          }
          break;
        case 'difficultyUp':
          if (!sameTeam && myCracking) {
            this.pushNotification({
              kind: 'difficultyUp',
              title: 'CODE SCRAMBLED!',
              message: `${actorTeam} added a digit to your code!`,
              icon: '🔥',
              color: 'magenta',
              banner: true,
            });
            this.deps.sound.play('hit');
          }
          break;
        case 'mercy': {
          const target = targetPlayerId ?? actorId;
          if (target === this.localPlayerId && myCracking) {
            this.pushNotification({
              kind: 'mercy',
              title: 'MERCY GRANTED',
              message: `${actor.name} removed a digit from your code!`,
              icon: '🕊️',
              color: 'cyan',
              banner: true,
            });
            this.deps.sound.play('powerup');
          }
          break;
        }
        case 'freeze':
        case 'fog':
        case 'scramble': {
          if (sameTeam) break;
          const text = {
            freeze: { title: 'FROZEN!', message: `${actorTeam} froze your keypad for 8s!`, icon: '🧊', sound: 'freeze' },
            fog: { title: 'FOGGED!', message: `${actorTeam} hid your clues for 12s!`, icon: '🌫️', sound: 'hit' },
            scramble: { title: 'SCRAMBLED!', message: `${actorTeam} shuffled your keypad for 15s!`, icon: '🔀', sound: 'hit' },
          }[booster];
          this.pushNotification({ kind: 'sabotage', title: text.title, message: text.message, icon: text.icon, color: 'magenta', banner: true });
          this.deps.sound.play(text.sound as 'freeze' | 'hit');
          break;
        }
        case 'steal': {
          const lost = deltas.find((d) => d.teamId === me.teamId && d.delta < 0);
          const gained = deltas.find((d) => d.teamId === me.teamId && d.delta > 0);
          if (lost) {
            this.flashPool(me.teamId, lost.delta);
            this.pushNotification({
              kind: 'sabotage',
              title: 'STOLEN!',
              message: `${actorTeam} swiped ${-lost.delta}${unit} from your team!`,
              icon: '🦹',
              color: 'red',
              banner: true,
            });
            this.deps.sound.play('steal');
          } else if (gained) {
            this.flashPool(me.teamId, gained.delta);
            this.pushNotification({
              kind: 'boost',
              title: 'HEIST!',
              message: `${actor.name} stole ${gained.delta}${unit} for your team.`,
              icon: '🦹',
              color: 'green',
              banner: false,
            });
            this.deps.sound.play('steal');
          }
          break;
        }
        case 'shield':
          if (sameTeam) {
            this.pushNotification({ kind: 'boost', title: 'SHIELD UP!', message: `${actor.name} shielded your team from the next attack.`, icon: '🛡️', color: 'cyan', banner: false });
            this.deps.sound.play('shield');
          }
          break;
        case 'doubleDown':
          if (sameTeam) {
            this.pushNotification({ kind: 'boost', title: 'DOUBLE DOWN!', message: `${actor.name} set it up: your team's next crack scores double.`, icon: '✖️2', color: 'yellow', banner: false });
            this.deps.sound.play('powerup');
          }
          break;
        case 'xray':
          break; // the target hears about it in receiveXray
      }
    },

    /** Warn when a rival is one digit away from cracking (once per rival per round). */
    warnCloseCall(playerId: string): void {
      const me = this.players[this.localPlayerId];
      const p = this.players[playerId];
      const b = this.boards[playerId];
      if (!me || !p || !b || b.status !== 'cracking' || this.closeCallAlerts[playerId]) return;
      if (p.teamId === me.teamId || this.kind === 'boss') return;
      if (b.bestCorrect < b.codeLength - 1 || b.codeLength < 3) return;
      this.closeCallAlerts[playerId] = true;
      this.pushNotification({
        kind: 'info',
        title: 'CLOSE CALL!',
        message: `${p.name} is one digit away from cracking it!`,
        icon: '⚠️',
        color: 'red',
        banner: false,
      });
      this.deps.sound.play('alarm');
    },

    // ---------- Emotes ----------

    /** Fling a reaction across everyone's screen. */
    async sendEmote(emoji: string): Promise<void> {
      if (!this.roomCode || !this.localPlayerId) return;
      if (!(EMOTES as readonly string[]).includes(emoji)) return;
      const now = Date.now();
      if (now - this.lastEmoteAt < EMOTE_COOLDOWN_MS) return;
      this.lastEmoteAt = now;
      this.pushEmote(this.localPlayerId, emoji);
      await this.send(this.event('emote', { playerId: this.localPlayerId, emoji }));
    },

    pushEmote(playerId: string, emoji: string): void {
      if (!(EMOTES as readonly string[]).includes(emoji)) return;
      const e: FloatingEmote = { id: engine.uid(), playerId, emoji, x: 8 + Math.random() * 84 };
      this.emotes.push(e);
      if (this.emotes.length > 24) this.emotes = this.emotes.slice(-24);
      this.deps.sound.play('emote');
      this.later(() => {
        this.emotes = this.emotes.filter((x) => x.id !== e.id);
      }, 2600);
    },

    // ---------- Chat (global channel, available everywhere) ----------

    async initChat(): Promise<void> {
      if (this.chatDisabled) return;
      if (!this.chatId) this.chatId = genId();
      if (!this.chatAlias) this.chatAlias = randomAlias();
      try {
        await chatService.connect(this.chatId);
        chatService.onMessage((m) => this.receiveChat(m));
        this.chatReady = true;
      } catch {
        this.chatReady = false;
      }
    },

    chatDisplayName(): string {
      const me = this.players[this.localPlayerId];
      return me?.name || this.chatAlias || 'Anonymous';
    },

    async sendChat(text: string): Promise<void> {
      const trimmed = text.trim().slice(0, 200);
      if (!trimmed) return;
      if (!this.chatReady) await this.initChat();
      const me = this.players[this.localPlayerId];
      const message: ChatMessage = {
        id: engine.uid(),
        playerId: me?.id || this.chatId,
        playerName: this.chatDisplayName(),
        teamId: me?.teamId,
        text: trimmed,
        ts: Date.now(),
        anonymous: !me,
      };
      this.chat.push(message);
      if (this.chat.length > 200) this.chat = this.chat.slice(-200);
      await chatService.publish(message);
    },

    receiveChat(message: ChatMessage): void {
      if (message.playerId === (this.players[this.localPlayerId]?.id || this.chatId)) return;
      if (this.chat.some((m) => m.id === message.id)) return;
      this.chat.push(message);
      if (this.chat.length > 200) this.chat = this.chat.slice(-200);
      this.unreadChat += 1;
    },

    clearUnreadChat(): void {
      this.unreadChat = 0;
    },

    // ---------- Clock ----------

    tick(): void {
      this.nowMs = this.serverNow();
      if (
        this.showBoosterModal &&
        this.boosterDeadline != null &&
        this.nowMs >= this.boosterDeadline
      ) {
        // AFK on the booster screen: auto-pick so the round isn't held up.
        this.autoPickBooster();
      }
      this.evaluateRound();
    },

    async leaveRoom(): Promise<void> {
      const rt = this.deps.runtime;
      rt.unsubs.forEach((u) => u());
      rt.unsubs = [];
      rt.timers.forEach((t) => clearTimeout(t));
      rt.timers.clear();
      rt.resizeChain = Promise.resolve();
      try {
        await this.deps.transport.disconnect();
      } catch {
        /* ignore */
      }
      this.roomCode = '';
    },

    reset(): void {
      void this.leaveRoom();
      clearSession();
      // Keep injected deps and the global chat across games.
      const keep = {
        deps: this.deps,
        chatId: this.chatId,
        chatAlias: this.chatAlias,
        chat: this.chat,
        chatReady: this.chatReady,
        chatDisabled: this.chatDisabled,
      };
      this.$reset();
      Object.assign(this, keep);
    },
  },
});
