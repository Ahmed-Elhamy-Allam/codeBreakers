<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import confetti from 'canvas-confetti';
import { useGameStore } from '@/stores/gameStore';
import PoolMeter from '@/components/PoolMeter.vue';
import TeamScoreboard from '@/components/TeamScoreboard.vue';
import GuessHistory from '@/components/GuessHistory.vue';
import CodeInput from '@/components/CodeInput.vue';
import BoosterModal from '@/components/BoosterModal.vue';
import CountdownOverlay from '@/components/CountdownOverlay.vue';
import Leaderboard from '@/components/Leaderboard.vue';
import EmoteBar from '@/components/EmoteBar.vue';
import { TEAM_META, VARIANTS, type RoundKind } from '@/types/game';
import { onFire, roundKind } from '@/game/engine';
import { teamClass } from '@/ui/teamStyle';

const router = useRouter();
const store = useGameStore();

const shaking = ref(false);
const inputRef = ref<InstanceType<typeof CodeInput> | null>(null);
let timer: number | undefined;

/** Background tabs throttle timers; re-check the moment we're visible. */
function onVisible(): void {
  if (document.visibilityState === 'visible') store.tick();
}

onMounted(() => {
  if (!store.roomCode) {
    void router.push('/');
    return;
  }
  if (store.isTv) {
    void router.push('/tv');
    return;
  }
  store.tick();
  timer = window.setInterval(() => store.tick(), 500);
  document.addEventListener('visibilitychange', onVisible);
});

onUnmounted(() => {
  if (timer) window.clearInterval(timer);
  document.removeEventListener('visibilitychange', onVisible);
});

watch(
  () => store.phase,
  (p) => {
    if (p === 'lobby' && store.roomCode) void router.push('/lobby');
  },
);

const board = computed(() => store.localBoard);
const myStatus = computed(() => board.value?.status ?? 'cracking');

watch(myStatus, (now, was) => {
  if (now === 'solved' && was !== 'solved') {
    void confetti({
      particleCount: 160,
      spread: 100,
      origin: { y: 0.6 },
      colors: ['#ffd23f', '#ff4fa3', '#2ee6ff', '#7cff4f'],
      disableForReducedMotion: true,
    });
  }
});

async function onSubmit(guess: number[]): Promise<void> {
  const result = await store.submitGuess(guess);
  if (result && !result.solved) {
    shaking.value = true;
    window.setTimeout(() => (shaking.value = false), 450);
    inputRef.value?.reset();
  }
}

const confirmEnd = ref(false);
async function endGame(): Promise<void> {
  if (!confirmEnd.value) {
    confirmEnd.value = true;
    window.setTimeout(() => (confirmEnd.value = false), 4000);
    return;
  }
  confirmEnd.value = false;
  await store.endGameNow();
}

const confirmSkip = ref(false);
async function skipRound(): Promise<void> {
  if (!confirmSkip.value) {
    confirmSkip.value = true;
    window.setTimeout(() => (confirmSkip.value = false), 4000);
    return;
  }
  confirmSkip.value = false;
  await store.forceEndRound();
}

const hints = computed(() => board.value?.hintsUsed ?? []);
const reveals = computed(() => board.value?.reveals ?? []);

const KIND_BADGE: Record<RoundKind, { label: string; cls: string } | null> = {
  classic: null,
  relay: { label: '🤝 RELAY — one code per team, take turns', cls: 'border-arcade-cyan text-arcade-cyan' },
  boss: { label: '🐉 BOSS VAULT — everyone vs one giant code', cls: 'border-arcade-lime text-arcade-lime' },
  suddenDeath: { label: '⚔️ SUDDEN DEATH — same code for all, first crack wins', cls: 'border-arcade-red text-arcade-red' },
};
const kindBadge = computed(() => KIND_BADGE[store.kind]);
const nextKind = computed(() => KIND_BADGE[roundKind(store.config, store.round + 1)]);
const shared = computed(() => (store.kind === 'relay' ? 'team' : store.kind === 'boss' ? 'room' : null));
const frozenFor = computed(() => Math.max(0, Math.ceil((store.frozenUntil - store.nowMs) / 1000)));
const scrambleSeed = computed(() => (store.scrambleUntil > store.nowMs ? String(store.scrambleUntil) : null));
const fogged = computed(() => store.fogUntil > store.nowMs);
const turnName = computed(() => (store.relayTurnId ? store.players[store.relayTurnId]?.name : null));
const beaten = computed(() => store.kind === 'suddenDeath' && store.finishOrder.length > 0 && myStatus.value === 'failed');
const unit = computed(() => (store.config.mode === 'time' ? 's' : ' tries'));
const myTeam = computed(() => (store.localTeamId ? TEAM_META[store.localTeamId] : null));
const teammatesCracking = computed(() =>
  store.localTeamId
    ? store.playersByTeam(store.localTeamId).filter((p) => store.boards[p.id]?.status === 'cracking').length
    : 0,
);
</script>

<template>
  <Leaderboard v-if="store.phase === 'finished'" />

  <!-- Between rounds -->
  <div v-else-if="store.phase === 'roundTransition'" class="mx-auto max-w-xl pt-6 text-center">
    <p class="chip mb-3">Round {{ store.round }} of {{ store.config.rounds }}</p>
    <h1 class="animate-slam font-display text-6xl">
      <span class="title-stroke text-gradient-gold">ROUND CLEAR!</span>
    </h1>
    <p class="mt-3 text-lg font-semibold text-ink-200">
      Scores are banked.
      {{ store.config.variant === 'blitz' ? 'Blitz resets the clock every round.' : 'Leftover time rolls over.' }}
    </p>
    <p v-if="nextKind" class="chip mx-auto mt-4 animate-heartbeat py-2 text-sm" :class="nextKind.cls">
      NEXT UP: {{ nextKind.label }}
    </p>
    <TeamScoreboard class="mx-auto mt-8 text-left" />
    <EmoteBar class="mt-5" />
    <div v-if="store.isHost" class="mt-8 flex flex-col items-center gap-3">
      <button class="btn-lime px-10 py-4 text-2xl" @click="store.nextRound()">
        ▶ Start round {{ store.round + 1 }}
      </button>
      <button class="btn-red btn-sm" @click="endGame">
        {{ confirmEnd ? 'Tap again to end the game' : '⏹ End game now' }}
      </button>
    </div>
    <p v-else class="mt-8 animate-pulseSoft font-display text-xl text-ink-200">
      ⏳ Waiting for the host to start round {{ store.round + 1 }}…
    </p>
  </div>

  <!-- Playing -->
  <div v-else class="mx-auto max-w-6xl" :class="shaking ? 'animate-shake' : ''">
    <div class="mb-5 flex flex-wrap items-center justify-between gap-3">
      <div class="flex flex-wrap items-center gap-2">
        <span class="chip border-arcade-pink py-2 text-sm text-arcade-pink">
          ROUND {{ store.round }} / {{ store.config.rounds }}
        </span>
        <span v-if="store.config.variant === 'blitz'" class="chip border-arcade-yellow py-2 text-sm text-arcade-yellow">
          {{ VARIANTS.blitz.icon }} BLITZ
        </span>
        <span v-if="kindBadge" class="chip py-2 text-sm" :class="kindBadge.cls">{{ kindBadge.label }}</span>
        <span v-if="myTeam" class="chip py-2 text-sm team-text team-border" :class="teamClass(store.localTeamId)">
          {{ myTeam.mascot }} {{ myTeam.name }}
        </span>
        <template v-if="store.isHost">
          <button class="btn-ghost btn-sm" :title="'Mark everyone still cracking as out and end this round'" @click="skipRound">
            {{ confirmSkip ? 'Sure? Tap again' : '⏭ Skip round' }}
          </button>
          <button class="btn-red btn-sm" @click="endGame">
            {{ confirmEnd ? 'Sure? Tap again' : '⏹ End game' }}
          </button>
        </template>
      </div>
      <PoolMeter />
    </div>

    <div class="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
      <aside class="order-2 space-y-5 lg:order-1">
        <TeamScoreboard />
        <div class="card p-4">
          <div class="mb-3 flex items-center justify-between gap-2">
            <p class="font-display text-lg">🧩 Hints</p>
            <button
              class="btn-pink btn-sm"
              :disabled="myStatus !== 'cracking' || store.isSpectator || store.countdownMs > 0 || store.hintInFlight || store.remaining <= store.hintCost"
              @click="store.buyHint()"
            >
              Buy · −{{ store.hintCost }}{{ unit }}
            </button>
          </div>
          <p v-if="store.hintCost < store.config.hintCost" class="mb-2 text-xs font-bold text-arcade-lime">
            🏷️ Stuck discount: {{ Math.round((1 - store.hintCost / store.config.hintCost) * 100) }}% off
          </p>
          <ul class="space-y-2 text-sm font-semibold">
            <li v-for="(r, i) in reveals" :key="'x' + i" class="animate-pop rounded-xl bg-arcade-cyan/15 px-3 py-2 text-arcade-cyan">
              🔍 {{ r }}
            </li>
            <li v-for="(h, i) in hints" :key="i" class="animate-pop rounded-xl bg-arcade-yellow/15 px-3 py-2 text-arcade-yellow">
              💡 {{ h }}
            </li>
            <li v-if="hints.length === 0 && reveals.length === 0" class="text-ink-400">
              Stuck? Buy a clue — math or position, never the digits. It gets cheaper the longer you guess.
            </li>
          </ul>
        </div>
        <div class="card p-4">
          <p class="mb-2 font-display text-lg">💬 React</p>
          <EmoteBar />
        </div>
      </aside>

      <section class="order-1 space-y-5 lg:order-2">
        <div class="card overflow-hidden p-6 sm:p-8">
          <div v-if="store.isSpectator" class="py-10 text-center">
            <p class="animate-bob text-6xl">👀</p>
            <p class="mt-3 font-display text-3xl">You're spectating</p>
            <p class="mt-1 text-ink-200">You joined mid-round. You'll get a code next round!</p>
          </div>
          <div v-else-if="myStatus === 'solved'" class="py-8 text-center">
            <p class="animate-bob text-7xl">🏆</p>
            <p class="mt-2 animate-slam font-display text-5xl">
              <span class="title-stroke text-arcade-lime">CRACKED!</span>
            </p>
            <p class="mt-2 font-display text-2xl text-arcade-yellow">+{{ board?.roundScore }} pts</p>
            <p v-if="board?.assistedBy" class="mt-1 font-semibold text-arcade-cyan">
              🤝 {{ store.players[board.assistedBy]?.name ?? 'A teammate' }} landed the final guess
            </p>
            <p class="mt-2 text-ink-200">
              {{ teammatesCracking ? `${teammatesCracking} teammate(s) still cracking — cheer them on!` : 'Waiting for the round to wrap up…' }}
            </p>
          </div>
          <div v-else-if="myStatus === 'failed'" class="py-8 text-center">
            <p class="text-7xl">💀</p>
            <p v-if="beaten" class="mt-2 font-display text-4xl text-arcade-red">BEATEN TO IT!</p>
            <p v-else class="mt-2 font-display text-4xl text-arcade-red">
              OUT OF {{ store.config.mode === 'time' ? 'TIME' : 'TRIES' }}
            </p>
            <p class="mt-2 text-ink-200">
              {{ beaten ? `${store.players[store.finishOrder[0]]?.name} cracked the sudden-death code first.` : 'No points this round. Rally your team in chat!' }}
            </p>
          </div>
          <template v-else>
            <p class="mb-5 text-center font-display text-xl text-ink-200">
              Crack {{ shared === 'team' ? 'your team’s' : shared === 'room' ? 'the' : 'your' }}
              <span class="text-arcade-yellow">{{ board?.codeLength ?? store.config.codeLength }}-digit</span>
              code
            </p>
            <div
              v-if="store.kind === 'relay'"
              class="mx-auto mb-4 w-fit rounded-2xl border-2 px-4 py-2 text-center font-display text-lg"
              :class="store.myTurn ? 'animate-heartbeat border-arcade-lime text-arcade-lime' : 'border-ink-600 text-ink-300'"
              role="status"
            >
              {{ store.myTurn ? '▶ YOUR TURN!' : `⏳ ${turnName ?? 'A teammate'}’s turn — talk it through!` }}
            </div>
            <div class="relative">
              <CodeInput
                ref="inputRef"
                :length="board?.codeLength ?? store.config.codeLength"
                :locked-positions="store.displayLocked"
                :locked-values="store.lockedValues"
                :disabled="!store.canGuess && !store.guessInFlight"
                :busy="store.guessInFlight"
                :scramble-seed="scrambleSeed"
                :on-fire="onFire(board)"
                @submit="onSubmit"
              />
              <div
                v-if="frozenFor > 0"
                class="frost absolute inset-0 z-10 flex flex-col items-center justify-center rounded-3xl"
                role="alert"
              >
                <span class="animate-wiggle text-6xl">🧊</span>
                <span class="font-display text-3xl text-white">FROZEN {{ frozenFor }}s</span>
              </div>
            </div>
          </template>
        </div>

        <GuessHistory v-if="!store.isSpectator" :history="store.feed" :fogged="fogged" :shared="shared" />
      </section>
    </div>
  </div>

  <CountdownOverlay />
  <BoosterModal />
</template>
