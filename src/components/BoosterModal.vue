<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useGameStore } from '@/stores/gameStore';
import { BOOSTERS, BOOSTER_PICK_SECONDS, type BoosterType } from '@/types/game';
import { sound } from '@/services/SoundService';
import { avatarFor } from '@/ui/teamStyle';

const store = useGameStore();

const chosen = ref<BoosterType | null>(null);
const target = ref<string>('');
const show = computed(() => store.showBoosterModal);

watch(show, (s) => {
  if (s) {
    chosen.value = null;
    target.value = mercyTargets.value[0]?.id ?? '';
    sound.play('whoosh');
  }
});

/** Teammates still cracking — the only players Mercy can help. */
const mercyTargets = computed(() => {
  const me = store.localPlayer;
  if (!me) return [];
  return store
    .playersByTeam(me.teamId)
    .filter((p) => p.id !== me.id && store.boards[p.id]?.status === 'cracking');
});

const secondsLeft = computed(() =>
  store.boosterDeadline == null ? BOOSTER_PICK_SECONDS : Math.max(0, Math.ceil((store.boosterDeadline - store.nowMs) / 1000)),
);
const pct = computed(() => (secondsLeft.value / BOOSTER_PICK_SECONDS) * 100);

const cards = computed(() =>
  Object.values(BOOSTERS).map((b) => ({
    ...b,
    disabled: b.type === 'mercy' && mercyTargets.value.length === 0,
  })),
);

const tint: Record<BoosterType, string> = {
  teamBoost: 'border-arcade-lime from-arcade-lime/35 hover:shadow-glow-lime',
  sabotage: 'border-arcade-red from-arcade-red/35 hover:shadow-glow-red',
  difficultyUp: 'border-arcade-pink from-arcade-pink/35 hover:shadow-glow-pink',
  mercy: 'border-arcade-cyan from-arcade-cyan/35 hover:shadow-glow-cyan',
};
const rarity: Record<BoosterType, string> = {
  teamBoost: 'BUFF',
  sabotage: 'ATTACK',
  difficultyUp: 'ATTACK',
  mercy: 'SUPPORT',
};

function select(type: BoosterType): void {
  if (cards.value.find((c) => c.type === type)?.disabled) return;
  chosen.value = type;
  sound.play('click');
  if (type !== 'mercy') void confirm();
}

async function confirm(): Promise<void> {
  if (!chosen.value) return;
  await store.chooseBooster(chosen.value, chosen.value === 'mercy' ? target.value || undefined : undefined);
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
        <p class="mb-4 text-center font-semibold text-ink-200">You cracked it! Pick one — fast.</p>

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

        <div class="grid gap-4 sm:grid-cols-2">
          <button
            v-for="(b, i) in cards"
            :key="b.type"
            class="relative flex animate-pop flex-col items-center gap-1 overflow-hidden rounded-3xl border-[3px] bg-gradient-to-b to-ink-900 p-5 text-center transition duration-200 hover:-translate-y-1"
            :class="[tint[b.type], chosen === b.type ? 'scale-105 ring-4 ring-white/60' : '', b.disabled ? 'cursor-not-allowed opacity-40 grayscale' : '']"
            :style="{ animationDelay: i * 80 + 'ms' }"
            :disabled="b.disabled"
            :aria-label="`${b.label}: ${b.description}`"
            @click="select(b.type)"
          >
            <span class="shine"></span>
            <span class="chip absolute right-3 top-3 text-[10px]">{{ rarity[b.type] }}</span>
            <span class="text-6xl drop-shadow-lg">{{ b.icon }}</span>
            <span class="font-display text-2xl">{{ b.label }}</span>
            <span class="text-sm font-medium text-ink-200">{{ b.description }}</span>
            <span v-if="b.disabled" class="text-xs font-bold text-ink-300">No teammate still cracking</span>
          </button>
        </div>

        <div v-if="chosen === 'mercy'" class="mt-5 animate-pop rounded-2xl border-2 border-arcade-cyan bg-arcade-cyan/10 p-4">
          <p class="label">Who gets the mercy?</p>
          <div class="mb-3 flex flex-wrap gap-2">
            <button
              v-for="m in mercyTargets"
              :key="m.id"
              class="flex items-center gap-2 rounded-xl border-2 px-3 py-2 font-semibold transition"
              :class="target === m.id ? 'border-arcade-cyan bg-arcade-cyan text-ink-950' : 'border-ink-500 bg-ink-900'"
              @click="target = m.id"
            >
              {{ avatarFor(m.id) }} {{ m.name }}
            </button>
          </div>
          <button class="btn-cyan w-full" :disabled="!target" @click="confirm">🕊️ Send mercy</button>
        </div>
      </div>
    </div>
  </Transition>
</template>

<style scoped>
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
