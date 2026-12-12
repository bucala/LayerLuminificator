import { expect, it } from 'vitest';
import { defaultPoolSize } from './engine';

it('bounds Android WASM concurrency even when many CPU cores are available', () => {
  const phone = { userAgent: 'Mozilla/5.0 (Linux; Android 17)', hardwareConcurrency: 12 };
  expect(defaultPoolSize(phone)).toBe(1);
  expect(defaultPoolSize({ ...phone, deviceMemory: 4 })).toBe(1);
  expect(defaultPoolSize({ ...phone, deviceMemory: 8 })).toBe(2);
  expect(defaultPoolSize({ ...phone, hardwareConcurrency: 2, deviceMemory: 8 })).toBe(1);
});

it('preserves the desktop worker limits', () => {
  const desktop = { userAgent: 'Mozilla/5.0 (Windows NT 10.0)', hardwareConcurrency: 16 };
  expect(defaultPoolSize(desktop)).toBe(8);
  expect(defaultPoolSize({ ...desktop, hardwareConcurrency: 1 })).toBe(1);
});
