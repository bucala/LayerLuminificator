import { useCallback, useEffect, useRef, useState } from 'react';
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
  const { platform, pipeline } = useServices();
  const chroma = useAppStore((s) => s.chroma);
  const exporting = useAppStore((s) => s.exporting);
  const updateChroma = useAppStore((s) => s.updateChroma);
  const set = useAppStore((s) => s.set);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const photoRef = useRef<ImageBitmap | null>(null);
  const [photoName, setPhotoName] = useState<string | null>(null);
  const [rect, setRect] = useState<Rect | null>(null);
  const [fits, setFits] = useState<FitResult[] | null>(null);
  const dragRef = useRef<{ x: number; y: number } | null>(null);
  const [scale, setScale] = useState(1);

  const layout = wedgeLayout(chroma.pixelMm);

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
  }, [rect, layout]);

  useEffect(draw, [draw]);

  const importPhoto = async () => {
    const file = await platform.openFile([IMAGE_FILTER]);
    if (!file) return;
    const photo = await createImageBitmap(new Blob([file.bytes as Uint8Array<ArrayBuffer>]));
    photoRef.current?.close();
    photoRef.current = photo;
    const canvas = canvasRef.current;
    if (canvas) {
      const w = canvas.clientWidth || 280;
      canvas.width = w;
      canvas.height = Math.max(1, Math.round((w * photo.height) / photo.width));
      setScale(photo.width / w);
    }
    setPhotoName(file.name);
    setRect(null);
    setFits(null);
  };

  const canvasPos = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    return { x: e.clientX - box.left, y: e.clientY - box.top };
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
    // Read the pixels straight from the displayed canvas (scaled photo).
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const data = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const samples = sampleWedgePhoto(data.data, canvas.width, canvas.height, norm, layout);
    setFits(fitAbsorption(samples, chroma.layerHeightMm));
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
    set({ notice: 'Applied the calibrated absorption values to C, M, Y and K.' });
  };

  return (
    <Section title="Calibration wizard">
      <p className="text-xs leading-relaxed text-ink-3">
        Print the step wedge (steps of {WEDGE_STEPS.join(', ')} layers at{' '}
        {chroma.layerHeightMm.toFixed(2)} mm, face-down, one multi-material print), photograph it
        on the same backlight you will use, then mark the wedge in the photo.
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
          Wedge STL ZIP
        </Button>
      </div>
      <Button onClick={() => void importPhoto()}>Import wedge photo…</Button>
      {photoName && (
        <>
          <canvas
            ref={canvasRef}
            className="w-full cursor-crosshair rounded border border-line"
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture(e.pointerId);
              dragRef.current = canvasPos(e);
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
            Drag a rectangle around the whole wedge (cyan row on top, steps left to right).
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
            Apply calibration
          </Button>
        </>
      )}
    </Section>
  );
}
