<script setup lang="ts">
import { computed, onMounted } from 'vue';
import { useRouter } from 'vue-router';
import confetti from 'canvas-confetti';
import { useGameStore } from '@/stores/gameStore';
import { TEAM_META } from '@/types/game';
import { avatarFor, formatDuration, teamClass } from '@/ui/teamStyle';

const store = useGameStore();
const router = useRouter();

const rows = computed(() => store.leaderboard);
/** Podium order: 2nd, 1st, 3rd. */
const podium = computed(() => {
  const [a, b, c] = rows.value;
  return [b, a, c].filter(Boolean);
});
const won = computed(() => store.winnerIsLocalTeam(rows.value));
const heights: Record<number, string> = { 1: 'h-44', 2: 'h-32', 3: 'h-24' };

onMounted(() => {
  const end = Date.now() + 2000;
  const frame = (): void => {
    const opts = { particleCount: 5, spread: 70, colors: ['#ffd23f', '#ff4fa3', '#2ee6ff', '#7cff4f'], disableForReducedMotion: true };
    void confetti({ ...opts, angle: 60, origin: { x: 0 } });
    void confetti({ ...opts, angle: 120, origin: { x: 1 } });
    if (Date.now() < end) requestAnimationFrame(frame);
  };
  frame();
});

function newGame(): void {
  store.reset();
  void router.push('/');
}
</script>

<template>
  <div class="mx-auto max-w-4xl pt-2">
    <h1 class="animate-slam text-center font-display text-6xl sm:text-7xl">
      <span class="title-stroke" :class="won ? 'text-gradient-gold' : 'text-white'">
        {{ won ? 'VICTORY!' : 'GAME OVER' }}
      </span>
    </h1>
    <p class="mb-10 mt-2 text-center font-semibold text-ink-200">
      {{ store.config.rounds }} rounds · final standings
    </p>

    <!-- Podium -->
    <div class="mb-10 flex items-end justify-center gap-3 sm:gap-5">
      <div
        v-for="row in podium"
        :key="row.teamId"
        class="flex w-28 flex-col items-center sm:w-40"
        :class="teamClass(row.teamId)"
      >
        <span class="mb-1 text-5xl" :class="row.rank === 1 ? 'animate-bob' : ''">{{ TEAM_META[row.teamId].mascot }}</span>
        <p class="truncate text-center font-display text-lg team-text">{{ row.teamName }}</p>
        <p class="font-display text-2xl">{{ row.score }}</p>
        <div
          class="mt-2 flex w-full animate-pop items-start justify-center rounded-t-3xl border-x-4 border-t-4 pt-3 font-display text-5xl team-border"
          :class="heights[row.rank] ?? 'h-20'"
          :style="{ background: 'linear-gradient(180deg, var(--team), var(--team-dark))', animationDelay: (4 - row.rank) * 150 + 'ms' }"
        >
          <span class="title-stroke text-white">{{ row.rank }}</span>
        </div>
      </div>
    </div>

    <!-- Details -->
    <div class="space-y-4">
      <div
        v-for="row in rows"
        :key="row.teamId"
        class="card border-[3px] p-5 team-border"
        :class="teamClass(row.teamId)"
      >
        <div class="flex items-center gap-3">
          <span class="text-3xl">{{ ['🥇', '🥈', '🥉', '🏅'][row.rank - 1] ?? '🏅' }}</span>
          <div class="flex-1">
            <p class="font-display text-2xl team-text">{{ TEAM_META[row.teamId].mascot }} {{ row.teamName }}</p>
            <p class="text-sm font-semibold text-ink-300">
              ⏱ {{ formatDuration(row.totalTimeConsumed) }} solving · 🎯 {{ row.totalTries }} tries
            </p>
          </div>
          <p class="font-display text-4xl">{{ row.score }}</p>
        </div>
        <ul class="mt-4 space-y-1.5">
          <li
            v-for="p in row.players"
            :key="p.playerId"
            class="grid grid-cols-[auto_1fr_auto] items-center gap-3 rounded-xl bg-ink-900/70 px-3 py-2 text-sm font-semibold sm:grid-cols-[auto_1fr_repeat(4,5rem)]"
            :class="p.playerId === store.localPlayerId ? 'ring-2 ring-arcade-yellow' : ''"
          >
            <span class="text-xl">{{ avatarFor(p.playerId) }}</span>
            <span class="truncate">{{ p.name }}<span v-if="p.isHost"> 👑</span></span>
            <span class="text-right font-display text-lg text-arcade-yellow">{{ p.score }}</span>
            <span class="hidden text-right text-arcade-lime sm:block" title="rounds cracked">✅ {{ p.roundsSolved }}/{{ store.config.rounds }}</span>
            <span class="hidden text-right text-ink-200 sm:block" title="solve time">⏱ {{ formatDuration(p.totalSolveTime) }}</span>
            <span class="hidden text-right text-ink-200 sm:block" title="tries">🎯 {{ p.totalTries }}<span v-if="p.hintsUsed"> 💡{{ p.hintsUsed }}</span></span>
          </li>
          <li v-if="row.players.length === 0" class="text-sm text-ink-400">no players</li>
        </ul>
      </div>
    </div>

    <div class="mt-10 flex justify-center">
      <button class="btn-yellow px-10 py-4 text-2xl" @click="newGame">↺ Play again</button>
    </div>
  </div>
</template>
