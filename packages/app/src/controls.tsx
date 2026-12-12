import type { ReactNode } from 'react';

export function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="border-b border-line p-4">
      <h2 className="mb-3 text-xs font-semibold uppercase tracking-wider text-ink-3">{title}</h2>
      <div className="space-y-3">{children}</div>
    </section>
  );
}

export function Slider({
  label,
  value,
  min,
  max,
  step,
  unit,
  disabled,
  format,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  unit?: string;
  disabled?: boolean;
  format?: (v: number) => string;
  onChange: (v: number) => void;
}) {
  return (
    <label className={`block ${disabled ? 'opacity-45' : ''}`}>
      <span className="mb-1 flex items-baseline justify-between text-xs">
        <span className="text-ink-2">{label}</span>
        <span className="tabular-nums text-ink-1">
          {format ? format(value) : value}
          {unit && <span className="ml-1 text-ink-3">{unit}</span>}
        </span>
      </span>
      <input
        type="range"
        className="w-full accent-accent pointer-coarse:min-h-11"
        min={min}
        max={max}
        step={step}
        value={Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : min}
        disabled={disabled}
        onChange={(e) => onChange(e.target.valueAsNumber)}
      />
    </label>
  );
}

export function Toggle({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <label className="flex items-center gap-2 text-xs text-ink-2">
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="accent-accent"
      />
      {label}
    </label>
  );
}

export function Segmented<T extends string | number>({
  label,
  options,
  value,
  onChange,
}: {
  label?: string;
  options: Array<{ value: T; label: string; title?: string }>;
  value: T;
  onChange: (v: T) => void;
}) {
  return (
    <div>
      {label && <div className="mb-1 text-xs text-ink-2">{label}</div>}
      <div className="flex rounded-md border border-line p-0.5" role="radiogroup">
        {options.map((o) => (
          <button
            key={String(o.value)}
            type="button"
            role="radio"
            aria-checked={value === o.value}
            title={o.title}
            onClick={() => onChange(o.value)}
            className={`flex-1 rounded px-2 py-1 text-xs transition-colors ${
              value === o.value ? 'bg-surface-2 text-ink-1' : 'text-ink-3 hover:text-ink-2'
            }`}
          >
            {o.label}
          </button>
        ))}
      </div>
    </div>
  );
}

export function Button({
  children,
  onClick,
  primary,
  disabled,
  title,
  className = '',
}: {
  children: ReactNode;
  onClick: () => void;
  primary?: boolean;
  disabled?: boolean;
  title?: string;
  className?: string;
}) {
  return (
    <button
      type="button"
      title={title}
      onClick={onClick}
      disabled={disabled}
      className={`rounded-md px-3 py-2 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
        primary
          ? 'bg-accent text-surface-0 hover:bg-accent/90'
          : 'border border-line text-ink-2 hover:bg-surface-1'
      } ${className}`}
    >
      {children}
    </button>
  );
}

export function Notice({ error, notice }: { error: string | null; notice: string | null }) {
  if (error) {
    return (
      <p className="rounded border border-danger/40 bg-danger/10 p-2 text-xs text-danger">
        {error}
      </p>
    );
  }
  if (notice) {
    return <p className="rounded border border-ok/40 bg-ok/10 p-2 text-xs text-ok">{notice}</p>;
  }
  return null;
}
