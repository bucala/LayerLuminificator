import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App, createDefaultEngine } from '@ll/app';
import '@ll/app/styles.css';
import { createTauriPlatform } from '@ll/platform/tauri';

const engine = createDefaultEngine();
const platform = createTauriPlatform();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App platform={platform} engine={engine} />
  </StrictMode>,
);
