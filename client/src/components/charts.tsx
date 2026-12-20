// Small chart kit for the Analytics page. Plain SVG/HTML: no chart library, works offline.
// Colours: validated categorical palette, used in fixed order (never cycled), text always in text colours.
import { useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import { ChartColumn, Table2 } from 'lucide-react';
import { cx } from './ui.tsx';

export const SERIES = ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2', '#ec4647'] as const;
/** Sequential blue, light -> dark (for magnitude, e.g. the busy-times grid). */
export const BLUES = ['#cce3fd', '#9dc8f7', '#6aabf1', '#338ced', '#2370cd', '#1757ac', '#0e3d7e'] as const;
const GRID = '#e7e7e7';
const AXIS = '#c2c2c2';
const INK2 = '#666666';
/** Text colour to put inside a filled block. */
const inkOn = (fill: string) => (fill === '#f2a600' ? '#0b0b0b' : '#ffffff');

// ---------- number helpers ----------
/** Whole rupees from cents: "Rs 12,345". */
export const rs = (cents: number) => `Rs ${Math.round(cents / 100).toLocaleString('en-LK')}`;
export const count = (n: number) => Math.round(n).toLocaleString('en-LK');

function niceStep(raw: number) {
  const p = 10 ** Math.floor(Math.log10(raw));
  const f = raw / p;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * p;
}
function niceScale(min: number, max: number, target = 4, integer = false) {
  if (max === min) max = min + 1;
  let step = niceStep((max - min) / target);
  if (integer) step = Math.max(1, Math.round(step));
  const lo = Math.floor(min / step) * step;
  const hi = Math.ceil(max / step) * step;
  const ticks: number[] = [];
  for (let v = lo; v <= hi + step / 2; v += step) ticks.push(Math.round(v * 1e6) / 1e6);
  return { lo, hi, ticks };
}
/** Axis label formatter: full numbers under 10,000, compact (K / M) when the axis reaches it. One style per axis. */
function axisFormatter(ticks: number[], money: boolean) {
  const div = money ? 100 : 1;
  const top = Math.max(...ticks.map((t) => Math.abs(t / div)));
  const step = ticks.length > 1 ? Math.abs(ticks[1]! - ticks[0]!) / div : 1;
  // enough decimals that no two ticks print the same (0.25M stays 0.25M, not 0.3M)
  const dec = (unit: number) => {
    let d = 0;
    while (d < 2 && Math.abs(Math.round((step / unit) * 10 ** d) - (step / unit) * 10 ** d) > 1e-6) d++;
    return d;
  };
  return (v: number) => {
    const n = v / div;
    if (n === 0) return '0';
    if (top < 10_000) return n.toLocaleString('en-LK', { maximumFractionDigits: step < 1 ? 2 : 0 });
    if (top < 1_000_000) return `${+(n / 1000).toFixed(dec(1000))}K`;
    return `${+(n / 1_000_000).toFixed(dec(1_000_000))}M`;
  };
}

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [w, setW] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    setW(el.clientWidth);
    const ro = new ResizeObserver(([e]) => setW(e!.contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w] as const;
}

// ---------- tooltip ----------
type TipRow = { color?: string; kind?: 'bar' | 'line'; name: string; value: string };
type Tip = { x: number; y: number; title: string; rows: TipRow[] } | null;

function TipBox({ tip, width }: { tip: Tip; width: number }) {
  if (!tip) return null;
  const flip = tip.x > width / 2;
  return (
    <div
      className="pointer-events-none absolute z-20 min-w-36 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs shadow-lg"
      style={{ left: tip.x + (flip ? -12 : 12), top: tip.y, transform: flip ? 'translateX(-100%)' : undefined }}
      role="status"
    >
      <div className="mb-1 font-medium text-slate-500">{tip.title}</div>
      {tip.rows.map((r, i) => (
        <div key={i} className="flex items-center gap-2 whitespace-nowrap">
          {r.color && <span className="inline-block h-0.5 w-3 rounded" style={{ background: r.color, height: 3 }} />}
          <span className="font-semibold text-slate-900 tabular-nums">{r.value}</span>
          <span className="text-slate-500">{r.name}</span>
        </div>
      ))}
    </div>
  );
}

// ---------- legend ----------
export function Legend({ items }: { items: { name: string; color: string; kind?: 'bar' | 'line' }[] }) {
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600">
      {items.map((it) => (
        <span key={it.name} className="inline-flex items-center gap-1.5">
          {it.kind === 'line' ? (
            <span className="inline-block w-4 rounded" style={{ background: it.color, height: 2 }} />
          ) : (
            <span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: it.color }} />
          )}
          {it.name}
        </span>
      ))}
    </div>
  );
}

// ---------- card with chart / table switch ----------
export type TableSpec = { columns: { label: string; num?: boolean }[]; rows: (string | number)[][] };

export function ChartCard({
  title,
  subtitle,
  actions,
  table,
  className,
  children,
}: {
  title: string;
  subtitle?: ReactNode;
  actions?: ReactNode;
  table?: TableSpec;
  className?: string;
  children: ReactNode;
}) {
  const [asTable, setAsTable] = useState(false);
  return (
    <section className={cx('min-w-0 rounded-xl border border-slate-200 bg-white shadow-sm', className)}>
      <header className="flex flex-wrap items-start justify-between gap-2 px-4 pt-3">
        <div className="min-w-0">
          <h3 className="font-semibold text-slate-800">{title}</h3>
          {subtitle && <p className="text-xs text-slate-500">{subtitle}</p>}
        </div>
        <div className="no-print flex flex-wrap items-center gap-2">
          {actions}
          {table && (
            <button
              type="button"
              onClick={() => setAsTable((v) => !v)}
              className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2 py-1 text-xs text-slate-600 hover:bg-slate-50"
              title={asTable ? 'Show chart' : 'Show the numbers as a table'}
            >
              {asTable ? <ChartColumn className="h-3.5 w-3.5" /> : <Table2 className="h-3.5 w-3.5" />}
              {asTable ? 'Chart' : 'Table'}
            </button>
          )}
        </div>
      </header>
      <div className="p-4 pt-3">
        {asTable && table ? (
          <div className="max-h-80 overflow-auto rounded-lg border border-slate-100">
            <table className="tbl">
              <thead>
                <tr>{table.columns.map((c) => <th key={c.label} className={c.num ? 'text-right' : undefined}>{c.label}</th>)}</tr>
              </thead>
              <tbody>
                {table.rows.map((r, i) => (
                  <tr key={i}>{r.map((v, j) => <td key={j} className={table.columns[j]?.num ? 'num' : undefined}>{v}</td>)}</tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          children
        )}
      </div>
    </section>
  );
}

// ---------- columns + lines on one axis ----------
export type XYSeries = { key: string; name: string; color: string; kind: 'bar' | 'line' };

function barPath(x: number, w: number, y0: number, y1: number) {
  const h = Math.abs(y1 - y0);
  if (h < 0.5) return '';
  const r = Math.min(4, w / 2, h);
  return y1 < y0
    ? `M${x},${y0}V${y1 + r}A${r},${r} 0 0 1 ${x + r},${y1}H${x + w - r}A${r},${r} 0 0 1 ${x + w},${y1 + r}V${y0}Z`
    : `M${x},${y0}V${y1 - r}A${r},${r} 0 0 0 ${x + r},${y1}H${x + w - r}A${r},${r} 0 0 0 ${x + w},${y1 - r}V${y0}Z`;
}

export function XYChart({
  data,
  series,
  xTick,
  xTitle,
  format,
  money = true,
  height = 240,
  refLine,
  label,
}: {
  data: Record<string, any>[];
  series: XYSeries[];
  xTick: (d: Record<string, any>) => string;
  xTitle: (d: Record<string, any>) => string;
  format: (v: number) => string;
  money?: boolean;
  height?: number;
  refLine?: { value: number; name: string };
  label: string;
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hi, setHi] = useState<number | null>(null);
  const n = data.length;
  const vals = data.flatMap((d) => series.map((s) => d[s.key])).filter((v): v is number => typeof v === 'number');
  const scale = niceScale(Math.min(0, ...vals), Math.max(0, ...vals, refLine?.value ?? 0), 4, !money);
  const fmtAxis = axisFormatter(scale.ticks, money);
  const tickText = scale.ticks.map(fmtAxis);
  const M = { l: Math.max(...tickText.map((t) => t.length)) * 7 + 14, r: 10, t: 12, b: 24 };
  const pw = Math.max(10, width - M.l - M.r);
  const ph = height - M.t - M.b;
  const band = pw / Math.max(1, n);
  const y = (v: number) => M.t + ph * (1 - (v - scale.lo) / (scale.hi - scale.lo));
  const cxOf = (i: number) => M.l + band * (i + 0.5);
  const barW = Math.max(1, Math.min(24, band * 0.7, band - 2));
  const y0 = y(0);

  const labelW = Math.max(1, ...data.map((d) => xTick(d).length)) * 6.6 + 8;
  const every = Math.max(1, Math.ceil(n / Math.max(1, Math.floor(pw / labelW))));

  const linePath = (key: string) => {
    let d = '';
    let pen = false;
    data.forEach((row, i) => {
      const v = row[key];
      if (typeof v !== 'number') return void (pen = false);
      d += `${pen ? 'L' : 'M'}${cxOf(i)},${y(v)}`;
      pen = true;
    });
    return d;
  };
  const lastIdx = (key: string) => {
    for (let i = n - 1; i >= 0; i--) if (typeof data[i]![key] === 'number') return i;
    return -1;
  };

  const tip: Tip =
    hi === null || !data[hi]
      ? null
      : {
          x: cxOf(hi),
          y: M.t,
          title: xTitle(data[hi]!),
          rows: series
            .filter((s) => typeof data[hi]![s.key] === 'number')
            .map((s) => ({ color: s.color, kind: s.kind, name: s.name, value: format(data[hi]![s.key]) })),
        };

  const onMove = (e: PointerEvent<SVGRectElement>) => {
    const box = (e.currentTarget.ownerSVGElement as SVGSVGElement).getBoundingClientRect();
    const i = Math.floor((e.clientX - box.left - M.l) / band);
    setHi(Math.max(0, Math.min(n - 1, i)));
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'ArrowRight') setHi((h) => Math.min(n - 1, (h ?? -1) + 1));
    else if (e.key === 'ArrowLeft') setHi((h) => Math.max(0, (h ?? n) - 1));
    else return;
    e.preventDefault();
  };

  return (
    <div className="space-y-2">
      {series.length >= 2 && <Legend items={series} />}
      <div ref={ref} className="relative outline-none" tabIndex={0} aria-label={label} onKeyDown={onKey} onFocus={() => setHi((h) => h ?? n - 1)} onBlur={() => setHi(null)}>
        {width > 0 && (
          <svg width={width} height={height} role="img" aria-label={label} className="block select-none">
            {scale.ticks.map((t, i) => (
              <g key={t}>
                <line x1={M.l} x2={M.l + pw} y1={y(t)} y2={y(t)} stroke={t === 0 ? AXIS : GRID} strokeWidth={1} shapeRendering="crispEdges" />
                <text x={M.l - 8} y={y(t)} dy="0.32em" textAnchor="end" fontSize={11} fill={INK2} className="tabular-nums">
                  {tickText[i]}
                </text>
              </g>
            ))}
            {data.map((d, i) =>
              (n - 1 - i) % every === 0 ? (
                <text key={i} x={cxOf(i)} y={height - 6} textAnchor="middle" fontSize={11} fill={INK2}>
                  {xTick(d)}
                </text>
              ) : null,
            )}
            {hi !== null && <line x1={cxOf(hi)} x2={cxOf(hi)} y1={M.t} y2={M.t + ph} stroke={AXIS} strokeWidth={1} />}
            {series
              .filter((s) => s.kind === 'bar')
              .map((s) =>
                data.map((d, i) =>
                  typeof d[s.key] === 'number' ? (
                    <path key={`${s.key}${i}`} d={barPath(cxOf(i) - barW / 2, barW, y0, y(d[s.key]))} fill={s.color} opacity={hi === null || hi === i ? 1 : 0.55} />
                  ) : null,
                ),
              )}
            {refLine && (
              <g>
                <line x1={M.l} x2={M.l + pw} y1={y(refLine.value)} y2={y(refLine.value)} stroke={INK2} strokeWidth={1.5} strokeDasharray="6 4" />
                <text x={M.l + pw} y={y(refLine.value) - 5} textAnchor="end" fontSize={11} fill={INK2} stroke="#fff" strokeWidth={3} paintOrder="stroke">
                  {refLine.name} {format(refLine.value)}
                </text>
              </g>
            )}
            {series
              .filter((s) => s.kind === 'line')
              .map((s) => {
                const li = lastIdx(s.key);
                return (
                  <g key={s.key}>
                    <path d={linePath(s.key)} fill="none" stroke={s.color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
                    {li >= 0 && hi === null && <circle cx={cxOf(li)} cy={y(data[li]![s.key])} r={4} fill={s.color} stroke="#fff" strokeWidth={2} />}
                    {hi !== null && typeof data[hi]?.[s.key] === 'number' && (
                      <circle cx={cxOf(hi)} cy={y(data[hi]![s.key])} r={4.5} fill={s.color} stroke="#fff" strokeWidth={2} />
                    )}
                  </g>
                );
              })}
            <rect x={M.l} y={0} width={pw} height={height} fill="transparent" onPointerMove={onMove} onPointerLeave={() => setHi(null)} />
          </svg>
        )}
        <TipBox tip={tip} width={width} />
      </div>
    </div>
  );
}

// ---------- ranked horizontal bars ----------
export function HBars({
  rows,
  format,
  color = SERIES[0],
  label,
}: {
  rows: { label: string; value: number; extra?: string }[];
  format: (v: number) => string;
  color?: string;
  label: string;
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [tip, setTip] = useState<Tip>(null);
  const max = Math.max(1, ...rows.map((r) => r.value));
  const show = (r: (typeof rows)[number], el: HTMLElement) => {
    const box = ref.current!.getBoundingClientRect();
    const b = el.getBoundingClientRect();
    setTip({ x: b.left - box.left + b.width * 0.4, y: b.bottom - box.top + 2, title: r.label, rows: [{ color, name: r.extra ?? '', value: format(r.value) }] });
  };
  return (
    <div ref={ref} className="relative" role="list" aria-label={label}>
      <div className="grid grid-cols-[minmax(0,40%)_minmax(0,1fr)] items-center gap-x-3 gap-y-1.5 text-sm">
        {rows.map((r, i) => (
          <div
            key={i}
            role="listitem"
            tabIndex={0}
            className="col-span-2 grid grid-cols-subgrid items-center rounded py-0.5 outline-none hover:bg-slate-50 focus-visible:bg-slate-50"
            onPointerEnter={(e) => show(r, e.currentTarget)}
            onPointerLeave={() => setTip(null)}
            onFocus={(e) => show(r, e.currentTarget)}
            onBlur={() => setTip(null)}
          >
            <span className="truncate text-slate-700" title={r.label}>
              {r.label}
            </span>
            <span className="flex min-w-0 items-center gap-2">
              <span className="block h-3.5 shrink-0 rounded-r" style={{ width: `${Math.max(r.value > 0 ? 0.6 : 0, (Math.max(0, r.value) / max) * 72)}%`, background: color }} />
              <span className="whitespace-nowrap text-xs font-medium text-slate-700 tabular-nums">{format(r.value)}</span>
            </span>
          </div>
        ))}
      </div>
      <TipBox tip={tip} width={width} />
    </div>
  );
}

// ---------- one whole split into parts (tall segmented bar) ----------
export function SegmentedBar({ parts, format, label }: { parts: { name: string; value: number; color: string }[]; format: (v: number) => string; label: string }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [tip, setTip] = useState<Tip>(null);
  const shown = parts.filter((p) => p.value > 0);
  const total = shown.reduce((a, p) => a + p.value, 0) || 1;
  return (
    <div className="space-y-3">
      <div ref={ref} className="relative flex h-7 gap-[2px]" role="list" aria-label={label}>
        {shown.map((p) => {
          const share = p.value / total;
          const text = `${Math.round(share * 100)}%`;
          const fits = width * share >= text.length * 7.5 + 12;
          return (
            <div
              key={p.name}
              role="listitem"
              tabIndex={0}
              aria-label={`${p.name}: ${format(p.value)} (${text})`}
              className="flex h-7 min-w-[3px] items-center rounded px-1.5 text-xs font-semibold outline-none hover:brightness-95 focus-visible:ring-2 focus-visible:ring-slate-400"
              style={{ flex: `${share} 1 0`, background: p.color, color: inkOn(p.color) }}
              onPointerEnter={(e) => {
                const box = ref.current!.getBoundingClientRect();
                const b = e.currentTarget.getBoundingClientRect();
                setTip({ x: b.left - box.left + b.width / 2, y: 34, title: p.name, rows: [{ color: p.color, name: text, value: format(p.value) }] });
              }}
              onPointerLeave={() => setTip(null)}
            >
              {fits ? text : ''}
            </div>
          );
        })}
        <TipBox tip={tip} width={width} />
      </div>
      <div className="grid gap-1.5 text-sm">
        {shown.map((p) => (
          <div key={p.name} className="flex items-center justify-between gap-3">
            <span className="inline-flex min-w-0 items-center gap-2 text-slate-700">
              <span className="inline-block h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: p.color }} />
              <span className="truncate">{p.name}</span>
            </span>
            <span className="font-medium text-slate-800 tabular-nums">{format(p.value)}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

// ---------- busy-times grid (weekday x hour) ----------
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const hourName = (h: number) => `${((h + 11) % 12) + 1}${h < 12 ? 'am' : 'pm'}`;

export function Heatmap({ cells, format }: { cells: { wd: number; h: number; bills: number; net: number }[]; format: (v: number) => string }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [tip, setTip] = useState<Tip>(null);
  const withData = cells.filter((c) => c.bills > 0).map((c) => c.h);
  const h0 = Math.min(9, ...withData);
  const h1 = Math.max(21, ...withData);
  const hours = Array.from({ length: h1 - h0 + 1 }, (_, i) => h0 + i);
  const at = new Map(cells.map((c) => [`${c.wd}-${c.h}`, c]));
  const max = Math.max(1, ...cells.map((c) => c.bills));
  const fill = (b: number) => (b <= 0 ? '#f1f5f9' : BLUES[Math.min(BLUES.length - 1, Math.floor((b / max) * BLUES.length - 1e-9))]!);
  const tickEvery = width && width / hours.length < 34 ? 2 : 1;
  return (
    <div ref={ref} className="relative space-y-3">
      <div className="grid gap-[2px] text-[11px] text-slate-500" style={{ gridTemplateColumns: `2.75rem repeat(${hours.length}, minmax(0, 1fr))` }}>
        <span />
        {hours.map((h, i) => (
          <span key={h} className="text-center tabular-nums">
            {i % tickEvery === 0 ? hourName(h) : ''}
          </span>
        ))}
        {[1, 2, 3, 4, 5, 6, 0].map((wd) => (
          <div key={wd} className="contents">
            <span className="self-center pr-1">{DAYS[wd]!.slice(0, 3)}</span>
            {hours.map((h) => {
              const c = at.get(`${wd}-${h}`);
              const bills = c?.bills ?? 0;
              return (
                <div
                  key={h}
                  tabIndex={0}
                  aria-label={`${DAYS[wd]} ${hourName(h)}: ${bills} bills`}
                  className="h-6 rounded-[3px] outline-none hover:ring-2 hover:ring-slate-500 focus-visible:ring-2 focus-visible:ring-slate-500"
                  style={{ background: fill(bills) }}
                  onPointerEnter={(e) => {
                    const box = ref.current!.getBoundingClientRect();
                    const b = e.currentTarget.getBoundingClientRect();
                    setTip({
                      x: b.left - box.left + b.width / 2,
                      y: b.bottom - box.top + 4,
                      title: `${DAYS[wd]}, ${hourName(h)} – ${hourName(h + 1)}`,
                      rows: [
                        { name: 'bills', value: count(bills) },
                        { name: 'sales', value: format(c?.net ?? 0) },
                      ],
                    });
                  }}
                  onPointerLeave={() => setTip(null)}
                />
              );
            })}
          </div>
        ))}
      </div>
      <div className="flex items-center gap-2 text-xs text-slate-500">
        <span>Fewer bills</span>
        <span className="flex gap-[2px]">
          {BLUES.map((b) => (
            <span key={b} className="inline-block h-3 w-5 rounded-[2px]" style={{ background: b }} />
          ))}
        </span>
        <span>More bills</span>
      </div>
      <TipBox tip={tip} width={width} />
    </div>
  );
}

// ---------- stat tile with change vs previous period + sparkline ----------
export function Sparkline({ values, color = SERIES[0] }: { values: number[]; color?: string }) {
  const [ref, w] = useWidth<HTMLDivElement>();
  const h = 28;
  if (values.length < 2) return <div ref={ref} style={{ height: h }} />;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const x = (i: number) => 3 + (i / (values.length - 1)) * (w - 6);
  const y = (v: number) => 3 + (h - 6) * (1 - (max === min ? 0.5 : (v - min) / (max - min)));
  const pts = values.map((v, i) => `${x(i)},${y(v)}`).join(' ');
  return (
    <div ref={ref} style={{ height: h }} aria-hidden>
      {w > 0 && (
        <svg width={w} height={h} className="block">
          <polyline points={pts} fill="none" stroke="#cbd5e1" strokeWidth={1.5} strokeLinejoin="round" strokeLinecap="round" />
          <circle cx={x(values.length - 1)} cy={y(values.at(-1)!)} r={3} fill={color} />
        </svg>
      )}
    </div>
  );
}

export function KpiTile({
  label,
  value,
  cur,
  prev,
  prevLabel,
  upIsGood = true,
  sub,
  trend,
}: {
  label: string;
  value: string;
  cur: number;
  prev: number;
  prevLabel: string;
  upIsGood?: boolean;
  sub?: string;
  trend?: number[];
}) {
  const pct = prev ? ((cur - prev) / Math.abs(prev)) * 100 : null;
  const up = pct !== null && pct >= 0;
  const good = pct !== null && (Math.abs(pct) < 0.5 || up === upIsGood);
  return (
    <div className="@container min-w-0 rounded-xl border border-slate-200 bg-white p-3 shadow-sm @[12rem]:p-4">
      <div className="truncate text-xs font-semibold text-slate-500" title={label}>
        {label}
      </div>
      <div className="mt-1 text-lg leading-tight font-bold break-words text-slate-900 @[11rem]:text-2xl">{value}</div>
      <div className="mt-1 min-h-4 text-xs" title={prevLabel}>
        {pct === null ? (
          <span className="text-slate-400">No figures for the period before</span>
        ) : (
          <span className={good ? 'text-emerald-700' : 'text-rose-700'}>
            {Math.abs(pct) < 0.5 ? '● same' : `${up ? '▲' : '▼'} ${Math.abs(pct).toFixed(Math.abs(pct) < 10 ? 1 : 0)}%`}
            <span className="text-slate-500"> vs period before</span>
          </span>
        )}
      </div>
      {sub && <div className="text-xs text-slate-500">{sub}</div>}
      {trend && (
        <div className="mt-2">
          <Sparkline values={trend} />
        </div>
      )}
    </div>
  );
}

