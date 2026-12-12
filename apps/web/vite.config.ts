import { defineConfig, mergeConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';
import { sharedViteConfig } from '../../vite.shared.ts';

const projectFileHandler = {
  action: './',
  accept: { 'application/zip': ['.llproj'] },
  launch_type: 'multiple-clients',
};

export default defineConfig(
  mergeConfig(sharedViteConfig(), {
    plugins: [
      VitePWA({
        registerType: 'autoUpdate',
        injectRegister: 'auto',
        includeAssets: ['icons/icon.svg'],
        workbox: {
          globPatterns: ['**/*.{js,css,html,wasm,png,svg,ico,webmanifest}'],
          // The engine and Manifold WASM binaries must be precached for offline use.
          maximumFileSizeToCacheInBytes: 16 * 1024 * 1024,
        },
        manifest: {
          name: 'LayerLuminificator',
          short_name: 'Luminificator',
          description: 'Lithophane and chromaphane generator for 3D printing. Works fully offline.',
          theme_color: '#0f1114',
          background_color: '#0f1114',
          display: 'standalone',
          orientation: 'any',
          file_handlers: [projectFileHandler],
          icons: [
            { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png' },
            { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png' },
            { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
          ],
        },
      }),
    ],
  }),
);
