import { useTranslate } from './language';
import {
  DEFAULT_LIGHT_BOX,
  DEFAULT_SPHERE,
  DEFAULT_SPIDER,
  estimateTriangles,
  FITTING_HOLE_MM,
  type ShapeKind,
} from '@ll/schemas';
import { Section, Segmented, Slider, Toggle } from './controls';
import { useAppStore } from './store';

export function ShapePanel() {
  const translate = useTranslate();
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
              spider: DEFAULT_SPIDER,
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
        case 'sphere':
          return {
            ...p,
            shape: DEFAULT_SPHERE,
            outline: { kind: 'rect' },
            holes: { ...p.holes, count: 0 },
            base: { ...p.base, heightMm: 0 },
          };
        case 'lightBox':
          return {
            ...p,
            shape: DEFAULT_LIGHT_BOX,
            outline: { kind: 'rect' },
            border: { ...p.border, widthMm: Math.max(p.border.widthMm, 3) },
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
  const box = params.shape.kind === 'lightBox' ? params.shape : null;
  const sphere = params.shape.kind === 'sphere' ? params.shape : null;
  const setSphere = (patch: Partial<NonNullable<typeof sphere>>) =>
    update((p) => (p.shape.kind === 'sphere' ? { ...p, shape: { ...p.shape, ...patch } } : p));
  const setBox = (patch: Partial<NonNullable<typeof box>>) =>
    update((p) => (p.shape.kind === 'lightBox' ? { ...p, shape: { ...p.shape, ...patch } } : p));

  return (
    <Section title={translate('Tvar', 'Shape')}>
      <Segmented
        label={translate('Tvar', 'Shape')}
        hideLabel
        options={[
          { value: 'flat', label: translate('Plochý', 'Flat') },
          { value: 'curved', label: translate('Zakrivený', 'Curved') },
          { value: 'lampshade', label: translate('Tienidlo', 'Lampshade') },
          { value: 'nightLight', label: translate('Nočné svetlo', 'Night light') },
          { value: 'lightBox', label: translate('Svetelný box', 'Light box') },
          { value: 'sphere', label: translate('Guľa', 'Sphere') },
        ]}
        value={kind}
        onChange={setKind}
      />
      {sphere && (
        <>
          <Slider
            label={translate('Priemer gule', 'Sphere diameter')}
            value={sphere.diameterMm}
            min={40}
            max={250}
            step={1}
            unit="mm"
            onChange={(diameterMm) => setSphere({ diameterMm })}
          />
          <Slider
            label={translate('Spodný otvor', 'Bottom opening')}
            value={sphere.openingDeg}
            min={10}
            max={90}
            step={1}
            unit="°"
            onChange={(openingDeg) => setSphere({ openingDeg })}
          />
          <Toggle
            label={translate(
              'Reliéf dovnútra (hladký vonkajší povrch)',
              'Relief inside (smooth outer surface)',
            )}
            checked={sphere.reliefInside}
            onChange={(reliefInside) => setSphere({ reliefInside })}
          />
          <Segmented
            label={translate('Objímka', 'Collar')}
            options={[
              {
                value: 'none',
                label: translate('Žiadne', 'None'),
                title: translate('Otvorené dno', 'Open bottom'),
              },
              { value: 'e14', label: 'E14', title: `${FITTING_HOLE_MM.e14} mm hole` },
              { value: 'e27', label: 'E27', title: `${FITTING_HOLE_MM.e27} mm hole` },
              {
                value: 'puck',
                label: translate('Okrúhle LED svetlo', 'Round LED light'),
                title: translate(
                  'Nasadzuje sa na okrúhle LED svetlo',
                  'Fits over a round LED puck light',
                ),
              },
              { value: 'custom', label: translate('Vlastné', 'Custom') },
            ]}
            value={sphere.collar.kind}
            onChange={(kind) =>
              setSphere({
                collar:
                  kind === 'puck'
                    ? { kind, diameterMm: 60 }
                    : kind === 'custom'
                      ? { kind, holeDiameterMm: 35 }
                      : { kind },
              })
            }
          />
          {sphere.collar.kind === 'puck' && (
            <Slider
              label={translate('Priemer LED svetla', 'LED light diameter')}
              value={sphere.collar.diameterMm}
              min={30}
              max={120}
              step={1}
              unit="mm"
              onChange={(diameterMm) => setSphere({ collar: { kind: 'puck', diameterMm } })}
            />
          )}
          {sphere.collar.kind === 'custom' && (
            <Slider
              label={translate('Priemer otvoru objímky', 'Collar hole diameter')}
              value={sphere.collar.holeDiameterMm}
              min={10}
              max={120}
              step={0.5}
              unit="mm"
              onChange={(holeDiameterMm) =>
                setSphere({ collar: { kind: 'custom', holeDiameterMm } })
              }
            />
          )}
        </>
      )}{' '}
      {sphere ? null : shade ? (
        <>
          <Slider
            label={translate('Horný priemer', 'Top diameter')}
            value={shade.topDiameterMm}
            min={30}
            max={250}
            step={1}
            unit="mm"
            onChange={(topDiameterMm) => setShade({ topDiameterMm })}
          />
          <Slider
            label={translate('Spodný priemer', 'Bottom diameter')}
            value={shade.bottomDiameterMm}
            min={30}
            max={250}
            step={1}
            unit="mm"
            onChange={(bottomDiameterMm) => setShade({ bottomDiameterMm })}
          />
          <Toggle
            label={translate(
              'Reliéf dovnútra (hladký vonkajší povrch)',
              'Relief inside (smooth outer surface)',
            )}
            checked={shade.reliefInside}
            onChange={(reliefInside) => setShade({ reliefInside })}
          />
        </>
      ) : (
        <Slider
          label={translate('Šírka', 'Width')}
          value={params.widthMm}
          min={20}
          max={300}
          step={1}
          unit="mm"
          onChange={(widthMm) => update((p) => ({ ...p, widthMm }))}
        />
      )}
      <Slider
        label={
          sphere
            ? 'Picture height (from sphere)'
            : autoHeight
              ? translate('Výška (podľa výrezu)', 'Height (from crop)')
              : translate('Výška', 'Height')
        }
        value={params.heightMm}
        min={20}
        max={300}
        step={1}
        unit="mm"
        disabled={autoHeight || sphere !== null}
        onChange={(heightMm) => update((p) => ({ ...p, heightMm }))}
      />
      {!sphere && (
        <Toggle
          label={translate('Prispôsobiť výšku obrázku', 'Fit height to picture')}
          checked={autoHeight}
          onChange={setAutoHeight}
        />
      )}
      <Slider
        label={translate('Rozlíšenie (rozstup)', 'Resolution (pitch)')}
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
          label={translate('Orientácia tlače', 'Print orientation')}
          options={[
            {
              value: 'upright',
              label: translate('Zvislo', 'Upright'),
              title: translate('Odporúčané: najlepšie detaily', 'Recommended: best detail'),
            },
            { value: 'lying', label: translate('Ležato', 'Lying') },
          ]}
          value={params.shape.orientation}
          onChange={(orientation) =>
            update((p) => ({ ...p, shape: { kind: 'flat', orientation } }))
          }
        />
      )}
      {params.shape.kind === 'curved' && (
        <Slider
          label={translate('Uhol oblúka', 'Arc angle')}
          value={params.shape.arcDeg}
          min={30}
          max={180}
          step={5}
          unit="°"
          onChange={(arcDeg) => update((p) => ({ ...p, shape: { kind: 'curved', arcDeg } }))}
        />
      )}
      {shade && (
        <>
          <Segmented
            label={translate('Držiak tienidla (samostatný diel)', 'Lamp spider (separate part)')}
            options={[
              { value: 'none', label: translate('Žiadne', 'None') },
              { value: 'e14', label: 'E14', title: `${FITTING_HOLE_MM.e14} mm hub hole` },
              { value: 'e27', label: 'E27', title: `${FITTING_HOLE_MM.e27} mm hub hole` },
              { value: 'custom', label: translate('Vlastné', 'Custom') },
            ]}
            value={shade.spider.kind}
            onChange={(kind) =>
              setShade({
                spider: {
                  ...shade.spider,
                  kind,
                  holeDiameterMm:
                    kind === 'e14' || kind === 'e27'
                      ? FITTING_HOLE_MM[kind]
                      : shade.spider.holeDiameterMm,
                },
              })
            }
          />
          {shade.spider.kind === 'custom' && (
            <Slider
              label={translate('Priemer stredového otvoru', 'Hub hole diameter')}
              value={shade.spider.holeDiameterMm}
              min={10}
              max={60}
              step={0.5}
              unit="mm"
              onChange={(holeDiameterMm) =>
                setShade({ spider: { ...shade.spider, holeDiameterMm } })
              }
            />
          )}
          {shade.spider.kind !== 'none' && (
            <Slider
              label={translate('Ramená', 'Spokes')}
              value={shade.spider.spokes}
              min={3}
              max={6}
              step={1}
              onChange={(spokes) => setShade({ spider: { ...shade.spider, spokes } })}
            />
          )}
        </>
      )}
      {box && (
        <>
          <Segmented
            label={translate('Kryt', 'Housing')}
            options={[
              {
                value: 5,
                label: translate('Päťstenný', '5-sided'),
                title: translate('Uzavretý box s vekom', 'Closed box with a lid'),
              },
              {
                value: 4,
                label: translate('Štvorstenný', '4-sided'),
                title: translate('Otvorený vrch', 'Open top'),
              },
            ]}
            value={box.sides}
            onChange={(sides) => setBox({ sides })}
          />
          <Slider
            label={translate('Hĺbka boxu', 'Box depth')}
            value={box.depthMm}
            min={25}
            max={120}
            step={1}
            unit="mm"
            onChange={(depthMm) => setBox({ depthMm })}
          />
          <Slider
            label={translate('Hrúbka steny', 'Wall thickness')}
            value={box.wallMm}
            min={1.6}
            max={4}
            step={0.1}
            unit="mm"
            format={(v) => v.toFixed(1)}
            onChange={(wallMm) => setBox({ wallMm })}
          />
          <Toggle
            label={translate(
              'Drážka na LED pás a výrez na kábel',
              'LED strip channel and cable notch',
            )}
            checked={box.ledChannel}
            onChange={(ledChannel) => setBox({ ledChannel })}
          />
          <Toggle
            label={translate('Difúzna doska za obrázkom', 'Diffuser plate behind the picture')}
            checked={box.diffuser}
            onChange={(diffuser) => setBox({ diffuser })}
          />
        </>
      )}{' '}
      {night && (
        <>
          <Slider
            label={translate('Zakrivenie panela (0 = plochý)', 'Panel curve (0 = flat)')}
            value={night.arcDeg}
            min={0}
            max={120}
            step={5}
            unit="°"
            onChange={(arcDeg) => setNight({ arcDeg: arcDeg < 5 ? 0 : arcDeg })}
          />
          <Slider
            label={translate('Šírka západky', 'Clip tab width')}
            value={night.tabWidthMm}
            min={0}
            max={60}
            step={1}
            unit="mm"
            onChange={(tabWidthMm) => setNight({ tabWidthMm })}
          />
          <Slider
            label={translate('Výška západky', 'Clip tab height')}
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
        label={
          shade
            ? 'Ring height (top and bottom)'
            : sphere
              ? 'Top cap and rim band'
              : translate('Šírka rámu', 'Frame width')
        }
        value={params.border.widthMm}
        min={0}
        max={10}
        step={0.5}
        unit="mm"
        onChange={(widthMm) => update((p) => ({ ...p, border: { ...p.border, widthMm } }))}
      />
      {!shade && !box && !sphere && !cutout && (
        <>
          <Segmented
            label={translate('Otvory na zavesenie', 'Hanging holes')}
            options={[
              { value: 0, label: translate('Žiadne', 'None') },
              { value: 1, label: '1' },
              { value: 2, label: '2' },
            ]}
            value={params.holes.count}
            onChange={(count) => update((p) => ({ ...p, holes: { ...p.holes, count } }))}
          />
          {params.holes.count > 0 && (
            <Slider
              label={translate('Priemer otvoru', 'Hole diameter')}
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
            label={translate('Podstavec', 'Stand base')}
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
        label={translate('Min. hrúbka (najsvetlejšie)', 'Min thickness (brightest)')}
        value={params.mapping.tMin}
        min={0.3}
        max={1.5}
        step={0.05}
        unit="mm"
        format={(v) => v.toFixed(2)}
        onChange={(tMin) => update((p) => ({ ...p, mapping: { ...p.mapping, tMin } }))}
      />
      <Slider
        label={translate('Max. hrúbka (najtmavšie)', 'Max thickness (darkest)')}
        value={params.mapping.tMax}
        min={1}
        max={6}
        step={0.1}
        unit="mm"
        onChange={(tMax) => update((p) => ({ ...p, mapping: { ...p.mapping, tMax } }))}
      />
      <Segmented
        label={translate('Mapovanie hrúbky', 'Thickness mapping')}
        options={[
          {
            value: 'beerLambert',
            label: 'Beer–Lambert',
            title: translate('Odporúčané: rovnomerný jas', 'Recommended: even brightness'),
          },
          { value: 'linear', label: translate('Lineárne', 'Linear') },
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
