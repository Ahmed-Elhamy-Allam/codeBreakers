<script setup lang="ts">
import { useGameStore } from '@/stores/gameStore';
import { TEAM_META, type PlayerRoundStatus, type TeamId } from '@/types/game';
import { initialPool, onFire, relayTurn } from '@/game/engine';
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

/** Live progress: best "right spot" count over code length. */
function progressPct(playerId: string): number {
  const b = store.boards[playerId];
  if (!b) return 0;
  if (b.status === 'solved') return 100;
  return Math.min(100, (b.bestCorrect / Math.max(1, b.codeLength)) * 100);
}

function turnOf(teamId: TeamId): string | null {
  return store.kind === 'relay' && store.phase === 'playing' ? relayTurn(store, teamId) : null;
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
          <template v-if="store.phase === 'playing'">
            <span v-if="store.teamEffects(team.id).shield" title="Shield up" class="text-lg">🛡️</span>
            <span v-if="store.teamEffects(team.id).doubleDown" title="Double Down ready" class="text-sm font-black text-arcade-yellow">×2</span>
            <span v-if="store.teamEffects(team.id).frozen" title="Frozen" class="animate-pulseSoft text-lg">🧊</span>
            <span v-if="store.teamEffects(team.id).fogged" title="Fogged" class="animate-pulseSoft text-lg">🌫️</span>
            <span v-if="store.teamEffects(team.id).scrambled" title="Scrambled" class="animate-pulseSoft text-lg">🔀</span>
          </template>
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
        <ul class="space-y-1.5">
          <li
            v-for="p in store.playersByTeam(team.id)"
            :key="p.id"
            class="relative flex flex-wrap items-center gap-2 text-sm font-semibold"
            :class="p.connected ? '' : 'opacity-40'"
          >
            <span>{{ avatarFor(p.id) }}</span>
            <span v-if="turnOf(team.id) === p.id" class="chip border-arcade-yellow px-1.5 py-0 text-[10px] text-arcade-yellow" title="Their turn">▶ TURN</span>
            <span v-if="onFire(store.boards[p.id])" class="animate-wiggle" title="On fire: improving guesses in a row">🔥</span>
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
            <div
              v-if="store.phase === 'playing' && store.boards[p.id] && store.boards[p.id].status === 'cracking'"
              class="flex w-full items-center gap-2 pl-7"
              :title="`Best guess: ${store.boards[p.id].bestCorrect} of ${store.boards[p.id].codeLength} in the right spot`"
            >
              <div class="h-1.5 flex-1 overflow-hidden rounded-full bg-ink-950">
                <div
                  class="h-full rounded-full transition-[width] duration-500"
                  :class="store.boards[p.id].bestCorrect >= store.boards[p.id].codeLength - 1 ? 'bg-arcade-red animate-pulseSoft' : 'team-bg'"
                  :style="{ width: progressPct(p.id) + '%' }"
                ></div>
              </div>
              <span class="w-14 text-right text-[11px] tabular-nums text-ink-300">
                {{ store.boards[p.id].bestCorrect }}/{{ store.boards[p.id].codeLength }} · {{ store.boards[p.id].attemptsUsed }}g
              </span>
            </div>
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
