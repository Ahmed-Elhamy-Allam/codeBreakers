<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { useGameStore } from '@/stores/gameStore';
import { TEAM_META, ROUND_OPTIONS, VARIANTS, type GameMode, type GameVariant, type TeamId, type RoomConfig } from '@/types/game';
import EmoteBar from '@/components/EmoteBar.vue';
import { sound } from '@/services/SoundService';
import { avatarFor, teamClass } from '@/ui/teamStyle';

const router = useRouter();
const store = useGameStore();

onMounted(() => {
  if (!store.roomCode) void router.push('/');
  else if (store.isTv) void router.push('/tv');
  else if (store.phase !== 'lobby') void router.push('/game');
});

// Local editable copy of config (host only).
const cfg = reactive<RoomConfig>({ ...store.config });
watch(
  () => store.config,
  (c) => Object.assign(cfg, c),
  { deep: true },
);

const activeTeams = computed(() => store.activeTeams);
const starting = ref(false);
const copied = ref(false);

async function pushConfig(): Promise<void> {
  await store.updateConfig({ ...cfg });
  sound.play('click');
}

function setMode(m: GameMode): void {
  cfg.mode = m;
  cfg.hintCost = m === 'time' ? 60 : 3;
  void pushConfig();
}

function setVariant(v: GameVariant): void {
  cfg.variant = v;
  if (v === 'bossVault') cfg.suddenDeath = false;
  void pushConfig();
}

function setField<K extends keyof RoomConfig>(key: K, value: RoomConfig[K]): void {
  cfg[key] = value;
  void pushConfig();
}

async function joinTeam(teamId: TeamId): Promise<void> {
  await store.assignTeam(store.localPlayerId, teamId);
}

// Drag & drop (host)
function onDragStart(ev: DragEvent, playerId: string): void {
  ev.dataTransfer?.setData('text/plain', playerId);
}
function onDrop(ev: DragEvent, teamId: TeamId): void {
  const playerId = ev.dataTransfer?.getData('text/plain');
  if (playerId && store.isHost) void store.assignTeam(playerId, teamId);
}

async function start(): Promise<void> {
  starting.value = true;
  try {
    await store.startGame();
    await router.push('/game');
  } catch {
    /* store.error is shown */
  } finally {
    starting.value = false;
  }
}

watch(
  () => store.phase,
  (p) => {
    if (p === 'playing') void router.push('/game');
  },
);

function copyCode(): void {
  void navigator.clipboard?.writeText(store.roomCode);
  sound.play('click');
  copied.value = true;
  window.setTimeout(() => (copied.value = false), 1500);
}

function leave(): void {
  store.reset();
  void router.push('/');
}

const poolLabel = computed(() => {
  if (store.config.variant === 'blitz') return store.config.mode === 'time' ? '1 min / round' : '8 tries / round';
  return store.config.mode === 'time'
    ? `${Math.round(store.config.totalTimeSeconds / 60)} min`
    : `${store.config.totalTries} tries`;
});
</script>

<template>
  <div class="mx-auto max-w-6xl">
    <!-- Room ticket -->
    <div class="card mb-6 flex flex-wrap items-center justify-between gap-4 overflow-hidden p-5 sm:p-6">
      <div class="flex items-center gap-4">
        <div class="hidden h-16 w-16 items-center justify-center rounded-2xl bg-arcade-pink text-4xl shadow-[0_5px_0_0_#a8155c] sm:flex">
          🎟️
        </div>
        <div>
          <p class="label mb-0">Room code — share it!</p>
          <button
            class="group flex items-center gap-3 font-display text-5xl tracking-[0.25em] text-arcade-yellow"
            title="Copy room code"
            @click="copyCode"
          >
            <span class="title-stroke">{{ store.roomCode }}</span>
            <span class="chip text-[10px] group-hover:border-arcade-yellow">{{ copied ? '✓ copied' : 'copy' }}</span>
          </button>
        </div>
      </div>
      <div class="flex items-center gap-3">
        <span class="chip">👥 {{ store.competitors.length }} in room</span>
        <span v-if="store.spectators.length" class="chip border-arcade-cyan text-arcade-cyan">📺 {{ store.spectators.length }} TV</span>
        <span v-if="store.isHost" class="chip border-arcade-yellow text-arcade-yellow">👑 You're host</span>
        <button class="btn-ghost btn-sm" @click="leave">Leave</button>
      </div>
    </div>

    <div class="grid gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
      <!-- Settings -->
      <section class="card p-5 sm:p-6">
        <h2 class="mb-1 font-display text-2xl">⚙️ Game settings</h2>
        <p class="mb-5 text-sm text-ink-300">
          {{ store.isHost ? 'Tweak the rules, then hit start.' : 'Only the host can change these.' }}
        </p>
        <fieldset :disabled="!store.isHost" class="space-y-5 disabled:opacity-70">
          <div>
            <p class="label">Game type <span class="ml-1 rounded-full bg-arcade-pink px-1.5 text-[10px] text-white">NEW</span></p>
            <div class="grid grid-cols-2 gap-2">
              <button
                v-for="(v, id) in VARIANTS"
                :key="id"
                class="rounded-2xl border-2 px-3 py-2 text-left transition"
                :class="cfg.variant === id ? 'border-arcade-yellow bg-arcade-yellow/15 shadow-glow-yellow' : 'border-ink-600 bg-ink-900/60 hover:border-ink-400'"
                :aria-pressed="cfg.variant === id"
                @click="setVariant(id)"
              >
                <span class="block font-display text-lg" :class="cfg.variant === id ? 'text-arcade-yellow' : 'text-ink-100'">{{ v.icon }} {{ v.label }}</span>
                <span class="block text-xs text-ink-300">{{ v.blurb }}</span>
              </button>
            </div>
          </div>

          <div>
            <p class="label">Clock</p>
            <div class="grid grid-cols-2 gap-2">
              <button
                v-for="m in [{ id: 'time', icon: '⏱️', label: 'Time' }, { id: 'tries', icon: '🎯', label: 'Tries' }] as const"
                :key="m.id"
                class="rounded-2xl border-2 py-3 font-display text-lg transition"
                :class="cfg.mode === m.id ? 'border-arcade-cyan bg-arcade-cyan/15 text-arcade-cyan shadow-glow-cyan' : 'border-ink-600 bg-ink-900/60 text-ink-300 hover:border-ink-400'"
                @click="setMode(m.id)"
              >
                {{ m.icon }} {{ m.label }}
              </button>
            </div>
          </div>

          <div class="grid grid-cols-2 gap-3">
            <div v-if="cfg.variant === 'blitz'" class="flex items-center rounded-2xl border-2 border-dashed border-arcade-yellow/60 p-3 text-sm font-semibold text-arcade-yellow">
              ⚡ Blitz: {{ cfg.mode === 'time' ? '60 seconds' : '8 tries' }} per team, every round.
            </div>
            <div v-else-if="cfg.mode === 'time'">
              <label class="label" for="cfg-minutes">Team clock (min)</label>
              <input
                id="cfg-minutes"
                type="number"
                min="1"
                max="60"
                :value="Math.round(cfg.totalTimeSeconds / 60)"
                class="input-game"
                @change="setField('totalTimeSeconds', (($event.target as HTMLInputElement).valueAsNumber || 10) * 60)"
              />
            </div>
            <div v-else>
              <label class="label" for="cfg-tries">Team tries</label>
              <input
                id="cfg-tries"
                type="number"
                min="3"
                max="200"
                :value="cfg.totalTries"
                class="input-game"
                @change="setField('totalTries', ($event.target as HTMLInputElement).valueAsNumber)"
              />
            </div>
            <div>
              <label class="label" for="cfg-hint">Hint cost ({{ cfg.mode === 'time' ? 'sec' : 'tries' }})</label>
              <input
                id="cfg-hint"
                type="number"
                min="1"
                :value="cfg.hintCost"
                class="input-game"
                @change="setField('hintCost', ($event.target as HTMLInputElement).valueAsNumber)"
              />
            </div>
          </div>

          <div>
            <p class="label">Teams</p>
            <div class="grid grid-cols-3 gap-2">
              <button
                v-for="n in [2, 3, 4] as const"
                :key="n"
                class="rounded-2xl border-2 py-2 font-display text-xl transition"
                :class="cfg.teamCount === n ? 'border-arcade-yellow bg-arcade-yellow/15 text-arcade-yellow' : 'border-ink-600 bg-ink-900/60 text-ink-300 hover:border-ink-400'"
                @click="setField('teamCount', n)"
              >
                {{ n }}
              </button>
            </div>
          </div>

          <div class="grid grid-cols-2 gap-3">
            <div>
              <p class="label">Rounds</p>
              <div class="grid grid-cols-3 gap-1.5">
                <button
                  v-for="n in ROUND_OPTIONS"
                  :key="n"
                  class="rounded-xl border-2 py-2 font-display text-lg transition"
                  :class="cfg.rounds === n ? 'border-arcade-pink bg-arcade-pink/15 text-arcade-pink' : 'border-ink-600 bg-ink-900/60 text-ink-300 hover:border-ink-400'"
                  @click="setField('rounds', n)"
                >
                  {{ n }}
                </button>
              </div>
            </div>
            <div>
              <p class="label">Digits</p>
              <div class="grid grid-cols-3 gap-1.5">
                <button
                  v-for="n in [3, 4, 5]"
                  :key="n"
                  class="rounded-xl border-2 py-2 font-display text-lg transition"
                  :class="cfg.codeLength === n ? 'border-arcade-lime bg-arcade-lime/15 text-arcade-lime' : 'border-ink-600 bg-ink-900/60 text-ink-300 hover:border-ink-400'"
                  @click="setField('codeLength', n)"
                >
                  {{ n }}
                </button>
              </div>
            </div>
          </div>

          <label
            class="flex cursor-pointer items-center justify-between gap-4 rounded-2xl border-2 border-ink-600 bg-ink-900/60 p-4"
            :class="cfg.variant === 'bossVault' ? 'opacity-50' : ''"
          >
            <span>
              <span class="font-display text-lg text-arcade-red">⚔️ Sudden-death finale</span>
              <span class="block text-sm text-ink-300">
                {{ cfg.variant === 'bossVault' ? 'Not in Boss Vault — that one’s co-op.' : 'Last round: everyone gets the SAME code. First crack wins +1500.' }}
              </span>
            </span>
            <input
              type="checkbox"
              class="peer sr-only"
              :checked="cfg.suddenDeath"
              :disabled="cfg.variant === 'bossVault'"
              @change="setField('suddenDeath', ($event.target as HTMLInputElement).checked)"
            />
            <span class="toggle" aria-hidden="true"></span>
          </label>

          <label class="flex cursor-pointer items-center justify-between gap-4 rounded-2xl border-2 border-ink-600 bg-ink-900/60 p-4">
            <span>
              <span class="font-display text-lg text-arcade-pink">🌶️ Hard mode</span>
              <span class="block text-sm text-ink-300">Digits can repeat.</span>
            </span>
            <input
              type="checkbox"
              class="peer sr-only"
              :checked="cfg.hardMode"
              @change="setField('hardMode', ($event.target as HTMLInputElement).checked)"
            />
            <span class="toggle" aria-hidden="true"></span>
          </label>

          <label class="flex cursor-pointer items-center justify-between gap-4 rounded-2xl border-2 border-ink-600 bg-ink-900/60 p-4">
            <span>
              <span class="font-display text-lg text-arcade-lime">🔒 Lock correct digits</span>
              <span class="block text-sm text-ink-300">
                On: greens lock in place. Off: you only see <i>how many</i> are right.
              </span>
            </span>
            <input
              type="checkbox"
              class="peer sr-only"
              :checked="cfg.lockCorrect"
              @change="setField('lockCorrect', ($event.target as HTMLInputElement).checked)"
            />
            <span class="toggle" aria-hidden="true"></span>
          </label>
        </fieldset>
      </section>

      <!-- Teams -->
      <section>
        <h2 class="mb-1 font-display text-2xl">🛡️ Pick your team</h2>
        <p class="mb-4 text-sm text-ink-300">
          {{ store.isHost ? 'Drag players between teams, or ' : '' }}tap a team to join it.
        </p>
        <div class="grid gap-4 sm:grid-cols-2">
          <div
            v-for="team in activeTeams"
            :key="team.id"
            class="card border-[3px] p-4 transition"
            :class="[teamClass(team.id), 'team-border', store.localPlayer?.teamId === team.id ? 'scale-[1.02]' : 'opacity-95']"
            @dragover.prevent
            @drop="onDrop($event, team.id)"
          >
            <div class="mb-3 flex items-center gap-3">
              <span
                class="flex h-12 w-12 items-center justify-center rounded-2xl text-3xl"
                :style="{ background: 'var(--team)', boxShadow: '0 4px 0 0 var(--team-dark)' }"
                >{{ TEAM_META[team.id].mascot }}</span
              >
              <div class="flex-1">
                <h3 class="font-display text-xl team-text">{{ team.name }}</h3>
                <p class="text-xs font-semibold text-ink-300">{{ store.playersByTeam(team.id).length }} players</p>
              </div>
              <button
                v-if="store.localPlayer?.teamId !== team.id"
                class="btn-ghost btn-sm"
                @click="joinTeam(team.id)"
              >
                Join
              </button>
              <span v-else class="chip border-current team-text">★ yours</span>
            </div>
            <ul class="min-h-[64px] space-y-2">
              <li
                v-for="p in store.playersByTeam(team.id)"
                :key="p.id"
                :draggable="store.isHost"
                class="flex items-center gap-2 rounded-xl bg-ink-900/70 px-3 py-2 font-semibold"
                :class="store.isHost ? 'cursor-grab active:cursor-grabbing' : ''"
                @dragstart="onDragStart($event, p.id)"
              >
                <span class="text-xl">{{ avatarFor(p.id) }}</span>
                <span class="flex-1 truncate">{{ p.name }}</span>
                <span v-if="p.isHost" title="Host">👑</span>
                <span v-if="p.id === store.localPlayerId" class="text-xs text-ink-300">you</span>
                <span
                  class="h-2.5 w-2.5 rounded-full"
                  :class="p.connected ? 'bg-arcade-lime' : 'bg-arcade-red'"
                  :title="p.connected ? 'online' : 'offline'"
                ></span>
              </li>
              <li v-if="store.playersByTeam(team.id).length === 0" class="rounded-xl border-2 border-dashed border-ink-600 px-3 py-3 text-center text-sm text-ink-400">
                Waiting for players…
              </li>
            </ul>
          </div>
        </div>

        <div class="mt-6">
          <p v-if="store.error" class="mb-3 rounded-xl border-2 border-arcade-red bg-arcade-red/15 px-4 py-2 text-sm font-semibold text-arcade-red">
            ⚠ {{ store.error }}
          </p>
          <button
            v-if="store.isHost"
            class="btn-lime w-full py-5 text-2xl"
            :disabled="starting || store.playerList.length < 1"
            @click="start"
          >
            {{ starting ? 'Dealing codes…' : `🚀 Start game · ${poolLabel}` }}
          </button>
          <div v-else class="card flex items-center justify-center gap-3 p-5 font-display text-xl text-ink-200">
            <span class="animate-bob">⏳</span> Waiting for the host to start…
          </div>
          <EmoteBar class="mt-4" />
        </div>
      </section>
    </div>
  </div>
</template>

<style scoped>
.toggle {
  position: relative;
  flex-shrink: 0;
  width: 56px;
  height: 32px;
  border-radius: 999px;
  background: #2e1c6e;
  border: 2px solid #3f2894;
  transition: background 0.2s;
}
.toggle::after {
  content: '';
  position: absolute;
  top: 2px;
  left: 2px;
  width: 24px;
  height: 24px;
  border-radius: 999px;
  background: #cfc6ff;
  box-shadow: 0 3px 0 0 rgba(0, 0, 0, 0.3);
  transition: transform 0.2s cubic-bezier(0.34, 1.56, 0.64, 1);
}
.peer:checked + .toggle {
  background: #21d07a;
  border-color: #7cff4f;
}
.peer:checked + .toggle::after {
  transform: translateX(24px);
  background: #fff;
}
.peer:focus-visible + .toggle {
  outline: 3px solid rgba(255, 255, 255, 0.6);
}
</style>
