import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App, createDefaultEngine } from '@ll/app';
import '@ll/app/styles.css';
import { createWebPlatform } from '@ll/platform/web';
import { InstallButton } from './installButton';

const engine = createDefaultEngine();
const platform = createWebPlatform();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App platform={platform} engine={engine} headerAction={<InstallButton />} />
  </StrictMode>,
);
