import {
  BUILTIN_PROFILES,
  PrintProfileListSchema,
  type LithophaneParams,
  type PrintProfile,
  type PrinterSettings,
} from '@ll/schemas';

const CUSTOM_KEY = 'layerluminificator.profiles.v1';
const ACTIVE_KEY = 'layerluminificator.activeProfile.v1';

function storage(): Storage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    // Access throws when storage is disabled (private modes, sandboxed frames).
    return null;
  }
}

export function loadCustomProfiles(): PrintProfile[] {
  try {
    const raw = storage()?.getItem(CUSTOM_KEY);
    if (!raw) return [];
    const parsed = PrintProfileListSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data.filter((p) => !p.id.startsWith('builtin:')) : [];
  } catch {
    return [];
  }
}

export function saveCustomProfiles(profiles: PrintProfile[]): void {
  try {
    storage()?.setItem(CUSTOM_KEY, JSON.stringify(profiles));
  } catch {
    // Quota or disabled storage: profiles then last for this session only.
  }
}

export function loadActiveProfileId(): string | null {
  try {
    return storage()?.getItem(ACTIVE_KEY) ?? null;
  } catch {
    return null;
  }
}

export function saveActiveProfileId(id: string): void {
  try {
    storage()?.setItem(ACTIVE_KEY, id);
  } catch {
    // See saveCustomProfiles.
  }
}

export function allProfiles(custom: readonly PrintProfile[]): PrintProfile[] {
  return [...BUILTIN_PROFILES, ...custom];
}

export function findProfile(custom: readonly PrintProfile[], id: string): PrintProfile | null {
  return allProfiles(custom).find((p) => p.id === id) ?? null;
}

/** Default print resolution: half the nozzle, kept within 0.1–0.2 mm. */
export function pitchForNozzle(nozzleMm: number): number {
  return Math.min(0.2, Math.max(0.1, Math.round((nozzleMm / 2) * 100) / 100));
}

export function applyProfile(p: LithophaneParams, profile: PrintProfile): LithophaneParams {
  return {
    ...p,
    pitch: pitchForNozzle(profile.nozzleMm),
    mapping: { ...p.mapping, tdMm: profile.tdMm },
  };
}

export function printerOf(profile: PrintProfile): PrinterSettings {
  return { nozzleMm: profile.nozzleMm, layerHeightMm: profile.layerHeightMm };
}

/** Whether the current settings differ from the profile they started from. */
export function isModified(
  profile: PrintProfile | null,
  tdMm: number,
  printer: PrinterSettings,
): boolean {
  if (!profile) return true;
  const near = (a: number, b: number) => Math.abs(a - b) < 1e-9;
  return (
    !near(profile.tdMm, tdMm) ||
    !near(profile.nozzleMm, printer.nozzleMm) ||
    !near(profile.layerHeightMm, printer.layerHeightMm)
  );
}

export function newProfileId(): string {
  return `custom:${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}
