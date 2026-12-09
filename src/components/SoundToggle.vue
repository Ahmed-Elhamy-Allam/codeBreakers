<script setup lang="ts">
import { ref } from 'vue';
import { sound } from '@/services/SoundService';

const muted = ref(sound.muted);

function toggle(): void {
  sound.init();
  muted.value = sound.toggleMute();
  if (!muted.value) sound.play('click');
}
</script>

<template>
  <button
    class="btn-ghost btn-sm"
    :title="muted ? 'Unmute' : 'Mute'"
    :aria-label="muted ? 'Unmute sound' : 'Mute sound'"
    :aria-pressed="muted"
    @click="toggle"
  >
    <span class="text-base">{{ muted ? '🔇' : '🔊' }}</span>
  </button>
</template>
