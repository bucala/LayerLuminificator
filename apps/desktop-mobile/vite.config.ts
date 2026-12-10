import { defineConfig, mergeConfig } from 'vite';
import { sharedViteConfig } from '../../vite.shared.ts';

// Set by `tauri android dev` / `tauri ios dev` so the device can reach the dev server.
const host = process.env.TAURI_DEV_HOST;

export default defineConfig(
  mergeConfig(sharedViteConfig(), {
    clearScreen: false,
    envPrefix: ['VITE_', 'TAURI_ENV_'],
    server: {
      port: 1420,
      strictPort: true,
      host: host || false,
      hmr: host ? { protocol: 'ws', host, port: 1421 } : undefined,
      watch: { ignored: ['**/src-tauri/**'] },
    },
  }),
);
