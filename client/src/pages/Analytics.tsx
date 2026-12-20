import { useMemo, useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { api } from '../lib/api.ts';
import { daysAgo, METHOD_LABEL, monthStart, todayStr } from '../lib/format.ts';
import { Page } from '../components/Layout.tsx';
import { cx, ErrorBox, PageHeader, Spinner } from '../components/ui.tsx';
import { ChartCard, count, Heatmap, HBars, KpiTile, rs, SegmentedBar, SERIES, XYChart } from '../components/charts.tsx';

// ---------- periods ----------
type Preset = 'today' | 'yesterday' | 'last7' | 'thisMonth' | 'last30' | 'last90' | 'thisYear' | 'last12m' | 'all' | 'custom';
type Bucket = 'day' | 'week' | 'month';

const PRESETS: { id: Preset; label: string }[] = [
  { id: 'today', label: 'Today' },
  { id: 'yesterday', label: 'Yesterday' },
  { id: 'last7', label: 'Last 7 days' },
  { id: 'thisMonth', label: 'This month' },
  { id: 'last30', label: 'Last 30 days' },
  { id: 'last90', label: 'Last 90 days' },
  { id: 'thisYear', label: 'This year' },
  { id: 'last12m', label: 'Last 12 months' },
  { id: 'all', label: 'All time' },
];

function presetRange(p: Preset, firstSale?: string | null): [string, string] {
  const t = todayStr();
  const now = new Date();
  switch (p) {
    case 'today': return [t, t];
    case 'yesterday': return [daysAgo(1), daysAgo(1)];
    case 'last7': return [daysAgo(6), t];
    case 'thisMonth': return [monthStart(), t];
    case 'last90': return [daysAgo(89), t];
    case 'thisYear': return [`${now.getFullYear()}-01-01`, t];
    case 'last12m': return [todayStr(new Date(now.getFullYear(), now.getMonth() - 11, 1)), t];
    case 'all': return [(firstSale ?? '2020-01-01').slice(0, 10), t];
    default: return [daysAgo(29), t];
  }
}
const daysBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000) + 1;
const autoBucket = (from: string, to: string): Bucket => {
  const d = daysBetween(from, to);
  return d <= 45 ? 'day' : d <= 200 ? 'week' : 'month';
};

// ---------- labels ----------
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTH = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const dayLabel = (k: string) => `${+k.slice(8, 10)} ${MON[+k.slice(5, 7) - 1]}`;
const longDay = (k: string) => `${WD[new Date(k + 'T00:00:00').getDay()]}, ${dayLabel(k)} ${k.slice(0, 4)}`;
const monthLabel = (k: string) => `${MON[+k.slice(5, 7) - 1]} ${k.slice(2, 4)}`;
const prettyRange = (a: string, b: string) => (a === b ? longDay(a) : `${dayLabel(a)} ${a.slice(0, 4)} – ${dayLabel(b)} ${b.slice(0, 4)}`);

const METHOD_COLOR: Record<string, string> = { cash: SERIES[0], card: SERIES[1], bank: SERIES[2], cheque: SERIES[3], credit_note: SERIES[4] };
const METHOD_ORDER = ['cash', 'card', 'bank', 'cheque', 'credit_note'];
const BANDS = ['Under 1,000', '1,000–2,000', '2,000–3,000', '3,000–5,000', '5,000–10,000', '10,000 +'];

/** Keep the top N rows; fold the rest into "Other" so colours/rows never run out. */
function foldTop<T extends { label: string; net: number; qty: number }>(rows: T[], n = 8) {
  if (rows.length <= n) return rows;
  const rest = rows.slice(n - 1);
  return [...rows.slice(0, n - 1), { label: `Other (${rest.length})`, net: rest.reduce((a, r) => a + r.net, 0), qty: rest.reduce((a, r) => a + r.qty, 0) } as T];
}

export function AnalyticsPage() {
  const [preset, setPreset] = useState<Preset>('last30');
  const [range, setRange] = useState<[string, string]>(() => presetRange('last30'));
  const [bucket, setBucket] = useState<Bucket>('day');
  const [from, to] = range;

  const q = useQuery({
    queryKey: ['analytics', from, to, bucket],
    queryFn: () => api.get('/reports/analytics', { from, to, bucket }),
    placeholderData: keepPreviousData,
  });
  const x = q.data;

  const choose = (p: Preset) => {
    const r = presetRange(p, x?.firstSale);
    setPreset(p);
    setRange(r);
    setBucket(autoBucket(r[0], r[1]));
  };
  const setCustom = (i: 0 | 1, v: string) => {
    if (!v) return;
    const r: [string, string] = i === 0 ? [v, to] : [from, v];
    setPreset('custom');
    setRange(r);
    setBucket(autoBucket(r[0], r[1]));
  };

  const view = useMemo(() => {
    if (!x) return null;
    const t = x.totals;
    const trend = x.trend.map((r: any) => ({ ...r, avg: r.bills ? r.net / r.bills : 0 }));
    const avgBucket = trend.length ? trend.reduce((a: number, r: any) => a + r.net, 0) / trend.length : 0;
    const methods = METHOD_ORDER.map((m) => ({ name: METHOD_LABEL[m] ?? m, value: x.byMethod.find((r: any) => r.method === m)?.amount ?? 0, color: METHOD_COLOR[m]! }));
    const bands = BANDS.map((label, i) => ({ label, bills: x.bands.find((b: any) => b.band === i)?.bills ?? 0, net: x.bands.find((b: any) => b.band === i)?.net ?? 0 }));
    // This year vs last year by month.
    const nowKey = todayStr().slice(0, 7);
    const firstKey = (x.firstSale ?? '9999').slice(0, 7);
    const ym = new Map(x.yearly.map((r: any) => [`${r.y}-${String(r.m).padStart(2, '0')}`, r.net]));
    const monthVal = (y: number, m: number) => {
      const k = `${y}-${String(m).padStart(2, '0')}`;
      return k > nowKey || k < firstKey ? null : ((ym.get(k) as number) ?? 0);
    };
    const yearly = MON.map((name, i) => ({ name, i, cur: monthVal(x.year, i + 1), prev: monthVal(x.year - 1, i + 1) }));
    const hasLastYear = yearly.some((r) => r.prev !== null);
    return { t, p: x.prev, trend, avgBucket, methods, bands, yearly, hasLastYear };
  }, [x]);

  const bucketTick = (k: string) => (bucket === 'month' ? monthLabel(k) : dayLabel(k));
  const bucketTitle = (k: string) => (bucket === 'month' ? `${MONTH[+k.slice(5, 7) - 1]} ${k.slice(0, 4)}` : bucket === 'week' ? `Week from ${longDay(k)}` : longDay(k));
  const bucketWord = { day: 'day', week: 'week', month: 'month' }[bucket];

  return (
    <Page>
      <PageHeader title="Analytics" subtitle="Sales, profit and busy times as charts. Pick a period; every chart below follows it." />

      {/* Filters: one row, above everything they control */}
      <div className="no-print mb-4 flex flex-wrap items-center gap-2">
        <div className="flex flex-wrap gap-1 rounded-xl bg-slate-200/70 p-1">
          {PRESETS.map((p) => (
            <button
              key={p.id}
              type="button"
              disabled={p.id === 'all' && !x?.firstSale}
              onClick={() => choose(p.id)}
              className={cx('rounded-lg px-2.5 py-1 text-sm', preset === p.id ? 'bg-white font-semibold text-indigo-700 shadow-sm' : 'text-slate-600 hover:text-slate-900')}
            >
              {p.label}
            </button>
          ))}
        </div>
        <label className="flex items-center gap-1 text-sm text-slate-600">
          From
          <input type="date" value={from} max={to} onChange={(e) => setCustom(0, e.target.value)} className="rounded-lg border border-slate-300 bg-white px-2 py-1 text-sm" />
        </label>
        <label className="flex items-center gap-1 text-sm text-slate-600">
          To
          <input type="date" value={to} min={from} onChange={(e) => setCustom(1, e.target.value)} className="rounded-lg border border-slate-300 bg-white px-2 py-1 text-sm" />
        </label>
      </div>

      {q.error && <ErrorBox error={q.error} />}
      {!x || !view ? (
        <Spinner />
      ) : (
        <div className={cx('space-y-4 transition-opacity', q.isFetching && 'opacity-60')}>
          <p className="text-sm text-slate-500">
            {prettyRange(x.from, x.to)} · compared with {prettyRange(x.prevFrom, x.prevTo)}
          </p>

          {view.t.bills === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center">
              <p className="font-semibold text-slate-700">No sales in this period.</p>
              {x.lastSale && <p className="mt-1 text-sm text-slate-500">The last sale was on {longDay(x.lastSale.slice(0, 10))}.</p>}
              <div className="mt-4 flex flex-wrap justify-center gap-2">
                {(['last12m', 'thisYear', 'all'] as Preset[]).map((p) => (
                  <button key={p} type="button" onClick={() => choose(p)} className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm hover:bg-slate-50">
                    Show {PRESETS.find((z) => z.id === p)!.label.toLowerCase()}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <>
              {/* Headline figures */}
              <div className="grid grid-cols-2 gap-3 @3xl:grid-cols-3 @6xl:grid-cols-5">
                <KpiTile label="Sales" value={rs(view.t.net)} cur={view.t.net} prev={view.p.net} prevLabel={prettyRange(x.prevFrom, x.prevTo)} trend={view.trend.map((r: any) => r.net)} />
                <KpiTile
                  label="Profit"
                  value={rs(view.t.profit)}
                  cur={view.t.profit}
                  prev={view.p.profit}
                  prevLabel={prettyRange(x.prevFrom, x.prevTo)}
                  sub={`${view.t.net ? Math.round((view.t.profit / view.t.net) * 100) : 0}% of sales${view.t.expenses ? ` · after expenses ${rs(view.t.profit - view.t.expenses)}` : ''}`}
                  trend={view.trend.map((r: any) => r.profit)}
                />
                <KpiTile label="Bills" value={count(view.t.bills)} cur={view.t.bills} prev={view.p.bills} prevLabel={prettyRange(x.prevFrom, x.prevTo)} trend={view.trend.map((r: any) => r.bills)} />
                <KpiTile
                  label="Average bill"
                  value={rs(view.t.bills ? view.t.net / view.t.bills : 0)}
                  cur={view.t.bills ? view.t.net / view.t.bills : 0}
                  prev={view.p.bills ? view.p.net / view.p.bills : 0}
                  prevLabel={prettyRange(x.prevFrom, x.prevTo)}
                  trend={view.trend.filter((r: any) => r.bills).map((r: any) => r.avg)}
                />
                <KpiTile
                  label="Pieces sold"
                  value={count(view.t.units)}
                  cur={view.t.units}
                  prev={view.p.units}
                  prevLabel={prettyRange(x.prevFrom, x.prevTo)}
                  sub={view.t.refunds ? `Refunds ${rs(view.t.refunds)}` : undefined}
                />
              </div>

              <div className="grid gap-4 @5xl:grid-cols-3">
                <ChartCard
                  className="@5xl:col-span-2"
                  title={`Sales and profit by ${bucketWord}`}
                  subtitle="Columns are sales, the line is profit. Dashed line = average."
                  actions={
                    <div className="flex rounded-lg bg-slate-100 p-0.5 text-xs">
                      {(['day', 'week', 'month'] as Bucket[]).map((b) => (
                        <button key={b} type="button" onClick={() => setBucket(b)} className={cx('rounded-md px-2 py-0.5', bucket === b ? 'bg-white font-semibold text-indigo-700 shadow-sm' : 'text-slate-600')}>
                          {b === 'day' ? 'Daily' : b === 'week' ? 'Weekly' : 'Monthly'}
                        </button>
                      ))}
                    </div>
                  }
                  table={{
                    columns: [{ label: bucket === 'week' ? 'Week from' : bucket === 'month' ? 'Month' : 'Day' }, { label: 'Bills', num: true }, { label: 'Sales', num: true }, { label: 'Profit', num: true }],
                    rows: view.trend.map((r: any) => [bucketTitle(r.key), count(r.bills), rs(r.net), rs(r.profit)]),
                  }}
                >
                  <XYChart
                    label={`Sales and profit by ${bucketWord}`}
                    data={view.trend}
                    series={[
                      { key: 'net', name: 'Sales', color: SERIES[0], kind: 'bar' },
                      { key: 'profit', name: 'Profit', color: SERIES[1], kind: 'line' },
                    ]}
                    xTick={(d) => bucketTick(d.key)}
                    xTitle={(d) => `${bucketTitle(d.key)} · ${count(d.bills)} bills`}
                    format={rs}
                    refLine={view.trend.length > 1 ? { value: view.avgBucket, name: 'Average' } : undefined}
                    height={260}
                  />
                </ChartCard>

                <ChartCard
                  title="How customers paid"
                  subtitle="Share of money taken"
                  table={{ columns: [{ label: 'Method' }, { label: 'Amount', num: true }], rows: view.methods.filter((m) => m.value > 0).map((m) => [m.name, rs(m.value)]) }}
                >
                  {view.methods.some((m) => m.value > 0) ? (
                    <SegmentedBar label="Payments by method" parts={view.methods} format={rs} />
                  ) : (
                    <p className="text-sm text-slate-500">No payments in this period.</p>
                  )}
                </ChartCard>
              </div>

              <div className="grid gap-4 @5xl:grid-cols-3">
                <ChartCard
                  className="@5xl:col-span-2"
                  title="Busy times"
                  subtitle="Number of bills by day of the week and hour. Darker = busier: plan staff and breaks."
                  table={{
                    columns: [{ label: 'Day' }, { label: 'Hour' }, { label: 'Bills', num: true }, { label: 'Sales', num: true }],
                    rows: [...x.heat]
                      .sort((a: any, b: any) => ((a.wd + 6) % 7) - ((b.wd + 6) % 7) || a.h - b.h)
                      .map((c: any) => [['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][c.wd]!, `${String(c.h).padStart(2, '0')}:00`, count(c.bills), rs(c.net)]),
                  }}
                >
                  <Heatmap cells={x.heat} format={rs} />
                </ChartCard>

                <ChartCard
                  title="Bill sizes"
                  subtitle="How many bills fall in each amount range (Rs)"
                  table={{ columns: [{ label: 'Bill amount (Rs)' }, { label: 'Bills', num: true }, { label: 'Sales', num: true }], rows: view.bands.map((b) => [b.label, count(b.bills), rs(b.net)]) }}
                >
                  <XYChart
                    label="Number of bills by bill amount"
                    data={view.bands}
                    series={[{ key: 'bills', name: 'Bills', color: SERIES[0], kind: 'bar' }]}
                    xTick={(d) => d.label.replace('Under ', '<').replace('–', '-').replace(',000', 'k').replace(',000', 'k').replace(' +', '+')}
                    xTitle={(d) => `Rs ${d.label}`}
                    format={(v) => `${count(v)} bills`}
                    money={false}
                    height={220}
                  />
                </ChartCard>
              </div>

              <div className="grid gap-4 @5xl:grid-cols-2">
                <ChartCard
                  title="Best selling items"
                  subtitle="Top 10 by sales value"
                  table={{ columns: [{ label: 'Item' }, { label: 'Pieces', num: true }, { label: 'Sales', num: true }, { label: 'Profit', num: true }], rows: x.topItems.map((r: any) => [r.label, count(r.qty), rs(r.net), rs(r.profit)]) }}
                >
                  {x.topItems.length ? (
                    <HBars label="Best selling items" rows={x.topItems.map((r: any) => ({ label: r.label, value: r.net, extra: `${count(r.qty)} pcs · profit ${rs(r.profit)}` }))} format={rs} />
                  ) : (
                    <p className="text-sm text-slate-500">No items sold.</p>
                  )}
                </ChartCard>

                <ChartCard
                  title={view.hasLastYear ? `${x.year} vs ${x.year - 1}, month by month` : `${x.year}, month by month`}
                  subtitle="Sales per month. Does not change with the period above, only with its year."
                  table={{
                    columns: [{ label: 'Month' }, { label: String(x.year), num: true }, ...(view.hasLastYear ? [{ label: String(x.year - 1), num: true }] : [])],
                    rows: view.yearly.map((r) => [MONTH[r.i]!, r.cur === null ? '–' : rs(r.cur), ...(view.hasLastYear ? [r.prev === null ? '–' : rs(r.prev)] : [])]),
                  }}
                >
                  <XYChart
                    label="Monthly sales, this year against last year"
                    data={view.yearly}
                    series={[
                      { key: 'cur', name: String(x.year), color: SERIES[0], kind: 'line' },
                      ...(view.hasLastYear ? [{ key: 'prev', name: String(x.year - 1), color: SERIES[1], kind: 'line' as const }] : []),
                    ]}
                    xTick={(d) => d.name}
                    xTitle={(d) => MONTH[d.i]!}
                    format={rs}
                    height={240}
                  />
                </ChartCard>
              </div>

              {/* Only shown when there is something to compare (one bar is not a chart) */}
              <div className="grid gap-4 @5xl:grid-cols-2">
                {x.byCategory.length > 1 && (
                  <ChartCard title="Sales by category" table={{ columns: [{ label: 'Category' }, { label: 'Pieces', num: true }, { label: 'Sales', num: true }, { label: 'Profit', num: true }], rows: x.byCategory.map((r: any) => [r.label, count(r.qty), rs(r.net), rs(r.profit)]) }}>
                    <HBars label="Sales by category" rows={foldTop(x.byCategory).map((r: any) => ({ label: r.label, value: r.net, extra: `${count(r.qty)} pcs` }))} format={rs} />
                  </ChartCard>
                )}
                {x.bySize.length > 1 && (
                  <ChartCard title="Pieces sold by size" table={{ columns: [{ label: 'Size' }, { label: 'Pieces', num: true }, { label: 'Sales', num: true }], rows: x.bySize.map((r: any) => [r.label, count(r.qty), rs(r.net)]) }}>
                    <HBars label="Pieces sold by size" rows={x.bySize.map((r: any) => ({ label: r.label, value: r.qty, extra: rs(r.net) }))} format={(v) => `${count(v)} pcs`} />
                  </ChartCard>
                )}
                {x.byCashier.length > 1 && (
                  <ChartCard title="Sales by cashier" table={{ columns: [{ label: 'Cashier' }, { label: 'Sales', num: true }], rows: x.byCashier.map((r: any) => [r.label, rs(r.net)]) }}>
                    <HBars label="Sales by cashier" rows={x.byCashier.map((r: any) => ({ label: r.label, value: r.net, extra: `${count(r.qty)} pcs` }))} format={rs} />
                  </ChartCard>
                )}
                {x.expenses.length > 0 && (
                  <ChartCard title="Expenses by type" table={{ columns: [{ label: 'Type' }, { label: 'Amount', num: true }], rows: x.expenses.map((r: any) => [r.label, rs(r.amount)]) }}>
                    <HBars label="Expenses by type" rows={x.expenses.map((r: any) => ({ label: r.label, value: r.amount }))} format={rs} />
                  </ChartCard>
                )}
              </div>
            </>
          )}
        </div>
      )}
    </Page>
  );
}
