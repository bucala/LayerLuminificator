import { useTranslate } from './language';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CHROMA_CHANNELS, type ChromaChannel } from '@ll/schemas';
import {
  fitAbsorption,
  sampleWedgePhoto,
  wedgeLayout,
  wedgeOverlay,
  WEDGE_STEPS,
} from './calibration';
import { Button, Section } from './controls';
import { useServices } from './services';
import { useAppStore } from './store';

interface Rect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

interface FitResult {
  alpha: [number, number, number];
  rms: number;
}

const IMAGE_FILTER = {
  description: 'Photo of the printed wedge',
  mime: 'image/*',
  extensions: ['png', 'jpg', 'jpeg', 'webp'],
};

/** Step-wedge calibration: export, print, photograph, fit absorption. */
export function CalibrationPanel() {
  const translate = useTranslate();
  const { platform, pipeline } = useServices();
  const chroma = useAppStore((s) => s.chroma);
  const exporting = useAppStore((s) => s.exporting);
  const updateChroma = useAppStore((s) => s.updateChroma);
  const set = useAppStore((s) => s.set);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const photoRef = useRef<ImageBitmap | null>(null);
  const [photoSize, setPhotoSize] = useState<{ width: number; height: number } | null>(null);
  const [rect, setRect] = useState<Rect | null>(null);
  const [fits, setFits] = useState<FitResult[] | null>(null);
  const dragRef = useRef<{ x: number; y: number } | null>(null);
  const layout = useMemo(() => wedgeLayout(chroma.pixelMm), [chroma.pixelMm]);
  const photoRequest = useRef(0);
  useEffect(
    () => () => {
      photoRequest.current++;
      photoRef.current?.close();
      photoRef.current = null;
    },
    [],
  );

  const draw = useCallback(() => {
    const canvas = canvasRef.current;
    const photo = photoRef.current;
    if (!canvas || !photo) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(photo, 0, 0, canvas.width, canvas.height);
    if (rect) {
      ctx.strokeStyle = '#4da3ff';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(rect.x0, rect.y0, rect.x1 - rect.x0, rect.y1 - rect.y0);
      const o = wedgeOverlay(rect, layout);
      ctx.strokeStyle = 'rgba(77, 163, 255, 0.55)';
      for (const [x, y, w, h] of o.patches) ctx.strokeRect(x, y, w, h);
    }
  }, [rect, layout, photoSize]);

  useEffect(draw, [draw]);
  useEffect(() => setFits(null), [layout, chroma.layerHeightMm]);

  const importPhoto = async () => {
    const request = ++photoRequest.current;
    try {
      const file = await platform.openFile([IMAGE_FILTER]);
      if (!file || request !== photoRequest.current) return;
      const photo = await createImageBitmap(new Blob([file.bytes as Uint8Array<ArrayBuffer>]));
      if (request !== photoRequest.current) {
        photo.close();
        return;
      }
      photoRef.current?.close();
      photoRef.current = photo;
      const scale = Math.min(1, 1200 / Math.max(photo.width, photo.height));
      setPhotoSize({
        width: Math.max(1, Math.round(photo.width * scale)),
        height: Math.max(1, Math.round(photo.height * scale)),
      });
      setRect(null);
      setFits(null);
    } catch (error) {
      if (request === photoRequest.current)
        set({ error: `Could not open the wedge photo: ${String(error)}` });
    }
  };

  const canvasPos = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    const scale = (n: number) => Math.max(0, Math.min(1, n));
    return {
      x: scale((e.clientX - box.left) / box.width) * e.currentTarget.width,
      y: scale((e.clientY - box.top) / box.height) * e.currentTarget.height,
    };
  };

  const finishRect = (r: Rect) => {
    const norm = {
      x0: Math.min(r.x0, r.x1),
      y0: Math.min(r.y0, r.y1),
      x1: Math.max(r.x0, r.x1),
      y1: Math.max(r.y0, r.y1),
    };
    if (norm.x1 - norm.x0 < 20 || norm.y1 - norm.y0 < 20) return;
    setRect(norm);
    const photo = photoRef.current;
    const canvas = canvasRef.current;
    if (!photo || !canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(photo, 0, 0, canvas.width, canvas.height);
    const data = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const samples = sampleWedgePhoto(data.data, canvas.width, canvas.height, norm, layout);
    const candidate = fitAbsorption(samples, chroma.layerHeightMm);
    if (
      samples.some((row) => row[0]!.some((v) => !Number.isFinite(v) || v <= 0.01)) ||
      candidate.some(
        ({ alpha, rms }) =>
          !Number.isFinite(rms) || alpha.some((v) => !Number.isFinite(v) || v > 50),
      )
    ) {
      set({
        error: 'Could not measure the wedge. Check the crop and use a brighter, evenly lit photo.',
      });
      draw();
      return;
    }
    set({ error: null });
    setFits(candidate);
  };

  const apply = () => {
    if (!fits) return;
    updateChroma((p) => {
      const filaments = { ...p.filaments };
      CHROMA_CHANNELS.forEach((c: ChromaChannel, i) => {
        filaments[c] = { ...filaments[c], alphaMm: fits[i]!.alpha };
      });
      return { ...p, filaments };
    });
    set({
      notice: translate(
        'Kalibrované hodnoty absorpcie boli použité pre C, M, Y a K.',
        'Applied the calibrated absorption values to C, M, Y and K.',
      ),
    });
  };

  return (
    <Section title={translate('Sprievodca kalibráciou', 'Calibration wizard')}>
      <p className="text-xs leading-relaxed text-ink-3">
        Print the step wedge (steps of {WEDGE_STEPS.join(', ')} layers at{' '}
        {chroma.layerHeightMm.toFixed(2)} mm, face-down, one multi-material print), photograph it on
        the same backlight you will use, then mark the wedge in the photo.
      </p>
      <div className="flex gap-2">
        <Button
          onClick={() => void pipeline.exportCalibration(platform, '3mf')}
          disabled={exporting}
          className="flex-1"
        >
          Wedge 3MF
        </Button>
        <Button
          onClick={() => void pipeline.exportCalibration(platform, 'stl')}
          disabled={exporting}
          className="flex-1"
        >
          {translate('STL ZIP kalibračného klinu', 'Wedge STL ZIP')}
        </Button>
      </div>
      <Button onClick={() => void importPhoto()}>
        {translate('Importovať fotku klinu…', 'Import wedge photo…')}
      </Button>
      {photoSize && (
        <>
          <canvas
            ref={canvasRef}
            width={photoSize.width}
            height={photoSize.height}
            className="w-full cursor-crosshair touch-none rounded border border-line"
            onPointerDown={(e) => {
              setFits(null);
              e.currentTarget.setPointerCapture(e.pointerId);
              dragRef.current = canvasPos(e);
            }}
            onPointerCancel={() => {
              dragRef.current = null;
              setRect(null);
            }}
            onPointerMove={(e) => {
              const start = dragRef.current;
              if (!start) return;
              const p = canvasPos(e);
              setRect({ x0: start.x, y0: start.y, x1: p.x, y1: p.y });
            }}
            onPointerUp={(e) => {
              const start = dragRef.current;
              dragRef.current = null;
              if (!start) return;
              const p = canvasPos(e);
              finishRect({ x0: start.x, y0: start.y, x1: p.x, y1: p.y });
            }}
          />
          <p className="text-xs text-ink-3">
            {translate(
              'Označ celý klin obdĺžnikom. Azúrový riadok má byť hore, stupne zľava doprava.',
              'Drag a rectangle around the whole wedge (cyan row on top, steps left to right).',
            )}
          </p>
        </>
      )}
      {fits && (
        <>
          <dl className="space-y-1 text-xs">
            {CHROMA_CHANNELS.map((c, i) => (
              <div key={c} className="flex justify-between gap-2">
                <dt className="text-ink-2">{c.toUpperCase()}</dt>
                <dd className="tabular-nums text-ink-1">
                  α = {fits[i]!.alpha.map((a) => a.toFixed(2)).join(' / ')} mm⁻¹ · fit{' '}
                  {fits[i]!.rms.toFixed(3)}
                </dd>
              </div>
            ))}
          </dl>
          <Button primary onClick={apply}>
            {translate('Použiť kalibráciu', 'Apply calibration')}
          </Button>
        </>
      )}
    </Section>
  );
}
