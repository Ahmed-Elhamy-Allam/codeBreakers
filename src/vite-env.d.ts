/// <reference types="vite/client" />

declare module '*.vue' {
  import type { DefineComponent } from 'vue';
  const component: DefineComponent<Record<string, unknown>, Record<string, unknown>, unknown>;
  export default component;
}

interface ImportMetaEnv {
  readonly VITE_ABLY_CLIENT_ID?: string;
  readonly VITE_API_PROXY?: string;
  readonly VITE_CLARITY_PROJECT_ID?: string;
  /** "1" enables the dev-only offline mode (src/dev/offline.ts). */
  readonly VITE_OFFLINE?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
