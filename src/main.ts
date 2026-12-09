import { createApp } from 'vue';
import { createPinia } from 'pinia';
import App from './App.vue';
import { router } from './router';
import { useGameStore, defaultDeps } from './stores/gameStore';
import './style.css';

async function boot(): Promise<void> {
  const app = createApp(App);
  const pinia = createPinia();
  app.use(pinia);
  app.use(router);

  // Dev-only: play locally across tabs with no backend (see src/dev/offline.ts).
  const wantsOffline =
    import.meta.env.VITE_OFFLINE === '1' || new URLSearchParams(location.search).has('offline');
  if (import.meta.env.DEV && wantsOffline) {
    const offline = await import('./dev/offline');
    {
      const store = useGameStore(pinia);
      store.deps = defaultDeps({ transport: new offline.LocalTransport(), api: offline.localApi });
      store.chatDisabled = true;
      console.info('[mauipowerup] offline mode: tabs on this origin play together');
    }
  }

  app.mount('#app');
}

void boot();
