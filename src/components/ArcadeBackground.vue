<script setup lang="ts">
/**
 * Decorative backdrop: star field, floating code glyphs and a neon floor
 * grid. Only `transform` animates (GPU-composited) and nothing uses
 * backdrop blur, so it stays cheap on phones.
 */
const glyphs = [
  { ch: '7', left: 6, size: 46, dur: 34, delay: -4, color: '#ffd23f' },
  { ch: '?', left: 18, size: 30, dur: 28, delay: -18, color: '#2ee6ff' },
  { ch: '3', left: 31, size: 38, dur: 40, delay: -9, color: '#ff4fa3' },
  { ch: '★', left: 44, size: 24, dur: 26, delay: -22, color: '#7cff4f' },
  { ch: '0', left: 57, size: 52, dur: 44, delay: -30, color: '#a35bff' },
  { ch: '9', left: 69, size: 34, dur: 31, delay: -12, color: '#2ee6ff' },
  { ch: '?', left: 80, size: 44, dur: 37, delay: -25, color: '#ffd23f' },
  { ch: '5', left: 92, size: 28, dur: 29, delay: -6, color: '#ff4fa3' },
];
</script>

<template>
  <div class="pointer-events-none fixed inset-0 -z-10 overflow-hidden" aria-hidden="true">
    <div class="stars absolute inset-0 opacity-70"></div>
    <span
      v-for="(g, i) in glyphs"
      :key="i"
      class="glyph absolute bottom-[-80px] font-display"
      :style="{
        left: g.left + '%',
        fontSize: g.size + 'px',
        color: g.color,
        animationDuration: g.dur + 's',
        animationDelay: g.delay + 's',
      }"
      >{{ g.ch }}</span
    >
    <div class="floor absolute inset-x-[-20%] bottom-0 h-[38vh]"></div>
  </div>
</template>

<style scoped>
.stars {
  background-image:
    radial-gradient(1.5px 1.5px at 10% 20%, #fff, transparent),
    radial-gradient(1px 1px at 30% 70%, #cfc6ff, transparent),
    radial-gradient(2px 2px at 50% 30%, #fff, transparent),
    radial-gradient(1px 1px at 70% 60%, #fff, transparent),
    radial-gradient(1.5px 1.5px at 85% 15%, #ffd23f, transparent),
    radial-gradient(1px 1px at 92% 80%, #fff, transparent),
    radial-gradient(1.5px 1.5px at 20% 90%, #2ee6ff, transparent),
    radial-gradient(1px 1px at 62% 85%, #fff, transparent);
  background-size: 420px 420px;
}
.glyph {
  opacity: 0.13;
  animation-name: drift;
  animation-timing-function: linear;
  animation-iteration-count: infinite;
  will-change: transform;
}
@keyframes drift {
  from {
    transform: translateY(0) rotate(0deg);
  }
  to {
    transform: translateY(-120vh) rotate(300deg);
  }
}
.floor {
  background-image:
    linear-gradient(rgba(163, 91, 255, 0.35) 2px, transparent 2px),
    linear-gradient(90deg, rgba(163, 91, 255, 0.35) 2px, transparent 2px);
  background-size: 60px 60px;
  transform: perspective(400px) rotateX(62deg);
  transform-origin: bottom;
  mask-image: linear-gradient(to top, black 10%, transparent 90%);
  -webkit-mask-image: linear-gradient(to top, black 10%, transparent 90%);
}
</style>
