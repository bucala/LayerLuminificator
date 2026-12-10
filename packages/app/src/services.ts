import { createContext, useContext } from 'react';
import type { EngineClient } from '@ll/engine-client';
import type { PlatformAdapter } from '@ll/platform';

export interface Services {
  platform: PlatformAdapter;
  engine: EngineClient;
  build: () => void;
  cancel: () => void;
}

export const ServicesContext = createContext<Services | null>(null);

export function useServices(): Services {
  const s = useContext(ServicesContext);
  if (!s) throw new Error('useServices must be used inside <App>');
  return s;
}
