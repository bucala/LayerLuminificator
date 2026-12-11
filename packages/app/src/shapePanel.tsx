import { estimateTriangles, type ShapeKind } from '@ll/schemas';
import { Section, Segmented, Slider, Toggle } from './controls';
import { useAppStore } from './store';

export function ShapePanel() {
  const params = useAppStore((s) => s.params);
  const autoHeight = useAppStore((s) => s.autoHeight);
  const setAutoHeight = useAppStore((s) => s.setAutoHeight);
  const update = useAppStore((s) => s.update);

  const kind: ShapeKind = params.shape.kind;
  const setKind = (k: ShapeKind) =>
    update((p) => {
      switch (k) {
        case 'curved':
          return { ...p, shape: { kind: 'curved', arcDeg: 120 } };
        case 'lampshade':
          return {
            ...p,
            shape: {
              kind: 'lampshade',
              topDiameterMm: 80,
              bottomDiameterMm: 80,
              reliefInside: true,
            },
            outline: { kind: 'rect' },
          };
        case 'nightLight':
          return {
            ...p,
            shape: { kind: 'nightLight', arcDeg: 0, tabWidthMm: 20, tabHeightMm: 8 },
            widthMm: Math.min(p.widthMm, 80),
            holes: { ...p.holes, count: 0 },
            base: { ...p.base, heightMm: 0 },
          };
        default:
          return { ...p, shape: { kind: 'flat', orientation: 'upright' } };
      }
    });
  const night = params.shape.kind === 'nightLight' ? params.shape : null;
  const setNight = (patch: Partial<NonNullable<typeof night>>) =>
    update((p) => (p.shape.kind === 'nightLight' ? { ...p, shape: { ...p.shape, ...patch } } : p));
  const cutout = night !== null || params.outline.kind !== 'rect';
  const shade = params.shape.kind === 'lampshade' ? params.shape : null;
  const setShade = (patch: Partial<NonNullable<typeof shade>>) =>
    update((p) => (p.shape.kind === 'lampshade' ? { ...p, shape: { ...p.shape, ...patch } } : p));

  return (
    <Section title="Shape">
      <Segmented
        options={[
          { value: 'flat', label: 'Flat' },
          { value: 'curved', label: 'Curved' },
          { value: 'lampshade', label: 'Lampshade' },
          { value: 'nightLight', label: 'Night light' },
        ]}
        value={kind}
        onChange={setKind}
      />
      {shade ? (
        <>
          <Slider
            label="Top diameter"
            value={shade.topDiameterMm}
            min={30}
            max={250}
            step={1}
            unit="mm"
            onChange={(topDiameterMm) => setShade({ topDiameterMm })}
          />
          <Slider
            label="Bottom diameter"
            value={shade.bottomDiameterMm}
            min={30}
            max={250}
            step={1}
            unit="mm"
            onChange={(bottomDiameterMm) => setShade({ bottomDiameterMm })}
          />
          <Toggle
            label="Relief inside (smooth outer surface)"
            checked={shade.reliefInside}
            onChange={(reliefInside) => setShade({ reliefInside })}
          />
        </>
      ) : (
        <Slider
          label="Width"
          value={params.widthMm}
          min={20}
          max={300}
          step={1}
          unit="mm"
          onChange={(widthMm) => update((p) => ({ ...p, widthMm }))}
        />
      )}
      <Slider
        label={autoHeight ? 'Height (from crop)' : 'Height'}
        value={params.heightMm}
        min={20}
        max={300}
        step={1}
        unit="mm"
        disabled={autoHeight}
        onChange={(heightMm) => update((p) => ({ ...p, heightMm }))}
      />
      <Toggle label="Fit height to picture" checked={autoHeight} onChange={setAutoHeight} />
      <Slider
        label="Resolution (pitch)"
        value={params.pitch}
        min={0.08}
        max={0.3}
        step={0.01}
        unit="mm"
        format={(v) => v.toFixed(2)}
        onChange={(pitch) => update((p) => ({ ...p, pitch }))}
      />
      {params.shape.kind === 'flat' && (
        <Segmented
          label="Print orientation"
          options={[
            { value: 'upright', label: 'Upright', title: 'Recommended: best detail' },
            { value: 'lying', label: 'Lying' },
          ]}
          value={params.shape.orientation}
          onChange={(orientation) =>
            update((p) => ({ ...p, shape: { kind: 'flat', orientation } }))
          }
        />
      )}
      {params.shape.kind === 'curved' && (
        <Slider
          label="Arc angle"
          value={params.shape.arcDeg}
          min={30}
          max={180}
          step={5}
          unit="°"
          onChange={(arcDeg) => update((p) => ({ ...p, shape: { kind: 'curved', arcDeg } }))}
        />
      )}
      {night && (
        <>
          <Slider
            label="Panel curve (0 = flat)"
            value={night.arcDeg}
            min={0}
            max={120}
            step={5}
            unit="°"
            onChange={(arcDeg) => setNight({ arcDeg: arcDeg < 5 ? 0 : arcDeg })}
          />
          <Slider
            label="Clip tab width"
            value={night.tabWidthMm}
            min={0}
            max={60}
            step={1}
            unit="mm"
            onChange={(tabWidthMm) => setNight({ tabWidthMm })}
          />
          <Slider
            label="Clip tab height"
            value={night.tabHeightMm}
            min={0}
            max={30}
            step={1}
            unit="mm"
            onChange={(tabHeightMm) => setNight({ tabHeightMm })}
          />
        </>
      )}
      <Slider
        label={shade ? 'Ring height (top and bottom)' : 'Frame width'}
        value={params.border.widthMm}
        min={0}
        max={10}
        step={0.5}
        unit="mm"
        onChange={(widthMm) => update((p) => ({ ...p, border: { ...p.border, widthMm } }))}
      />
      {!shade && !cutout && (
        <>
          <Segmented
            label="Hanging holes"
            options={[
              { value: 0, label: 'None' },
              { value: 1, label: '1' },
              { value: 2, label: '2' },
            ]}
            value={params.holes.count}
            onChange={(count) => update((p) => ({ ...p, holes: { ...p.holes, count } }))}
          />
          {params.holes.count > 0 && (
            <Slider
              label="Hole diameter"
              value={params.holes.diameterMm}
              min={2}
              max={8}
              step={0.5}
              unit="mm"
              onChange={(diameterMm) =>
                update((p) => ({ ...p, holes: { ...p.holes, diameterMm } }))
              }
            />
          )}
          <Slider
            label="Stand base"
            value={params.base.heightMm}
            min={0}
            max={15}
            step={1}
            unit="mm"
            onChange={(heightMm) => update((p) => ({ ...p, base: { ...p.base, heightMm } }))}
          />
        </>
      )}
      <Slider
        label="Min thickness (brightest)"
        value={params.mapping.tMin}
        min={0.3}
        max={1.5}
        step={0.05}
        unit="mm"
        format={(v) => v.toFixed(2)}
        onChange={(tMin) => update((p) => ({ ...p, mapping: { ...p.mapping, tMin } }))}
      />
      <Slider
        label="Max thickness (darkest)"
        value={params.mapping.tMax}
        min={1}
        max={6}
        step={0.1}
        unit="mm"
        onChange={(tMax) => update((p) => ({ ...p, mapping: { ...p.mapping, tMax } }))}
      />
      <Slider
        label="Transmission distance"
        value={params.mapping.tdMm}
        min={1}
        max={6}
        step={0.1}
        unit="mm"
        onChange={(tdMm) => update((p) => ({ ...p, mapping: { ...p.mapping, tdMm } }))}
      />
      <Segmented
        label="Thickness mapping"
        options={[
          { value: 'beerLambert', label: 'Beer–Lambert', title: 'Recommended: even brightness' },
          { value: 'linear', label: 'Linear' },
        ]}
        value={params.mapping.mode}
        onChange={(mode) => update((p) => ({ ...p, mapping: { ...p.mapping, mode } }))}
      />
      <p className="text-xs text-ink-3">
        ≈ {(estimateTriangles(params) / 1e6).toFixed(2)}M triangles at full resolution
      </p>
    </Section>
  );
}
