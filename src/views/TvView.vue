<script setup lang="ts">
import { computed, onMounted, onUnmounted } from 'vue';
import { useRouter } from 'vue-router';
import { useGameStore } from '@/stores/gameStore';
import Leaderboard from '@/components/Leaderboard.vue';
import CountdownOverlay from '@/components/CountdownOverlay.vue';
import { TEAM_META, VARIANTS, type TeamId } from '@/types/game';
import { initialPool, onFire, relayTurn } from '@/game/engine';
import { avatarFor, formatClock, teamClass } from '@/ui/teamStyle';

const router = useRouter();
const store = useGameStore();
let timer: number | undefined;

onMounted(() => {
  if (!store.roomCode) {
    void router.push('/');
    return;
  }
  store.tick();
  timer = window.setInterval(() => store.tick(), 500);
});
onUnmounted(() => window.clearInterval(timer));

const joinUrl = computed(() => (typeof location !== 'undefined' ? location.host : ''));
const kindLabel = computed(() => {
  switch (store.kind) {
    case 'relay':
      return '🤝 RELAY';
    case 'boss':
      return '🐉 BOSS VAULT';
    case 'suddenDeath':
      return '⚔️ SUDDEN DEATH';
    default:
      return store.config.variant === 'blitz' ? '⚡ BLITZ' : '🔐 CLASSIC';
  }
});

function pool(teamId: TeamId): string {
  const r = store.teamRemaining(teamId);
  return store.config.mode === 'tries' ? `${r} tries` : formatClock(r);
}
function poolPct(teamId: TeamId): number {
  return Math.min(100, (store.teamRemaining(teamId) / Math.max(1, initialPool(store.config))) * 100);
}
function progress(id: string): number {
  const b = store.boards[id];
  if (!b) return 0;
  if (b.status === 'solved') return 100;
  return (b.bestCorrect / Math.max(1, b.codeLength)) * 100;
}

function leave(): void {
  store.reset();
  void router.push('/');
}
</script>

<template>
  <Leaderboard v-if="store.phase === 'finished'" />

  <div v-else class="mx-auto max-w-[1600px]">
    <div class="mb-6 flex flex-wrap items-center justify-between gap-4">
      <div class="flex items-center gap-4">
        <span class="chip border-arcade-pink py-2 text-lg text-arcade-pink">📺 TV MODE</span>
        <span v-if="store.phase !== 'lobby'" class="chip py-2 text-lg">ROUND {{ store.round }} / {{ store.config.rounds }}</span>
        <span v-if="store.phase !== 'lobby'" class="chip border-arcade-yellow py-2 text-lg text-arcade-yellow">{{ kindLabel }}</span>
      </div>
      <div class="flex items-center gap-4">
        <span class="font-display text-2xl text-ink-200">Join at <b class="text-white">{{ joinUrl }}</b> · code</span>
        <span class="title-stroke font-display text-5xl tracking-[0.2em] text-arcade-yellow">{{ store.roomCode }}</span>
        <button class="btn-ghost btn-sm" @click="leave">Exit</button>
      </div>
    </div>

    <div v-if="store.phase === 'lobby'" class="mb-8 text-center">
      <h1 class="animate-slam font-display text-7xl"><span class="title-stroke text-gradient-gold">GET IN HERE!</span></h1>
      <p class="mt-3 text-2xl font-semibold text-ink-200">
        {{ VARIANTS[store.config.variant].icon }} {{ VARIANTS[store.config.variant].label }} ·
        {{ store.config.rounds }} rounds{{ store.config.suddenDeath ? ' · ⚔️ sudden-death finale' : '' }}
      </p>
    </div>
    <div v-else-if="store.phase === 'roundTransition'" class="mb-8 text-center">
      <h1 class="animate-slam font-display text-7xl"><span class="title-stroke text-gradient-gold">ROUND CLEAR!</span></h1>
    </div>

    <div class="grid gap-6" :class="store.activeTeams.length > 2 ? 'md:grid-cols-2 xl:grid-cols-4' : 'md:grid-cols-2'">
      <div
        v-for="team in store.sortedTeamsByScore"
        :key="team.id"
        class="card border-4 p-6 team-border"
        :class="teamClass(team.id)"
      >
        <div class="flex items-center gap-3">
          <span class="text-6xl">{{ TEAM_META[team.id].mascot }}</span>
          <div class="min-w-0 flex-1">
            <p class="truncate font-display text-3xl team-text">{{ team.name }}</p>
            <p class="font-display text-5xl tabular-nums">{{ store.teamScore(team.id) }}</p>
          </div>
          <div class="flex flex-col items-end gap-1 text-3xl">
            <span v-if="store.teamEffects(team.id).shield" title="Shield">🛡️</span>
            <span v-if="store.teamEffects(team.id).frozen" class="animate-pulseSoft">🧊</span>
            <span v-if="store.teamEffects(team.id).fogged" class="animate-pulseSoft">🌫️</span>
            <span v-if="store.teamEffects(team.id).scrambled" class="animate-pulseSoft">🔀</span>
          </div>
        </div>
        <div v-if="store.phase !== 'lobby'" class="mt-4 flex items-center gap-3">
          <div class="h-5 flex-1 overflow-hidden rounded-full bg-ink-950">
            <div class="h-full rounded-full team-bg transition-[width] duration-500" :style="{ width: poolPct(team.id) + '%' }"></div>
          </div>
          <span class="w-28 text-right font-display text-2xl tabular-nums">{{ pool(team.id) }}</span>
        </div>
        <ul class="mt-5 space-y-3">
          <li v-for="p in store.playersByTeam(team.id)" :key="p.id" :class="p.connected ? '' : 'opacity-40'">
            <div class="flex items-center gap-3 text-xl font-semibold">
              <span class="text-3xl">{{ avatarFor(p.id) }}</span>
              <span class="flex-1 truncate">{{ p.name }}</span>
              <span v-if="store.kind === 'relay' && store.phase === 'playing' && relayTurn(store, team.id) === p.id" class="chip border-arcade-yellow text-arcade-yellow">▶ TURN</span>
              <span v-if="onFire(store.boards[p.id])" class="animate-wiggle text-2xl">🔥</span>
              <span v-if="store.boards[p.id]?.status === 'solved'" class="text-2xl">✅</span>
              <span v-else-if="store.boards[p.id]?.status === 'failed'" class="text-2xl">💀</span>
            </div>
            <div v-if="store.phase === 'playing' && store.boards[p.id]" class="mt-1 h-3 overflow-hidden rounded-full bg-ink-950">
              <div
                class="h-full rounded-full transition-[width] duration-500"
                :class="store.boards[p.id].status === 'solved' ? 'bg-arcade-lime' : 'team-bg'"
                :style="{ width: progress(p.id) + '%' }"
              ></div>
            </div>
          </li>
          <li v-if="store.playersByTeam(team.id).length === 0" class="text-lg text-ink-400">Waiting for players…</li>
        </ul>
      </div>
    </div>
    <CountdownOverlay />
  </div>
</template>
