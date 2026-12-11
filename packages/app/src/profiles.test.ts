import { describe, expect, it } from 'vitest';
import { BUILTIN_PROFILES, DEFAULT_LITHOPHANE } from '@ll/schemas';
import { applyProfile, isModified, pitchForNozzle, printerOf } from './profiles';

describe('print profiles', () => {
  it('derive the pitch from the nozzle within 0.1–0.2 mm', () => {
    expect(pitchForNozzle(0.4)).toBe(0.2);
    expect(pitchForNozzle(0.25)).toBe(0.13);
    expect(pitchForNozzle(0.1)).toBe(0.1);
    expect(pitchForNozzle(0.8)).toBe(0.2);
  });

  it('apply TD and pitch and detect edits', () => {
    const profile = BUILTIN_PROFILES[1]!;
    const p = applyProfile(DEFAULT_LITHOPHANE, profile);
    expect(p.pitch).toBe(0.1);
    expect(p.mapping.tdMm).toBe(profile.tdMm);
    expect(isModified(profile, profile.tdMm, printerOf(profile))).toBe(false);
    expect(isModified(profile, profile.tdMm + 0.5, printerOf(profile))).toBe(true);
    expect(isModified(null, 3, printerOf(profile))).toBe(true);
  });
});
