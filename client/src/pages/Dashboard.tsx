import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { api } from '../lib/api.ts';
import { formatMoney, formatQty, METHOD_LABEL } from '../lib/format.ts';
import { Page } from '../components/Layout.tsx';
import { Card, Empty, PageHeader, Spinner, Stat } from '../components/ui.tsx';

export function DashboardPage() {
  const d = useQuery({ queryKey: ['dashboard'], queryFn: () => api.get('/reports/dashboard'), refetchInterval: 60_000 });
  if (d.isLoading || !d.data) return <Spinner />;
  const x = d.data;
  const max = Math.max(1, ...x.daily.map((r: any) => r.net));
  const avg = x.today.bills ? Math.round(x.today.net / x.today.bills) : 0;
  return (
    <Page>
      <PageHeader title="Dashboard" subtitle="Today at a glance. Updates every minute." />
      <div className="grid grid-cols-2 gap-3 @4xl:grid-cols-4">
        <Stat label="Sales today" value={formatMoney(x.today.net)} tone="indigo" sub={`${x.today.bills} bills · avg ${formatMoney(avg)}`} />
        <Stat label="Profit today" value={formatMoney(Math.round(x.today.profit))} tone="green" sub={`${formatQty(x.today.units)} pieces sold`} />
        <Stat label="Customers owe us" value={formatMoney(x.receivable)} tone="amber" />
        <Stat label="We owe suppliers" value={formatMoney(x.payable)} tone="red" />
      </div>

      <div className="mt-4 grid gap-4 @5xl:grid-cols-3">
        <Card title="Sales – last 30 days" className="@5xl:col-span-2">
          {x.daily.length === 0 ? (
            <Empty>No sales in the last 30 days.</Empty>
          ) : (
            <div className="flex h-56 items-end gap-1 p-4">
              {x.daily.map((r: any) => (
                <div key={r.day} className="group relative flex flex-1 flex-col items-center justify-end" style={{ height: '100%' }}>
                  <div className="w-full rounded-t bg-indigo-500 group-hover:bg-indigo-700" style={{ height: `${Math.max(2, (r.net / max) * 100)}%` }} />
                  <div className="pointer-events-none absolute -top-8 left-1/2 z-10 hidden -translate-x-1/2 whitespace-nowrap rounded bg-slate-900 px-2 py-1 text-xs text-white group-hover:block">
                    {r.day}: {formatMoney(r.net)} (profit {formatMoney(r.profit)})
                  </div>
                  <div className="mt-1 text-[9px] text-slate-400">{r.day.slice(8)}</div>
                </div>
              ))}
            </div>
          )}
        </Card>
        <Card title="Today by payment method">
          <div className="space-y-2 p-4 text-sm">
            {x.byMethod.length === 0 && <div className="text-slate-500">No payments today.</div>}
            {x.byMethod.map((m: any) => (
              <div key={m.method} className="flex justify-between">
                <span>{METHOD_LABEL[m.method] ?? m.method}</span>
                <span className="font-semibold tabular-nums">{formatMoney(m.amount)}</span>
              </div>
            ))}
          </div>
        </Card>
        <Card title="Best sellers – last 30 days" className="@5xl:col-span-2">
          <div className="overflow-x-auto"><table className="tbl">
            <tbody>
              {x.top.map((t: any, i: number) => (
                <tr key={i}>
                  <td className="w-8 text-slate-400">{i + 1}</td>
                  <td>{t.name}</td>
                  <td className="num">{formatQty(t.qty)} pcs</td>
                  <td className="num font-medium">{formatMoney(t.net)}</td>
                </tr>
              ))}
            </tbody>
          </table></div>
        </Card>
        <Card title="Stock">
          <div className="space-y-2 p-4 text-sm">
            <Link to="/products" className="flex justify-between hover:underline">
              <span>Out of stock variants</span>
              <span className="font-semibold text-rose-600">{x.stock.out_count ?? 0}</span>
            </Link>
            <Link to="/products" className="flex justify-between hover:underline">
              <span>Low stock (at reorder level)</span>
              <span className="font-semibold text-amber-600">{x.stock.low_count ?? 0}</span>
            </Link>
            <div className="flex justify-between">
              <span>Stock value (at cost)</span>
              <span className="font-semibold">{formatMoney(Math.round(x.stock.value_cost))}</span>
            </div>
          </div>
          {x.chequesDue.length > 0 && (
            <div className="border-t border-slate-100 p-4 text-sm">
              <div className="mb-1 font-semibold text-amber-700">Our cheques due within 7 days</div>
              {x.chequesDue.map((c: any) => (
                <div key={c.id} className="flex justify-between gap-3">
                  <span className="min-w-0">
                    {c.cheque_date} · {c.supplier_name} #{c.reference}
                  </span>
                  <span className="tabular-nums">{formatMoney(c.amount)}</span>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>
    </Page>
  );
}
