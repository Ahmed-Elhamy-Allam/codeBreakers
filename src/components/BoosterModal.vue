<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useGameStore } from '@/stores/gameStore';
import { BOOSTERS, type BoosterRarity, type BoosterType } from '@/types/game';
import { pickSeconds } from '@/game/engine';
import { sound } from '@/services/SoundService';
import { avatarFor } from '@/ui/teamStyle';

const store = useGameStore();

const chosen = ref<BoosterType | null>(null);
const target = ref<string>('');
const show = computed(() => store.showBoosterModal);

watch(show, (s) => {
  if (s) {
    chosen.value = null;
    target.value = teammates.value[0]?.id ?? '';
    sound.play('whoosh');
  }
});

/** Teammates still cracking — the only players Mercy / X-Ray can help. */
const teammates = computed(() => {
  const me = store.localPlayer;
  if (!me) return [];
  return store
    .playersByTeam(me.teamId)
    .filter((p) => p.id !== me.id && store.boards[p.id]?.status === 'cracking');
});

const total = computed(() => pickSeconds(store.config));
const secondsLeft = computed(() =>
  store.boosterDeadline == null ? total.value : Math.max(0, Math.ceil((store.boosterDeadline - store.nowMs) / 1000)),
);
const pct = computed(() => (secondsLeft.value / total.value) * 100);

/** The dealt hand (falls back to the basics if none was dealt). */
const cards = computed(() =>
  (store.boosterHand.length ? store.boosterHand : (['teamBoost', 'sabotage', 'shield'] as BoosterType[])).map((t) => ({
    ...BOOSTERS[t],
    disabled: !!BOOSTERS[t].needsTeammate && teammates.value.length === 0,
  })),
);

const rarityStyle: Record<BoosterRarity, { chip: string; card: string }> = {
  common: { chip: 'border-ink-400 text-ink-200', card: 'border-arcade-cyan from-arcade-cyan/30 hover:shadow-glow-cyan' },
  rare: { chip: 'border-arcade-pink text-arcade-pink', card: 'border-arcade-pink from-arcade-pink/35 hover:shadow-glow-pink' },
  epic: { chip: 'border-arcade-yellow text-arcade-yellow', card: 'border-arcade-yellow from-arcade-yellow/35 hover:shadow-glow-yellow' },
};
const kindLabel = { buff: 'BUFF', attack: 'ATTACK', support: 'SUPPORT' } as const;

function select(type: BoosterType): void {
  if (cards.value.find((c) => c.type === type)?.disabled) return;
  chosen.value = type;
  sound.play('click');
  if (!BOOSTERS[type].needsTeammate) void confirm();
  else if (!teammates.value.some((t) => t.id === target.value)) target.value = teammates.value[0]?.id ?? '';
}

async function confirm(): Promise<void> {
  if (!chosen.value) return;
  const needsTarget = BOOSTERS[chosen.value].needsTeammate;
  await store.chooseBooster(chosen.value, needsTarget ? target.value || undefined : undefined);
  chosen.value = null;
}
</script>

<template>
  <Transition name="modal">
    <div
      v-if="show"
      class="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-ink-950/85 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="booster-title"
    >
      <div class="card my-auto w-full max-w-3xl border-arcade-yellow p-6 sm:p-8">
        <div class="mb-1 text-center text-5xl animate-bob">🎁</div>
        <h2 id="booster-title" class="text-center font-display text-5xl">
          <span class="title-stroke text-gradient-gold">POWER-UP!</span>
        </h2>
        <p class="mb-4 text-center font-semibold text-ink-200">You cracked it! You drew {{ cards.length }} cards — keep one, fast.</p>

        <div class="mx-auto mb-6 flex max-w-sm items-center gap-3">
          <div class="h-3 flex-1 overflow-hidden rounded-full bg-ink-950">
            <div
              class="h-full rounded-full transition-[width] duration-500"
              :class="secondsLeft <= 5 ? 'bg-arcade-red' : 'bg-arcade-yellow'"
              :style="{ width: pct + '%' }"
            ></div>
          </div>
          <span class="w-14 font-display text-lg tabular-nums" :class="secondsLeft <= 5 ? 'text-arcade-red' : ''">
            {{ secondsLeft }}s
          </span>
        </div>

        <div class="grid gap-4 sm:grid-cols-3">
          <button
            v-for="(b, i) in cards"
            :key="b.type"
            class="card-deal relative flex flex-col items-center gap-1 overflow-hidden rounded-3xl border-[3px] bg-gradient-to-b to-ink-900 p-5 pt-9 text-center transition duration-200 hover:-translate-y-1"
            :class="[rarityStyle[b.rarity].card, chosen === b.type ? 'scale-105 ring-4 ring-white/60' : '', b.disabled ? 'cursor-not-allowed opacity-40 grayscale' : '']"
            :style="{ animationDelay: i * 120 + 'ms' }"
            :disabled="b.disabled"
            :aria-label="`${b.label}: ${b.description}`"
            @click="select(b.type)"
          >
            <span class="shine"></span>
            <span class="chip absolute left-3 top-3 text-[10px]" :class="rarityStyle[b.rarity].chip">{{ b.rarity.toUpperCase() }}</span>
            <span class="chip absolute right-3 top-3 text-[10px]">{{ kindLabel[b.kind] }}</span>
            <span class="text-6xl drop-shadow-lg">{{ b.icon }}</span>
            <span class="font-display text-2xl">{{ b.label }}</span>
            <span class="text-sm font-medium text-ink-200">{{ b.description }}</span>
            <span v-if="b.disabled" class="text-xs font-bold text-ink-300">No teammate still cracking</span>
          </button>
        </div>

        <div v-if="chosen && BOOSTERS[chosen].needsTeammate" class="mt-5 animate-pop rounded-2xl border-2 border-arcade-cyan bg-arcade-cyan/10 p-4">
          <p class="label">Which teammate gets the {{ BOOSTERS[chosen].label }}?</p>
          <div class="mb-3 flex flex-wrap gap-2">
            <button
              v-for="m in teammates"
              :key="m.id"
              class="flex items-center gap-2 rounded-xl border-2 px-3 py-2 font-semibold transition"
              :class="target === m.id ? 'border-arcade-cyan bg-arcade-cyan text-ink-950' : 'border-ink-500 bg-ink-900'"
              @click="target = m.id"
            >
              {{ avatarFor(m.id) }} {{ m.name }}
            </button>
          </div>
          <button class="btn-cyan w-full" :disabled="!target" @click="confirm">
            {{ BOOSTERS[chosen].icon }} Send {{ BOOSTERS[chosen].label }}
          </button>
        </div>
      </div>
    </div>
  </Transition>
</template>

<style scoped>
.card-deal {
  animation: deal 0.55s cubic-bezier(0.34, 1.56, 0.64, 1) both;
}
@keyframes deal {
  from {
    opacity: 0;
    transform: translateY(40px) rotate(-8deg) scale(0.7);
  }
  to {
    opacity: 1;
    transform: none;
  }
}
.modal-enter-active {
  transition: all 0.35s cubic-bezier(0.34, 1.56, 0.64, 1);
}
.modal-leave-active {
  transition: opacity 0.2s;
}
.modal-enter-from {
  opacity: 0;
  transform: scale(0.85);
}
.modal-leave-to {
  opacity: 0;
}
</style>
