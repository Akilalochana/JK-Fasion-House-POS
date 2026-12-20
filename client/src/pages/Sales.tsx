import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Printer, Ban, Search } from 'lucide-react';
import { api, errMsg } from '../lib/api.ts';
import { useAuth, atLeast } from '../lib/auth.tsx';
import { formatMoney, formatQty, todayStr, daysAgo, METHOD_LABEL } from '../lib/format.ts';
import { printReceipt } from '../lib/print.ts';
import { Page } from '../components/Layout.tsx';
import { Badge, Button, Card, Empty, ErrorBox, Field, Input, Modal, Money, PageHeader, Select, Spinner, useToast } from '../components/ui.tsx';

export function SalesPage() {
  const { user } = useAuth();
  const isMgr = atLeast(user, 'manager');
  const [from, setFrom] = useState(isMgr ? daysAgo(6) : daysAgo(1));
  const [to, setTo] = useState(todayStr());
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('all');
  const [open, setOpen] = useState<number | null>(null);
  const list = useQuery({ queryKey: ['sales', from, to, q, status], queryFn: () => api.get<any[]>('/sales', { from, to, q, status }) });
  const total = (list.data ?? []).filter((s) => s.status === 'completed').reduce((a, s) => a + s.total, 0);
  return (
    <Page>
      <PageHeader title="Bills" subtitle={isMgr ? 'All bills. Click a bill to reprint, return or void it.' : 'Your bills from yesterday and today.'} />
      <Card>
        <div className="flex flex-wrap items-end gap-3 border-b border-slate-100 p-4">
          {isMgr && (
            <>
              <Field label="From">
                <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
              </Field>
              <Field label="To">
                <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
              </Field>
            </>
          )}
          <Field label="Search" className="min-w-60 flex-1">
            <div className="relative">
              <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <Input className="pl-9" placeholder="Bill no, customer name or phone" value={q} onChange={(e) => setQ(e.target.value)} />
            </div>
          </Field>
          <Field label="Status">
            <Select value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="all">All</option>
              <option value="completed">Completed</option>
              <option value="void">Void</option>
            </Select>
          </Field>
          <div className="ml-auto text-right">
            <div className="text-xs text-slate-500">{list.data?.length ?? 0} bills</div>
            <div className="text-lg font-bold">
              <Money cents={total} />
            </div>
          </div>
        </div>
        {list.isLoading ? (
          <Spinner />
        ) : !list.data?.length ? (
          <Empty>No bills found.</Empty>
        ) : (
          <div className="max-h-[70vh] overflow-auto"><table className="tbl">
              <thead>
                <tr>
                  <th>Bill</th>
                  <th>Date / time</th>
                  <th>Customer</th>
                  <th>Cashier</th>
                  <th>Paid by</th>
                  <th className="text-right">Lines</th>
                  <th className="text-right">Total</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {list.data.map((s) => (
                  <tr key={s.id} className="cursor-pointer" onClick={() => setOpen(s.id)}>
                    <td className="font-medium">{s.invoice_no}</td>
                    <td>{s.at.slice(0, 16)}</td>
                    <td>{s.customer_name ?? <span className="text-slate-400">Walk-in</span>}</td>
                    <td>{s.cashier}</td>
                    <td className="text-xs">
                      {(s.methods ?? '')
                        .split(',')
                        .filter(Boolean)
                        .map((m: string) => METHOD_LABEL[m])
                        .join(', ')}
                      {s.on_account > 0 && ' + credit'}
                    </td>
                    <td className="num">{s.lines}</td>
                    <td className="num font-semibold">
                      <Money cents={s.total} />
                    </td>
                    <td>{s.status === 'void' ? <Badge color="red">VOID</Badge> : s.total < 0 ? <Badge color="amber">Refund</Badge> : null}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      {open && <SaleDetail id={open} onClose={() => setOpen(null)} />}
    </Page>
  );
}

export function SaleDetail({ id, onClose }: { id: number; onClose: () => void }) {
  const { user } = useAuth();
  const toast = useToast();
  const qc = useQueryClient();
  const sale = useQuery({ queryKey: ['sale', id], queryFn: () => api.get(`/sales/${id}`) });
  const [voiding, setVoiding] = useState(false);
  const [reason, setReason] = useState('');
  const [err, setErr] = useState('');
  const s = sale.data;

  const doVoid = async () => {
    setErr('');
    try {
      await api.post(`/sales/${id}/void`, { reason });
      toast('success', 'Bill voided. Stock was put back.');
      qc.invalidateQueries({ queryKey: ['sales'] });
      qc.invalidateQueries({ queryKey: ['sale', id] });
      setVoiding(false);
    } catch (e) {
      setErr(errMsg(e));
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title={s ? `Bill ${s.invoice_no}` : 'Bill'}
      footer={
        s && (
          <>
            {atLeast(user, 'manager') && s.status === 'completed' && !s.imported && (
              <Button variant="danger" onClick={() => setVoiding(true)}>
                <Ban className="h-4 w-4" /> Void bill
              </Button>
            )}
            <Button variant="secondary" onClick={() => printReceipt(id)}>
              <Printer className="h-4 w-4" /> Reprint
            </Button>
          </>
        )
      }
    >
      {!s ? (
        <Spinner />
      ) : (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-x-6 gap-y-1 text-sm md:grid-cols-3">
            <Info l="Date" v={s.at} />
            <Info l="Cashier" v={`${s.cashier} · ${s.counter ?? ''}`} />
            <Info l="Customer" v={s.customer_name ?? 'Walk-in'} />
            {s.approved_by_name && <Info l="Approved by" v={s.approved_by_name} />}
            {s.note && <Info l="Note" v={s.note} />}
            {s.imported ? <Info l="Source" v="Imported from old system" /> : null}
          </div>
          {s.status === 'void' && (
            <div className="rounded-lg bg-rose-50 p-3 text-sm text-rose-800">
              VOID by {s.voided_by_name} on {s.voided_at}: {s.void_reason}
            </div>
          )}
          <div className="overflow-x-auto"><table className="tbl">
            <thead>
              <tr>
                <th>Item</th>
                <th className="text-right">Qty</th>
                <th className="text-right">Price</th>
                <th className="text-right">Discount</th>
                <th className="text-right">Amount</th>
              </tr>
            </thead>
            <tbody>
              {s.items.map((it: any) => (
                <tr key={it.id}>
                  <td>
                    {it.description} <span className="text-xs text-slate-500">{it.sku}</span>
                    {it.qty < 0 && (
                      <Badge color="red">
                        Return{it.return_of_invoice_no ? ` of ${it.return_of_invoice_no}` : ''}
                        {!it.restock ? ' · damaged' : ''}
                      </Badge>
                    )}
                    {it.returned_qty > 0 && <Badge color="amber">{formatQty(it.returned_qty)} returned later</Badge>}
                  </td>
                  <td className="num">{formatQty(it.qty)}</td>
                  <td className="num">{formatMoney(it.unit_price)}</td>
                  <td className="num">{it.discount ? formatMoney(it.discount) : ''}</td>
                  <td className="num font-medium">{formatMoney(it.line_total)}</td>
                </tr>
              ))}
            </tbody>
          </table></div>
          <div className="ml-auto w-72 space-y-1 text-sm">
            {s.bill_discount > 0 && <Line l="Bill discount" v={-s.bill_discount} />}
            <Line l="Total" v={s.total} bold />
            {s.payments.map((p: any) => (
              <Line key={p.id} l={`${METHOD_LABEL[p.method]}${p.reference && p.reference !== 'refund' ? ' · ' + p.reference : ''}`} v={p.amount} />
            ))}
            {s.change_due > 0 && <Line l="Change given" v={s.change_due} />}
            {s.on_account !== 0 && <Line l="On customer account" v={s.on_account} />}
            {s.creditNotes.map((cn: any) => (
              <Line key={cn.id} l={`Credit note ${cn.code} (${cn.status}, left ${formatMoney(cn.balance)})`} v={cn.amount} />
            ))}
          </div>
        </div>
      )}
      <Modal
        open={voiding}
        onClose={() => setVoiding(false)}
        title="Void this bill?"
        size="sm"
        footer={
          <Button variant="danger" onClick={doVoid} disabled={reason.trim().length < 3}>
            Void bill
          </Button>
        }
      >
        <div className="space-y-3">
          <p className="text-sm text-slate-600">Items go back to stock and the bill is removed from sales totals. This is recorded with your name.</p>
          <ErrorBox error={err || null} />
          <Field label="Reason">
            <Input autoFocus value={reason} onChange={(e) => setReason(e.target.value)} />
          </Field>
        </div>
      </Modal>
    </Modal>
  );
}

function Info({ l, v }: { l: string; v: React.ReactNode }) {
  return (
    <div>
      <span className="text-slate-500">{l}: </span>
      <span className="font-medium">{v}</span>
    </div>
  );
}
function Line({ l, v, bold }: { l: string; v: number; bold?: boolean }) {
  return (
    <div className={`flex justify-between ${bold ? 'border-t border-slate-200 pt-1 text-base font-bold' : ''}`}>
      <span>{l}</span>
      <Money cents={v} />
    </div>
  );
}
