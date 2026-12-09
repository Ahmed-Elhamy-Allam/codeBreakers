<script setup lang="ts">
import { useGameStore } from '@/stores/gameStore';
import { TEAM_META, type PlayerRoundStatus, type TeamId } from '@/types/game';
import { initialPool } from '@/game/engine';
import { avatarFor, formatClock, teamClass } from '@/ui/teamStyle';

const store = useGameStore();

const statusBadge: Record<PlayerRoundStatus, { icon: string; cls: string; label: string }> = {
  solved: { icon: '✅', cls: 'text-arcade-lime', label: 'cracked' },
  failed: { icon: '💀', cls: 'text-arcade-red', label: 'out' },
  cracking: { icon: '⌨️', cls: 'text-ink-300 animate-pulseSoft', label: 'cracking' },
};

function poolLabel(teamId: TeamId): string {
  const r = store.teamRemaining(teamId);
  return store.config.mode === 'tries' ? `${r}` : formatClock(r);
}

function poolPct(teamId: TeamId): number {
  return Math.min(100, (store.teamRemaining(teamId) / Math.max(1, initialPool(store.config))) * 100);
}
</script>

<template>
  <div class="card p-4">
    <p class="mb-3 font-display text-lg">🏁 Scoreboard</p>
    <TransitionGroup name="rank" tag="ul" class="space-y-3">
      <li
        v-for="(team, i) in store.sortedTeamsByScore"
        :key="team.id"
        class="rounded-2xl border-2 bg-ink-900/70 p-3 team-border"
        :class="teamClass(team.id)"
      >
        <div class="mb-2 flex items-center gap-2">
          <span class="text-lg">{{ ['🥇', '🥈', '🥉', '🏅'][i] }}</span>
          <span class="text-2xl">{{ TEAM_META[team.id].mascot }}</span>
          <span class="flex-1 truncate font-display text-lg team-text">{{ team.name }}</span>
          <span class="font-display text-2xl tabular-nums">{{ store.teamScore(team.id) }}</span>
        </div>
        <div
          v-if="store.phase === 'playing' || store.phase === 'roundTransition'"
          class="mb-2 flex items-center gap-2 text-xs font-bold text-ink-300"
        >
          <span>{{ store.config.mode === 'time' ? '⏱️' : '🎯' }}</span>
          <div class="h-2.5 flex-1 overflow-hidden rounded-full bg-ink-950">
            <div class="h-full rounded-full team-bg transition-[width] duration-500" :style="{ width: poolPct(team.id) + '%' }"></div>
          </div>
          <span class="w-12 text-right tabular-nums">{{ poolLabel(team.id) }}</span>
        </div>
        <ul class="space-y-1">
          <li
            v-for="p in store.playersByTeam(team.id)"
            :key="p.id"
            class="flex items-center gap-2 text-sm font-semibold"
            :class="p.connected ? '' : 'opacity-40'"
          >
            <span>{{ avatarFor(p.id) }}</span>
            <span class="flex-1 truncate" :class="p.id === store.localPlayerId ? 'text-arcade-yellow' : ''">
              {{ p.name }}<span v-if="p.isHost"> 👑</span><span v-if="!p.connected" class="text-xs"> (away)</span>
            </span>
            <template v-if="store.boards[p.id]">
              <span class="flex items-center gap-1 text-xs" :class="statusBadge[store.boards[p.id].status].cls">
                {{ statusBadge[store.boards[p.id].status].icon }}
                <span class="hidden sm:inline">{{ statusBadge[store.boards[p.id].status].label }}</span>
              </span>
              <span v-if="store.boards[p.id].roundScore" class="text-xs text-arcade-yellow">+{{ store.boards[p.id].roundScore }}</span>
            </template>
            <span v-else-if="store.phase === 'playing'" class="text-xs text-ink-400">👀 watching</span>
          </li>
          <li v-if="store.playersByTeam(team.id).length === 0" class="text-xs text-ink-400">no players</li>
        </ul>
      </li>
    </TransitionGroup>
  </div>
</template>

<style scoped>
.rank-move {
  transition: transform 0.5s cubic-bezier(0.34, 1.56, 0.64, 1);
}
</style>
