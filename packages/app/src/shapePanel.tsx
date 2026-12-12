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
    <Section title="Tvar">
      <Segmented
        label="Tvar"
        hideLabel
        options={[
          { value: 'flat', label: 'Plochý' },
          { value: 'curved', label: 'Zakrivený' },
          { value: 'lampshade', label: 'Tienidlo' },
          { value: 'nightLight', label: 'Nočné svetlo' },
          { value: 'lightBox', label: 'Svetelný box' },
          { value: 'sphere', label: 'Guľa' },
        ]}
        value={kind}
        onChange={setKind}
      />
      {sphere && (
        <>
          <Slider
            label="Priemer gule"
            value={sphere.diameterMm}
            min={40}
            max={250}
            step={1}
            unit="mm"
            onChange={(diameterMm) => setSphere({ diameterMm })}
          />
          <Slider
            label="Spodný otvor"
            value={sphere.openingDeg}
            min={10}
            max={90}
            step={1}
            unit="°"
            onChange={(openingDeg) => setSphere({ openingDeg })}
          />
          <Toggle
            label="Reliéf dovnútra (hladký vonkajší povrch)"
            checked={sphere.reliefInside}
            onChange={(reliefInside) => setSphere({ reliefInside })}
          />
          <Segmented
            label="Objímka"
            options={[
              { value: 'none', label: 'Žiadne', title: 'Otvorené dno' },
              { value: 'e14', label: 'E14', title: `${FITTING_HOLE_MM.e14} mm hole` },
              { value: 'e27', label: 'E27', title: `${FITTING_HOLE_MM.e27} mm hole` },
              {
                value: 'puck',
                label: 'Okrúhle LED svetlo',
                title: 'Nasadzuje sa na okrúhle LED svetlo',
              },
              { value: 'custom', label: 'Vlastné' },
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
              label="Priemer LED svetla"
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
              label="Priemer otvoru objímky"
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
            label="Horný priemer"
            value={shade.topDiameterMm}
            min={30}
            max={250}
            step={1}
            unit="mm"
            onChange={(topDiameterMm) => setShade({ topDiameterMm })}
          />
          <Slider
            label="Spodný priemer"
            value={shade.bottomDiameterMm}
            min={30}
            max={250}
            step={1}
            unit="mm"
            onChange={(bottomDiameterMm) => setShade({ bottomDiameterMm })}
          />
          <Toggle
            label="Reliéf dovnútra (hladký vonkajší povrch)"
            checked={shade.reliefInside}
            onChange={(reliefInside) => setShade({ reliefInside })}
          />
        </>
      ) : (
        <Slider
          label="Šírka"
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
          sphere ? 'Picture height (from sphere)' : autoHeight ? 'Výška (podľa výrezu)' : 'Výška'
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
        <Toggle label="Prispôsobiť výšku obrázku" checked={autoHeight} onChange={setAutoHeight} />
      )}
      <Slider
        label="Rozlíšenie (rozstup)"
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
          label="Orientácia tlače"
          options={[
            { value: 'upright', label: 'Zvislo', title: 'Odporúčané: najlepšie detaily' },
            { value: 'lying', label: 'Ležato' },
          ]}
          value={params.shape.orientation}
          onChange={(orientation) =>
            update((p) => ({ ...p, shape: { kind: 'flat', orientation } }))
          }
        />
      )}
      {params.shape.kind === 'curved' && (
        <Slider
          label="Uhol oblúka"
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
            label="Držiak tienidla (samostatný diel)"
            options={[
              { value: 'none', label: 'Žiadne' },
              { value: 'e14', label: 'E14', title: `${FITTING_HOLE_MM.e14} mm hub hole` },
              { value: 'e27', label: 'E27', title: `${FITTING_HOLE_MM.e27} mm hub hole` },
              { value: 'custom', label: 'Vlastné' },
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
              label="Priemer stredového otvoru"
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
              label="Ramená"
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
            label="Kryt"
            options={[
              { value: 5, label: 'Päťstenný', title: 'Uzavretý box s vekom' },
              { value: 4, label: 'Štvorstenný', title: 'Otvorený vrch' },
            ]}
            value={box.sides}
            onChange={(sides) => setBox({ sides })}
          />
          <Slider
            label="Hĺbka boxu"
            value={box.depthMm}
            min={25}
            max={120}
            step={1}
            unit="mm"
            onChange={(depthMm) => setBox({ depthMm })}
          />
          <Slider
            label="Hrúbka steny"
            value={box.wallMm}
            min={1.6}
            max={4}
            step={0.1}
            unit="mm"
            format={(v) => v.toFixed(1)}
            onChange={(wallMm) => setBox({ wallMm })}
          />
          <Toggle
            label="Drážka na LED pás a výrez na kábel"
            checked={box.ledChannel}
            onChange={(ledChannel) => setBox({ ledChannel })}
          />
          <Toggle
            label="Difúzna doska za obrázkom"
            checked={box.diffuser}
            onChange={(diffuser) => setBox({ diffuser })}
          />
        </>
      )}{' '}
      {night && (
        <>
          <Slider
            label="Zakrivenie panela (0 = plochý)"
            value={night.arcDeg}
            min={0}
            max={120}
            step={5}
            unit="°"
            onChange={(arcDeg) => setNight({ arcDeg: arcDeg < 5 ? 0 : arcDeg })}
          />
          <Slider
            label="Šírka západky"
            value={night.tabWidthMm}
            min={0}
            max={60}
            step={1}
            unit="mm"
            onChange={(tabWidthMm) => setNight({ tabWidthMm })}
          />
          <Slider
            label="Výška západky"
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
          shade ? 'Ring height (top and bottom)' : sphere ? 'Top cap and rim band' : 'Šírka rámu'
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
            label="Otvory na zavesenie"
            options={[
              { value: 0, label: 'Žiadne' },
              { value: 1, label: '1' },
              { value: 2, label: '2' },
            ]}
            value={params.holes.count}
            onChange={(count) => update((p) => ({ ...p, holes: { ...p.holes, count } }))}
          />
          {params.holes.count > 0 && (
            <Slider
              label="Priemer otvoru"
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
            label="Podstavec"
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
        label="Min. hrúbka (najsvetlejšie)"
        value={params.mapping.tMin}
        min={0.3}
        max={1.5}
        step={0.05}
        unit="mm"
        format={(v) => v.toFixed(2)}
        onChange={(tMin) => update((p) => ({ ...p, mapping: { ...p.mapping, tMin } }))}
      />
      <Slider
        label="Max. hrúbka (najtmavšie)"
        value={params.mapping.tMax}
        min={1}
        max={6}
        step={0.1}
        unit="mm"
        onChange={(tMax) => update((p) => ({ ...p, mapping: { ...p.mapping, tMax } }))}
      />
      <Segmented
        label="Mapovanie hrúbky"
        options={[
          { value: 'beerLambert', label: 'Beer–Lambert', title: 'Odporúčané: rovnomerný jas' },
          { value: 'linear', label: 'Lineárne' },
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
