import { defineConfig, loadEnv } from 'vite';
import vue from '@vitejs/plugin-vue';
import { fileURLToPath, URL } from 'node:url';

/**
 * Where `npm run dev` sends /api/* calls. Vite can't run the Vercel
 * serverless functions itself, so by default we forward to the deployed
 * app: your local frontend then uses the real Ably + Redis, and players on
 * other machines can join your rooms.
 *  - VITE_API_PROXY=https://your-preview.vercel.app  → use another deployment
 *  - VITE_API_PROXY=off                              → no proxy (vercel dev / offline)
 */
export const DEFAULT_API_PROXY = 'https://code-breakers-flax.vercel.app';

// https://vitejs.dev/config/
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');

  const setting = env.VITE_API_PROXY?.trim();
  const apiProxy =
    setting === 'off' || env.VITE_OFFLINE === '1' ? undefined : setting || DEFAULT_API_PROXY;

  return {
    plugins: [vue()],
    resolve: {
      alias: {
        '@': fileURLToPath(new URL('./src', import.meta.url)),
      },
    },
    server: {
      port: 5173,
      proxy: apiProxy
        ? {
            // Endpoints only: /api/_lib/* are source files Vite must serve
            // itself (the dev offline mode imports the shared code rules).
            '^/api/(?!_lib/)': {
              target: apiProxy,
              changeOrigin: true,
              secure: true,
            },
          }
        : undefined,
    },
  };
});
