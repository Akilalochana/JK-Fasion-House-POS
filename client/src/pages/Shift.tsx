import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { DoorOpen, Lock, Printer } from 'lucide-react';
import { api, errMsg } from '../lib/api.ts';
import { useAuth, atLeast } from '../lib/auth.tsx';
import { formatMoney, METHOD_LABEL } from '../lib/format.ts';
import { printPage } from '../lib/print.ts';
import { Page } from '../components/Layout.tsx';
import { Badge, Button, Card, ErrorBox, Field, MoneyInput, NumberInput, PageHeader, Spinner, Stat, Textarea, useToast, cx } from '../components/ui.tsx';

export function ShiftPage() {
  const { user } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const cur = useQuery({ queryKey: ['shift-current'], queryFn: () => api.get('/shifts/current') });
  const history = useQuery({ queryKey: ['shifts'], queryFn: () => api.get<any[]>('/shifts'), enabled: atLeast(user, 'manager') });
  const [float, setFloat] = useState(0);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [note, setNote] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  if (cur.isLoading) return <Spinner />;
  const z = cur.data?.summary;
  const denoms: number[] = cur.data?.denominations ?? [];
  const counted = denoms.reduce((a, d) => a + d * (counts[d] ?? 0), 0);

  const open = async () => {
    setErr('');
    setBusy(true);
    try {
      await api.post('/shifts/open', { openingFloat: float });
      toast('success', 'Shift opened. You can start billing.');
      qc.invalidateQueries({ queryKey: ['shift-current'] });
    } catch (e) {
      setErr(errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  const close = async () => {
    if (!confirm(`Close the shift with counted cash ${formatMoney(counted)}?`)) return;
    setErr('');
    setBusy(true);
    try {
      const out = await api.post('/shifts/close', { denominations: Object.fromEntries(Object.entries(counts).filter(([, n]) => n > 0)), note: note || null });
      toast('success', 'Shift closed. Printing the day-end report…');
      printPage(`/print/shift/${out.shift.id}`);
      setCounts({});
      setNote('');
      qc.invalidateQueries({ queryKey: ['shift-current'] });
      qc.invalidateQueries({ queryKey: ['shifts'] });
    } catch (e) {
      setErr(errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Page>
      <PageHeader title="Shift / Day end" subtitle={`${user?.counter}`} />
      <ErrorBox error={err || null} />
      {!z ? (
        <Card className="max-w-md p-6">
          <h2 className="mb-1 flex items-center gap-2 text-lg font-semibold">
            <DoorOpen className="h-5 w-5 text-indigo-600" /> Open shift
          </h2>
          <p className="mb-4 text-sm text-slate-600">Count the cash in the drawer before you start billing (the float for change).</p>
          <Field label="Opening cash in drawer (Rs)">
            <MoneyInput autoFocus value={float} onChange={setFloat} className="py-3 text-xl" onKeyDown={(e) => e.key === 'Enter' && open()} />
          </Field>
          <Button className="mt-4 w-full" size="lg" onClick={open} loading={busy}>
            Open shift
          </Button>
        </Card>
      ) : (
        <div className="grid gap-4 @5xl:grid-cols-[minmax(0,1fr)_340px]">
          <div className="min-w-0 space-y-4">
            <div className="grid grid-cols-2 gap-3 @3xl:grid-cols-4">
              <Stat label="Bills" value={z.sales.bills} />
              <Stat label="Net sales" value={formatMoney(z.sales.net_sales)} tone="indigo" />
              <Stat label="Refunds" value={formatMoney(z.sales.refunds)} />
              <Stat label="Expected cash" value={formatMoney(z.expectedCash)} tone="green" />
            </div>
            <Card title="Shift details" actions={<Button variant="secondary" size="sm" onClick={() => printPage(`/print/shift/${z.shift.id}`)}><Printer className="h-4 w-4" /> Print X-report</Button>}>
              <div className="grid gap-6 p-4 @3xl:grid-cols-2 @5xl:grid-cols-1 @6xl:grid-cols-2">
                <div className="space-y-1 text-sm">
                  <Row l="Opened" v={z.shift.opened_at.slice(0, 16)} />
                  <Row l="Opened by" v={z.shift.opened_by_name} />
                  <Row l="Opening cash" v={formatMoney(z.shift.opening_float)} />
                  <Row l="+ Cash sales (after refunds)" v={formatMoney(z.cashSales)} />
                  <Row l="+ Credit payments received (cash)" v={formatMoney(z.cashReceipts)} />
                  <Row l="− Expenses paid from drawer" v={formatMoney(z.expensesCash)} />
                  <Row l="− Supplier payments from drawer" v={formatMoney(z.supplierCash)} />
                  <Row l="= Expected cash in drawer" v={formatMoney(z.expectedCash)} bold />
                </div>
                <div className="space-y-1 text-sm">
                  <div className="font-semibold text-slate-600">Payments by method</div>
                  {z.byMethod.length === 0 && <div className="text-slate-500">No sales yet</div>}
                  {z.byMethod.map((m: any) => (
                    <Row key={m.method} l={METHOD_LABEL[m.method] ?? m.method} v={formatMoney(m.amount)} />
                  ))}
                  {z.sales.on_account !== 0 && <Row l="Sold on credit" v={formatMoney(z.sales.on_account)} />}
                  <Row l="Discounts given" v={formatMoney(z.sales.discounts)} />
                  {z.voids.n > 0 && <Row l={`Voided bills (${z.voids.n})`} v={formatMoney(z.voids.amount)} />}
                </div>
              </div>
            </Card>
          </div>
          <Card title={<span className="flex items-center gap-2"><Lock className="h-4 w-4" /> Close shift (count the cash)</span>}>
            <div className="space-y-2 p-4">
              {denoms.map((d) => (
                <div key={d} className="grid grid-cols-[70px_minmax(0,1fr)_100px] items-center gap-2 text-sm">
                  <span className="font-medium tabular-nums">{formatMoney(d).replace('.00', '')}</span>
                  <NumberInput allowDecimal={false} className="py-1" value={counts[d] ?? 0} onChange={(n) => setCounts((c) => ({ ...c, [d]: Math.max(0, Math.floor(n)) }))} />
                  <span className="text-right tabular-nums text-slate-500">{formatMoney(d * (counts[d] ?? 0))}</span>
                </div>
              ))}
              <div className="mt-3 space-y-1 border-t border-slate-200 pt-3 text-sm">
                <Row l="Counted" v={formatMoney(counted)} bold />
                <Row l="Expected" v={formatMoney(z.expectedCash)} />
                <div className={cx('flex justify-between gap-4 font-bold', counted - z.expectedCash < 0 ? 'text-rose-600' : 'text-emerald-600')}>
                  <span>{counted - z.expectedCash < 0 ? 'Short' : 'Over'}</span>
                  <span className="tabular-nums">{formatMoney(counted - z.expectedCash)}</span>
                </div>
              </div>
              <Field label="Note (optional)">
                <Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
              </Field>
              <Button className="w-full" variant="danger" size="lg" onClick={close} loading={busy}>
                Close shift & print Z-report
              </Button>
            </div>
          </Card>
        </div>
      )}

      {atLeast(user, 'manager') && history.data && (
        <Card title="Shift history" className="mt-6">
          <div className="max-h-96 overflow-auto"><table className="tbl">
              <thead>
                <tr>
                  <th>Counter</th>
                  <th>Opened</th>
                  <th>Closed</th>
                  <th className="text-right">Net sales</th>
                  <th className="text-right">Expected cash</th>
                  <th className="text-right">Counted</th>
                  <th className="text-right">Difference</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {history.data.map((s) => (
                  <tr key={s.id}>
                    <td>{s.counter}</td>
                    <td>
                      {s.opened_at.slice(0, 16)} <span className="text-xs text-slate-500">{s.opened_by_name}</span>
                    </td>
                    <td>{s.status === 'open' ? <Badge color="green">open</Badge> : <>{s.closed_at?.slice(0, 16)} <span className="text-xs text-slate-500">{s.closed_by_name}</span></>}</td>
                    <td className="num">{formatMoney(s.net_sales)}</td>
                    <td className="num">{s.expected_cash != null ? formatMoney(s.expected_cash) : ''}</td>
                    <td className="num">{s.counted_cash != null ? formatMoney(s.counted_cash) : ''}</td>
                    <td className={cx('num font-semibold', s.counted_cash - s.expected_cash < 0 && 'text-rose-600')}>{s.counted_cash != null ? formatMoney(s.counted_cash - s.expected_cash) : ''}</td>
                    <td>
                      <Button variant="ghost" size="sm" onClick={() => printPage(`/print/shift/${s.id}`)}>
                        <Printer className="h-4 w-4" />
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </Page>
  );
}

function Row({ l, v, bold }: { l: string; v: string; bold?: boolean }) {
  return (
    <div className={cx('flex items-baseline justify-between gap-4', bold && 'border-t border-slate-200 pt-1 font-bold')}>
      <span className="min-w-0">{l}</span>
      <span className="shrink-0 text-right tabular-nums">{v}</span>
    </div>
  );
}
