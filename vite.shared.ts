import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import type { UserConfig } from 'vite';

/**
 * Cross-origin isolation unlocks SharedArrayBuffer for the engine workers.
 * The engine also works without it (it falls back to transferable buffers).
 */
export const crossOriginIsolationHeaders = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
};

/** Vite settings shared by the web/PWA host and the Tauri host. */
export function sharedViteConfig(): UserConfig {
  return {
    plugins: [react(), tailwindcss()],
    worker: { format: 'es' },
    server: { headers: crossOriginIsolationHeaders },
    preview: { headers: crossOriginIsolationHeaders },
    build: { target: 'es2022', chunkSizeWarningLimit: 2000 },
    optimizeDeps: { exclude: ['@ll/engine-wasm', 'manifold-3d'] },
  };
}
