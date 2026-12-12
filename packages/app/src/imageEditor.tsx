import { useCallback, useEffect, useRef, useState } from 'react';
import type { CropRect, LumaImageData, PreparedImage } from '@ll/schemas';
import { canvasSize } from './derive';

/** Converts linear-light u16 luminance to an 8-bit sRGB canvas image. */
function toImageData(img: LumaImageData): ImageData {
  const out = new ImageData(img.width, img.height);
  for (let i = 0; i < img.data.length; i++) {
    const l = img.data[i]! / 65535;
    const s = l <= 0.0031308 ? l * 12.92 : 1.055 * Math.pow(l, 1 / 2.4) - 0.055;
    const v = Math.round(Math.min(1, Math.max(0, s)) * 255);
    out.data.fill(255, i * 4 + 3, i * 4 + 4);
    out.data[i * 4] = out.data[i * 4 + 1] = out.data[i * 4 + 2] = v;
  }
  return out;
}

type DragMode = 'move' | 'nw' | 'ne' | 'sw' | 'se';

const HANDLES: Array<{ mode: DragMode; x: (c: CropRect) => number; y: (c: CropRect) => number }> = [
  { mode: 'nw', x: (c) => c.x, y: (c) => c.y },
  { mode: 'ne', x: (c) => c.x + c.w, y: (c) => c.y },
  { mode: 'sw', x: (c) => c.x, y: (c) => c.y + c.h },
  { mode: 'se', x: (c) => c.x + c.w, y: (c) => c.y + c.h },
];

const MIN_CROP = 0.05;

/**
 * Crop editor over the picture's canvas (quarter turns applied). The crop
 * rectangle is dragged/resized directly; coordinates stay normalised.
 */
export function CropEditor({
  image,
  color = false,
  rotateQuarter,
  crop,
  onChange,
}: {
  image: PreparedImage;
  color?: boolean;
  rotateQuarter: number;
  crop: CropRect;
  onChange: (c: CropRect) => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [drag, setDrag] = useState<{
    mode: DragMode;
    start: [number, number];
    crop: CropRect;
  } | null>(null);
  const size = canvasSize(image.preview, rotateQuarter);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    canvas.width = size.width;
    canvas.height = size.height;
    const rgba = color ? image.rgba : null;
    const source = rgba
      ? new ImageData(new Uint8ClampedArray(rgba.data), rgba.width, rgba.height)
      : toImageData(image.preview);
    const off = document.createElement('canvas');
    off.width = source.width;
    off.height = source.height;
    off.getContext('2d')!.putImageData(source, 0, 0);
    ctx.save();
    ctx.translate(size.width / 2, size.height / 2);
    ctx.rotate((rotateQuarter * Math.PI) / 2);
    ctx.fillStyle = '#fff';
    ctx.fillRect(
      -image.preview.width / 2,
      -image.preview.height / 2,
      image.preview.width,
      image.preview.height,
    );
    ctx.drawImage(
      off,
      -image.preview.width / 2,
      -image.preview.height / 2,
      image.preview.width,
      image.preview.height,
    );
    ctx.restore();
  }, [color, image, rotateQuarter, size.width, size.height]);

  const toNormalised = (e: { clientX: number; clientY: number }): [number, number] => {
    const rect = canvasRef.current!.getBoundingClientRect();
    return [
      Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width)),
      Math.min(1, Math.max(0, (e.clientY - rect.top) / rect.height)),
    ];
  };

  const applyDrag = useCallback(
    (point: [number, number], d: NonNullable<typeof drag>): CropRect => {
      const [dx, dy] = [point[0] - d.start[0], point[1] - d.start[1]];
      const c = d.crop;
      const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
      if (d.mode === 'move') {
        return {
          ...c,
          x: clamp(c.x + dx, 0, 1 - c.w),
          y: clamp(c.y + dy, 0, 1 - c.h),
        };
      }
      let [x0, y0, x1, y1] = [c.x, c.y, c.x + c.w, c.y + c.h];
      if (d.mode.includes('w')) x0 = clamp(x0 + dx, 0, x1 - MIN_CROP);
      if (d.mode.includes('e')) x1 = clamp(x1 + dx, x0 + MIN_CROP, 1);
      if (d.mode.includes('n')) y0 = clamp(y0 + dy, 0, y1 - MIN_CROP);
      if (d.mode.includes('s')) y1 = clamp(y1 + dy, y0 + MIN_CROP, 1);
      return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
    },
    [],
  );

  const pct = (v: number) => `${v * 100}%`;
  return (
    <div
      className="relative w-full touch-none select-none overflow-hidden rounded border border-line"
      style={{ aspectRatio: `${size.width} / ${size.height}` }}
    >
      <canvas ref={canvasRef} className="absolute inset-0 h-full w-full" />
      {/* Dimmed area outside the crop. */}
      <div
        className="pointer-events-none absolute bg-black/55"
        style={{ left: 0, top: 0, right: 0, height: pct(crop.y) }}
      />
      <div
        className="pointer-events-none absolute bg-black/55"
        style={{ left: 0, top: pct(crop.y + crop.h), right: 0, bottom: 0 }}
      />
      <div
        className="pointer-events-none absolute bg-black/55"
        style={{ left: 0, top: pct(crop.y), width: pct(crop.x), height: pct(crop.h) }}
      />
      <div
        className="pointer-events-none absolute bg-black/55"
        style={{
          left: pct(crop.x + crop.w),
          top: pct(crop.y),
          right: 0,
          height: pct(crop.h),
        }}
      />
      {/* Crop frame. */}
      <div
        role="presentation"
        className="absolute cursor-move border-2 border-accent"
        style={{
          left: pct(crop.x),
          top: pct(crop.y),
          width: pct(crop.w),
          height: pct(crop.h),
        }}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          setDrag({ mode: 'move', start: toNormalised(e), crop });
        }}
        onPointerMove={(e) => {
          if (drag) onChange(applyDrag(toNormalised(e), drag));
        }}
        onPointerUp={() => setDrag(null)}
      />
      {HANDLES.map((h) => (
        <div
          key={h.mode}
          role="presentation"
          className="absolute h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-sm border border-surface-0 bg-accent"
          style={{ left: pct(h.x(crop)), top: pct(h.y(crop)), cursor: `${h.mode}-resize` }}
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            e.stopPropagation();
            setDrag({ mode: h.mode, start: toNormalised(e), crop });
          }}
          onPointerMove={(e) => {
            if (drag) onChange(applyDrag(toNormalised(e), drag));
          }}
          onPointerUp={() => setDrag(null)}
        />
      ))}
    </div>
  );
}
