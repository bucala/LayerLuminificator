import { useTranslate } from './language';
import { useMemo, useRef, useState } from 'react';
import { type CurvePoint, IDENTITY_CURVE, normalizeCurve, sampleCurve } from './toneCurve';

const SIZE = 180;
const PAD = 8;
const INNER = SIZE - 2 * PAD;
const HIT = 9;

const toPx = ([x, y]: CurvePoint): [number, number] => [PAD + x * INNER, PAD + (1 - y) * INNER];

/**
 * Tone curve editor. Click to add a point, drag to move, double-click (or drag
 * far outside) to remove. The end points slide vertically only.
 */
export function ToneCurveEditor({
  curve,
  onChange,
}: {
  curve: CurvePoint[];
  onChange: (curve: CurvePoint[]) => void;
}) {
  const translate = useTranslate();
  const svg = useRef<SVGSVGElement>(null);
  const points = curve.length >= 2 ? curve : IDENTITY_CURVE;
  const [drag, setDrag] = useState<number | null>(null);

  const path = useMemo(() => {
    const s = sampleCurve(points, 96);
    return s
      .map((y, k) => {
        const [px, py] = toPx([k / 96, y]);
        return `${k === 0 ? 'M' : 'L'}${px.toFixed(1)},${py.toFixed(1)}`;
      })
      .join(' ');
  }, [points]);

  const local = (e: { clientX: number; clientY: number }): CurvePoint => {
    const r = svg.current!.getBoundingClientRect();
    const sx = SIZE / r.width;
    return [
      ((e.clientX - r.left) * sx - PAD) / INNER,
      1 - ((e.clientY - r.top) * sx - PAD) / INNER,
    ];
  };

  const hitIndex = (p: CurvePoint) => {
    const [px, py] = toPx(p);
    let best = -1;
    let bestD = HIT * HIT;
    points.forEach((q, k) => {
      const [qx, qy] = toPx(q);
      const d = (qx - px) ** 2 + (qy - py) ** 2;
      if (d <= bestD) {
        best = k;
        bestD = d;
      }
    });
    return best;
  };

  const commit = (next: CurvePoint[]) => onChange(normalizeCurve(next));

  const onPointerDown = (e: React.PointerEvent) => {
    const p = local(e);
    let k = hitIndex(p);
    if (k < 0) {
      const x = Math.min(0.99, Math.max(0.01, p[0]));
      const next = [...points, [x, Math.min(1, Math.max(0, p[1]))] as CurvePoint].sort(
        (a, b) => a[0] - b[0],
      );
      if (next.length > 16) return;
      k = next.findIndex((q) => q[0] === x);
      commit(next);
    }
    svg.current!.setPointerCapture(e.pointerId);
    setDrag(k);
  };

  const onPointerMove = (e: React.PointerEvent) => {
    if (drag === null) return;
    const [x, y] = local(e);
    const last = points.length - 1;
    const interior = drag > 0 && drag < last;
    if (interior && (y < -0.25 || y > 1.25)) {
      commit(points.filter((_, k) => k !== drag));
      setDrag(null);
      return;
    }
    const lo = drag === 0 ? 0 : points[drag - 1]![0] + 0.01;
    const hi = drag === last ? 1 : points[drag + 1]![0] - 0.01;
    const nx = drag === 0 ? 0 : drag === last ? 1 : Math.min(hi, Math.max(lo, x));
    const next = points.map((q, k) =>
      k === drag ? ([nx, Math.min(1, Math.max(0, y))] as CurvePoint) : q,
    );
    commit(next);
  };

  const onDoubleClick = (e: React.MouseEvent) => {
    const k = hitIndex(local(e));
    if (k > 0 && k < points.length - 1) commit(points.filter((_, j) => j !== k));
  };

  return (
    <div>
      <div className="mb-1 flex items-baseline justify-between text-xs">
        <span className="text-ink-2">{translate('Tónová krivka', 'Tone curve')}</span>
        <button
          type="button"
          className="text-ink-3 hover:text-ink-1 disabled:opacity-40"
          disabled={curve.length === 0}
          onClick={() => onChange([])}
        >
          {translate('Obnoviť', 'Reset')}
        </button>
      </div>
      <svg
        ref={svg}
        viewBox={`0 0 ${SIZE} ${SIZE}`}
        className="w-full max-w-[220px] touch-none select-none rounded border border-line bg-surface-1"
        role="img"
        aria-label="Tone curve: input brightness (left to right) to output brightness (bottom to top)"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={() => setDrag(null)}
        onPointerCancel={() => setDrag(null)}
        onDoubleClick={onDoubleClick}
      >
        <defs>
          <linearGradient id="tc-grad" x1="0" x2="1" y1="0" y2="0">
            <stop offset="0" stopColor="#000" />
            <stop offset="1" stopColor="#fff" />
          </linearGradient>
        </defs>
        {[0.25, 0.5, 0.75].map((t) => (
          <g key={t} className="stroke-line" strokeWidth={0.5}>
            <line x1={PAD + t * INNER} x2={PAD + t * INNER} y1={PAD} y2={PAD + INNER} />
            <line y1={PAD + t * INNER} y2={PAD + t * INNER} x1={PAD} x2={PAD + INNER} />
          </g>
        ))}
        <line
          x1={PAD}
          y1={PAD + INNER}
          x2={PAD + INNER}
          y2={PAD}
          className="stroke-ink-3"
          strokeWidth={0.5}
          strokeDasharray="3 3"
        />
        <rect x={PAD} y={SIZE - 5} width={INNER} height={3} fill="url(#tc-grad)" />
        <path d={path} fill="none" className="stroke-accent" strokeWidth={1.75} />
        {points.map((p, k) => {
          const [px, py] = toPx(p);
          return (
            <circle
              key={k}
              cx={px}
              cy={py}
              r={drag === k ? 5 : 4}
              className="fill-surface-0 stroke-accent"
              strokeWidth={1.5}
            />
          );
        })}
      </svg>
    </div>
  );
}
