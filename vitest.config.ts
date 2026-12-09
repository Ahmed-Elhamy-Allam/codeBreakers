import { defineConfig, mergeConfig } from 'vitest/config';
import viteConfig from './vite.config';

export default defineConfig((env) =>
  mergeConfig(viteConfig(env), {
    test: {
      environment: 'happy-dom',
      setupFiles: ['./tests/setup.ts'],
      include: ['tests/**/*.test.ts'],
      restoreMocks: true,
      coverage: {
        provider: 'v8',
        include: ['src/**/*.{ts,vue}', 'api/**/*.ts'],
        exclude: ['src/main.ts', 'src/vite-env.d.ts', 'src/services/analytics.ts'],
        reporter: ['text-summary', 'text'],
      },
    },
  }),
);
