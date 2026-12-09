<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { sound } from '@/services/SoundService';
import { useGameStore } from '@/stores/gameStore';
import { initAnalytics, grantConsent } from '@/services/analytics';
import ArcadeBackground from '@/components/ArcadeBackground.vue';
import SoundToggle from '@/components/SoundToggle.vue';
import HowToPlayModal from '@/components/HowToPlayModal.vue';
import NotificationCenter from '@/components/NotificationCenter.vue';
import ChatPanel from '@/components/ChatPanel.vue';
import EmoteLayer from '@/components/EmoteLayer.vue';
import WhatsNewModal from '@/components/WhatsNewModal.vue';
import { hasUnseenNews } from '@/ui/whatsNew';
import { useRoute } from 'vue-router';
import { applySkin, loadProfile } from '@/services/profile';

const store = useGameStore();
const route = useRoute();
const showHelp = ref(false);
const showNews = ref(false);
const newsDot = ref(hasUnseenNews());

function openNews(): void {
  sound.init();
  sound.play('click');
  showNews.value = true;
  newsDot.value = false;
}

function openHelp(): void {
  sound.init();
  sound.play('click');
  showHelp.value = true;
}

onMounted(() => {
  // Unlock audio on first user interaction (browser autoplay policy).
  const unlock = () => {
    sound.init();
    window.removeEventListener('pointerdown', unlock);
    window.removeEventListener('keydown', unlock);
  };
  window.addEventListener('pointerdown', unlock);
  window.addEventListener('keydown', unlock);

  applySkin(loadProfile().skin);
  void store.initChat();
  initAnalytics();
  grantConsent(true);
});
</script>

<template>
  <div class="relative min-h-screen w-full">
    <ArcadeBackground />
    <header class="mx-auto flex max-w-6xl items-center justify-between px-4 py-4 sm:px-6">
      <RouterLink to="/" class="group flex items-center gap-3" aria-label="MAUIPOWERUP home">
        <span
          class="flex h-11 w-11 items-center justify-center rounded-2xl bg-arcade-yellow text-2xl shadow-[0_5px_0_0_#c78a00] transition group-hover:-rotate-6"
          >🔐</span
        >
        <span class="font-display text-2xl leading-none tracking-wide sm:text-3xl">
          <span class="title-stroke text-arcade-yellow">MAUI</span><span class="title-stroke text-arcade-pink">POWER</span><span class="title-stroke text-arcade-cyan">UP</span>
        </span>
      </RouterLink>
      <div class="flex items-center gap-3">
        <button class="btn-ghost btn-sm" title="How to play" @click="openHelp">
          <span class="text-base">📖</span><span class="hidden sm:inline">How to play</span>
        </button>
        <button
          class="btn-ghost btn-sm relative border-arcade-yellow/70"
          title="What's new"
          aria-label="What's new"
          @click="openNews"
        >
          <span class="text-base">✨</span><span class="hidden sm:inline">What's new</span>
          <span
            v-if="newsDot"
            class="absolute -right-1.5 -top-1.5 animate-heartbeat rounded-full bg-arcade-pink px-1.5 text-[10px] font-black text-white shadow-glow-pink"
            >NEW</span
          >
        </button>
        <SoundToggle />
      </div>
    </header>
    <main class="px-4 pb-24 sm:px-6">
      <RouterView v-slot="{ Component }">
        <Transition name="screen" mode="out-in">
          <component :is="Component" />
        </Transition>
      </RouterView>
    </main>
    <HowToPlayModal :open="showHelp" @close="showHelp = false" />
    <WhatsNewModal :open="showNews" @close="showNews = false" />
    <EmoteLayer :big="route.path === '/tv'" />
    <NotificationCenter />
    <ChatPanel />
  </div>
</template>

<style scoped>
.screen-enter-active,
.screen-leave-active {
  transition:
    opacity 0.25s ease,
    transform 0.25s ease;
}
.screen-enter-from {
  opacity: 0;
  transform: translateY(16px) scale(0.98);
}
.screen-leave-to {
  opacity: 0;
  transform: translateY(-10px);
}
</style>
