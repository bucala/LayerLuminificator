import { useTranslate } from './language';
import { useState } from 'react';
import { BUILTIN_PROFILES, type PrintProfile, type PrinterSettings } from '@ll/schemas';
import { Button, Section, Segmented, Slider } from './controls';
import {
  applyProfile,
  findProfile,
  isModified,
  newProfileId,
  pitchForNozzle,
  printerOf,
  saveActiveProfileId,
  saveCustomProfiles,
} from './profiles';
import { useServices } from './services';
import { useAppStore } from './store';

const NOZZLES = [0.2, 0.4, 0.6, 0.8] as const;

function selectProfile(id: string) {
  const s = useAppStore.getState();
  const profile = findProfile(s.customProfiles, id);
  if (!profile) return;
  saveActiveProfileId(id);
  s.set({ profileId: id, printer: printerOf(profile) });
  s.update((p) => applyProfile(p, profile));
}

function setPrinter(patch: Partial<PrinterSettings>) {
  const s = useAppStore.getState();
  s.set({ printer: { ...s.printer, ...patch } });
  if (patch.nozzleMm !== undefined) {
    const pitch = pitchForNozzle(patch.nozzleMm);
    s.update((p) => ({ ...p, pitch }));
  }
}

function currentAsProfile(id: string, name: string): PrintProfile {
  const s = useAppStore.getState();
  return { id, name: name.trim(), tdMm: s.params.mapping.tdMm, ...s.printer };
}

function storeProfiles(customProfiles: PrintProfile[], profileId: string) {
  saveCustomProfiles(customProfiles);
  saveActiveProfileId(profileId);
  useAppStore.getState().set({ customProfiles, profileId });
}

/** Printer and filament profiles: transmission distance, nozzle and layer height. */
export function ProfilePanel() {
  const translate = useTranslate();
  const profileId = useAppStore((s) => s.profileId);
  const custom = useAppStore((s) => s.customProfiles);
  const printer = useAppStore((s) => s.printer);
  const tdMm = useAppStore((s) => s.params.mapping.tdMm);
  const update = useAppStore((s) => s.update);
  const [name, setName] = useState('');

  const active = findProfile(custom, profileId);
  const modified = isModified(active, tdMm, printer);
  const isCustom = custom.some((p) => p.id === profileId);

  const saveAs = () => {
    if (!name.trim()) return;
    const profile = currentAsProfile(newProfileId(), name);
    storeProfiles([...custom, profile], profile.id);
    setName('');
  };
  const overwrite = () => {
    if (!active || !isCustom) return;
    storeProfiles(
      custom.map((p) => (p.id === active.id ? currentAsProfile(active.id, active.name) : p)),
      active.id,
    );
  };
  const remove = () => {
    const rest = custom.filter((p) => p.id !== profileId);
    storeProfiles(rest, BUILTIN_PROFILES[0]!.id);
    selectProfile(BUILTIN_PROFILES[0]!.id);
  };

  return (
    <Section title={translate('Tlačiareň a filament', 'Printer & filament')}>
      <label className="block text-xs text-ink-2">
        <span className="mb-1 block">Profile{modified ? ' (modified)' : ''}</span>
        <select
          className="w-full rounded-md border border-line bg-surface-1 px-2 py-1.5 text-xs text-ink-1"
          value={profileId}
          onChange={(e) => selectProfile(e.target.value)}
        >
          <optgroup label={translate('Vstavané', 'Built-in')}>
            {BUILTIN_PROFILES.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </optgroup>
          {custom.length > 0 && (
            <optgroup label="Moje profily">
              {custom.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </optgroup>
          )}
        </select>
      </label>
      <Slider
        label={translate('Vzdialenosť priepustnosti (TD)', 'Transmission distance (TD)')}
        value={tdMm}
        min={0.5}
        max={10}
        step={0.1}
        unit="mm"
        format={(v) => v.toFixed(1)}
        onChange={(v) => update((p) => ({ ...p, mapping: { ...p.mapping, tdMm: v } }))}
      />
      <Segmented
        label={translate('Dýza', 'Nozzle')}
        options={NOZZLES.map((n) => ({ value: n, label: `${n} mm` }))}
        value={NOZZLES.find((n) => Math.abs(n - printer.nozzleMm) < 1e-9) ?? printer.nozzleMm}
        onChange={(nozzleMm) => setPrinter({ nozzleMm })}
      />
      <Slider
        label={translate('Výška vrstvy', 'Layer height')}
        value={printer.layerHeightMm}
        min={0.04}
        max={0.32}
        step={0.02}
        unit="mm"
        format={(v) => v.toFixed(2)}
        onChange={(layerHeightMm) => setPrinter({ layerHeightMm })}
      />
      <div className="flex gap-2">
        <input
          type="text"
          value={name}
          maxLength={80}
          placeholder={translate('Názov nového profilu', 'New profile name')}
          aria-label={translate('Názov nového profilu', 'New profile name')}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && saveAs()}
          className="min-w-0 flex-1 rounded-md border border-line bg-surface-1 px-2 py-1.5 text-xs text-ink-1 placeholder:text-ink-3"
        />
        <Button
          onClick={saveAs}
          disabled={!name.trim()}
          title={translate(
            'Uložiť tieto nastavenia ako profil',
            'Save these settings as a profile',
          )}
        >
          {translate('Uložiť ako', 'Save as')}
        </Button>
      </div>
      {isCustom && (
        <div className="flex gap-2">
          <Button onClick={overwrite} disabled={!modified} className="flex-1">
            {translate('Aktualizovať profil', 'Update profile')}
          </Button>
          <Button onClick={remove} className="flex-1">
            {translate('Odstrániť profil', 'Delete profile')}
          </Button>
        </div>
      )}
      <p className="text-xs leading-relaxed text-ink-3">
        TD is the thickness that lets 1% of the light through. Built-in values are starting points;
        a measured TD for your filament gives the most faithful brightness. Changing the nozzle sets
        the resolution to half its width.
      </p>
    </Section>
  );
}

/** Open and save `.llproj` project files. */
export function ProjectPanel() {
  const translate = useTranslate();
  const { platform, pipeline } = useServices();
  const importing = useAppStore((s) => s.importing);
  const [savingLocal, setSavingLocal] = useState(false);
  return (
    <Section title="Projekt">
      <div className="flex gap-2">
        <Button
          onClick={() => void pipeline.openProject(platform)}
          disabled={importing}
          className="flex-1"
        >
          {translate('Otvoriť projekt', 'Open project')}
        </Button>
        <Button onClick={() => void pipeline.saveProject(platform)} className="flex-1">
          {translate('Uložiť projekt', 'Save project')}
        </Button>
      </div>
      {platform.projectStorage && (
        <>
          <div className="flex gap-2">
            <Button
              onClick={() => void pipeline.openLocalProject(platform)}
              disabled={importing || savingLocal}
              className="flex-1"
            >
              {translate('Otvoriť kópiu z prehliadača', 'Open browser copy')}
            </Button>
            <Button
              onClick={() => {
                setSavingLocal(true);
                void pipeline.saveProject(platform, true).finally(() => setSavingLocal(false));
              }}
              disabled={importing || savingLocal}
              className="flex-1"
            >
              {translate('Uložiť kópiu do prehliadača', 'Save browser copy')}
            </Button>
          </div>
          <p className="text-xs text-ink-3">
            {translate(
              'Uložením prepíšeš predošlú kópiu. Ak chceš zálohu, stiahni súbor projektu.',
              'Saving replaces the previous browser copy. Download a project file for a backup.',
            )}
          </p>
        </>
      )}
    </Section>
  );
}
