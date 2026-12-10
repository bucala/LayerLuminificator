import { createEngineClient, type EngineClient } from '@ll/engine-client';
import EngineWorker from '@ll/engine-worker/worker?worker';

export function createDefaultEngine(size?: number): EngineClient {
  return createEngineClient(() => new EngineWorker({ name: 'll-engine' }), size);
}
