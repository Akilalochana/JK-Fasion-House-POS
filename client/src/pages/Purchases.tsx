import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Printer, Tags, Ban, Trash2, Undo2, Search } from 'lucide-react';
import { api, errMsg } from '../lib/api.ts';
import { formatMoney, formatQty, todayStr, variantLabel } from '../lib/format.ts';
import { printPage } from '../lib/print.ts';
import { Page } from '../components/Layout.tsx';
import { ItemPicker, type VariantRow } from '../components/ItemPicker.tsx';
import { Badge, Button, Card, Checkbox, Empty, ErrorBox, Field, Input, Modal, Money, MoneyInput, NumberInput, PageHeader, Select, Spinner, Tabs, useToast } from '../components/ui.tsx';

export function PurchasesPage() {
  const [tab, setTab] = useState<'grn' | 'returns'>('grn');
  const [q, setQ] = useState('');
  const [creating, setCreating] = useState(false);
  const [returning, setReturning] = useState(false);
  const [open, setOpen] = useState<number | null>(null);
  const list = useQuery({ queryKey: ['purchases', q], queryFn: () => api.get<any[]>('/purchases', { q }) });
  const returns = useQuery({ queryKey: ['supplier-returns'], queryFn: () => api.get<any[]>('/supplier-returns'), enabled: tab === 'returns' });
  return (
    <Page>
      <PageHeader
        title="Purchases (GRN)"
        subtitle="Receive goods from suppliers. Stock and average cost update automatically."
        actions={
          <>
            <Button variant="secondary" onClick={() => setReturning(true)}>
              <Undo2 className="h-4 w-4" /> Return to supplier
            </Button>
            <Button onClick={() => setCreating(true)}>
              <Plus className="h-4 w-4" /> New GRN
            </Button>
          </>
        }
      />
      <Tabs
        value={tab}
        onChange={setTab}
        tabs={[
          { id: 'grn', label: 'GRNs' },
          { id: 'returns', label: 'Supplier returns' },
        ]}
      />
      {tab === 'grn' ? (
        <Card>
          <div className="border-b border-slate-100 p-4">
            <div className="relative max-w-md">
              <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <Input className="pl-9" placeholder="GRN no, supplier invoice no, supplier name" value={q} onChange={(e) => setQ(e.target.value)} />
            </div>
          </div>
          {list.isLoading ? (
            <Spinner />
          ) : !list.data?.length ? (
            <Empty>No GRNs yet.</Empty>
          ) : (
            <div className="max-h-[70vh] overflow-auto"><table className="tbl">
                <thead>
                  <tr>
                    <th>GRN</th>
                    <th>Date</th>
                    <th>Supplier</th>
                    <th>Supplier invoice</th>
                    <th className="text-right">Lines</th>
                    <th className="text-right">Total</th>
                    <th className="text-right">Paid with GRN</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {list.data.map((p) => (
                    <tr key={p.id} className="cursor-pointer" onClick={() => setOpen(p.id)}>
                      <td className="font-medium">{p.grn_no}</td>
                      <td>{p.date}</td>
                      <td>{p.supplier_name}</td>
                      <td>{p.supplier_invoice_no}</td>
                      <td className="num">{p.lines}</td>
                      <td className="num font-semibold">{formatMoney(p.total)}</td>
                      <td className="num">{p.paid ? formatMoney(p.paid) : ''}</td>
                      <td>{p.status === 'void' && <Badge color="red">VOID</Badge>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      ) : (
        <Card>
          {!returns.data?.length ? (
            <Empty>No supplier returns.</Empty>
          ) : (
            <div className="overflow-x-auto"><table className="tbl">
              <thead>
                <tr>
                  <th>#</th>
                  <th>Date</th>
                  <th>Supplier</th>
                  <th>By</th>
                  <th>Note</th>
                  <th className="text-right">Value</th>
                </tr>
              </thead>
              <tbody>
                {returns.data.map((r) => (
                  <tr key={r.id}>
                    <td>{r.id}</td>
                    <td>{r.at.slice(0, 16)}</td>
                    <td>{r.supplier_name}</td>
                    <td>{r.user_name}</td>
                    <td>{r.note}</td>
                    <td className="num">{formatMoney(r.total)}</td>
                  </tr>
                ))}
              </tbody>
            </table></div>
          )}
        </Card>
      )}
      {creating && <PurchaseForm onClose={() => setCreating(false)} onSaved={(id) => (setCreating(false), setOpen(id))} />}
      {returning && <SupplierReturnForm onClose={() => setReturning(false)} />}
      {open && <PurchaseDetail id={open} onClose={() => setOpen(null)} />}
    </Page>
  );
}

type GrnLine = { v: VariantRow; qty: number; unitCost: number; sellPrice: number };

function PurchaseForm({ onClose, onSaved }: { onClose: () => void; onSaved: (id: number) => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const sups = useQuery({ queryKey: ['suppliers', ''], queryFn: () => api.get<any[]>('/suppliers') });
  const [supplierId, setSupplierId] = useState('');
  const [invoiceNo, setInvoiceNo] = useState('');
  const [date, setDate] = useState(todayStr());
  const [lines, setLines] = useState<GrnLine[]>([]);
  const [discount, setDiscount] = useState(0);
  const [pay, setPay] = useState({ amount: 0, method: 'cash', reference: '', chequeDate: todayStr(), fromDrawer: false });
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  const subtotal = lines.reduce((a, l) => a + Math.round(l.qty * l.unitCost), 0);
  const total = subtotal - discount;
  const add = (v: VariantRow) =>
    setLines((ls) => {
      const i = ls.findIndex((l) => l.v.id === v.id);
      if (i >= 0) return ls.map((l, k) => (k === i ? { ...l, qty: l.qty + 1 } : l));
      return [...ls, { v, qty: 1, unitCost: v.cost_price, sellPrice: v.sell_price }];
    });
  const setL = (i: number, p: Partial<GrnLine>) => setLines((ls) => ls.map((l, k) => (k === i ? { ...l, ...p } : l)));

  const save = async () => {
    setErr('');
    if (!supplierId) return setErr('Select the supplier');
    if (!lines.length) return setErr('Add items');
    setBusy(true);
    try {
      const p = await api.post('/purchases', {
        supplierId: Number(supplierId),
        supplierInvoiceNo: invoiceNo || null,
        date,
        discount,
        items: lines.map((l) => ({ variantId: l.v.id, qty: l.qty, unitCost: l.unitCost, sellPrice: l.sellPrice !== l.v.sell_price ? l.sellPrice : null })),
        payment: pay.amount > 0 ? { ...pay, reference: pay.reference || null } : null,
      });
      toast('success', `${p.grn_no} saved. Stock updated.`);
      qc.invalidateQueries({ queryKey: ['purchases'] });
      qc.invalidateQueries({ queryKey: ['products'] });
      qc.invalidateQueries({ queryKey: ['suppliers'] });
      onSaved(p.id);
    } catch (e) {
      setErr(errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open
      onClose={() => (!lines.length || confirm('Discard this GRN?')) && onClose()}
      size="xl"
      title="New GRN (goods received)"
      footer={
        <Button onClick={save} loading={busy}>
          Save GRN · {formatMoney(total)}
        </Button>
      }
    >
      <div className="space-y-4">
        <ErrorBox error={err || null} />
        <div className="grid grid-cols-3 gap-3">
          <Field label="Supplier">
            <Select value={supplierId} onChange={(e) => setSupplierId(e.target.value)}>
              <option value="">Select…</option>
              {sups.data?.filter((s) => s.active).map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Supplier invoice / bill no.">
            <Input value={invoiceNo} onChange={(e) => setInvoiceNo(e.target.value)} />
          </Field>
          <Field label="Date received">
            <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </Field>
        </div>
        <ItemPicker onPick={add} showCost placeholder="Scan or search items received (new items: create them in Items & Stock first)" />
        {lines.length > 0 && (
          <div className="overflow-x-auto"><table className="tbl">
            <thead>
              <tr>
                <th>Item</th>
                <th className="text-right">Stock now</th>
                <th className="w-24 text-right">Qty</th>
                <th className="w-32 text-right">Cost / unit</th>
                <th className="w-32 text-right">Selling price</th>
                <th className="text-right">Amount</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {lines.map((l, i) => (
                <tr key={l.v.id}>
                  <td>
                    {variantLabel(l.v)} <span className="text-xs text-slate-500">{l.v.sku}</span>
                  </td>
                  <td className="num">{formatQty(l.v.stock_qty)}</td>
                  <td>
                    <NumberInput className="px-2 py-1" value={l.qty} onChange={(n) => setL(i, { qty: Math.max(0, n) })} />
                  </td>
                  <td>
                    <MoneyInput className="px-2 py-1" value={l.unitCost} onChange={(c) => setL(i, { unitCost: c })} />
                  </td>
                  <td>
                    <MoneyInput className="px-2 py-1" value={l.sellPrice} onChange={(c) => setL(i, { sellPrice: c })} />
                  </td>
                  <td className="num font-medium">{formatMoney(Math.round(l.qty * l.unitCost))}</td>
                  <td>
                    <button className="p-1 text-slate-400 hover:text-rose-600" onClick={() => setLines((ls) => ls.filter((_, k) => k !== i))}>
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table></div>
        )}
        <div className="grid gap-4 md:grid-cols-2">
          <div className="space-y-2 rounded-xl border border-slate-200 p-4">
            <div className="text-sm font-semibold">Pay now (optional)</div>
            <div className="grid grid-cols-2 gap-2">
              <Field label="Amount">
                <MoneyInput value={pay.amount} onChange={(c) => setPay({ ...pay, amount: c })} />
              </Field>
              <Field label="Method">
                <Select value={pay.method} onChange={(e) => setPay({ ...pay, method: e.target.value })}>
                  <option value="cash">Cash</option>
                  <option value="cheque">Cheque</option>
                  <option value="bank">Bank transfer</option>
                </Select>
              </Field>
              {pay.method !== 'cash' && (
                <Field label={pay.method === 'cheque' ? 'Cheque no.' : 'Reference'}>
                  <Input value={pay.reference} onChange={(e) => setPay({ ...pay, reference: e.target.value })} />
                </Field>
              )}
              {pay.method === 'cheque' && (
                <Field label="Cheque date">
                  <Input type="date" value={pay.chequeDate} onChange={(e) => setPay({ ...pay, chequeDate: e.target.value })} />
                </Field>
              )}
            </div>
            {pay.method === 'cash' && <Checkbox label="Paid from the cash drawer" checked={pay.fromDrawer} onChange={(b) => setPay({ ...pay, fromDrawer: b })} />}
            <Button variant="ghost" size="sm" onClick={() => setPay({ ...pay, amount: total })}>
              Pay full amount
            </Button>
          </div>
          <div className="space-y-2 rounded-xl bg-slate-50 p-4 text-sm">
            <div className="flex justify-between">
              <span>Subtotal</span>
              <span className="tabular-nums">{formatMoney(subtotal)}</span>
            </div>
            <div className="flex items-center justify-between gap-3">
              <span>GRN discount (Rs)</span>
              <MoneyInput className="w-36 py-1" value={discount} onChange={setDiscount} />
            </div>
            <div className="flex justify-between border-t border-slate-200 pt-2 text-lg font-bold">
              <span>Total</span>
              <span className="tabular-nums">{formatMoney(total)}</span>
            </div>
            <div className="flex justify-between text-slate-600">
              <span>Goes to supplier balance</span>
              <span className="tabular-nums">{formatMoney(total - pay.amount)}</span>
            </div>
          </div>
        </div>
      </div>
    </Modal>
  );
}

function PurchaseDetail({ id, onClose }: { id: number; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const nav = useNavigate();
  const p = useQuery({ queryKey: ['purchase', id], queryFn: () => api.get(`/purchases/${id}`) });
  const d = p.data;
  const voidIt = async () => {
    const reason = prompt('Reason for voiding this GRN? Stock will be reduced again.');
    if (!reason) return;
    try {
      await api.post(`/purchases/${id}/void`, { reason });
      toast('success', 'GRN voided');
      qc.invalidateQueries({ queryKey: ['purchases'] });
      qc.invalidateQueries({ queryKey: ['purchase', id] });
    } catch (e) {
      toast('error', errMsg(e));
    }
  };
  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title={d ? `${d.grn_no} · ${d.supplier_name}` : 'GRN'}
      footer={
        d && (
          <>
            {d.status === 'completed' && !d.imported && (
              <Button variant="danger" onClick={voidIt}>
                <Ban className="h-4 w-4" /> Void
              </Button>
            )}
            <Button variant="secondary" onClick={() => nav(`/labels?purchase=${id}`)}>
              <Tags className="h-4 w-4" /> Print labels
            </Button>
            <Button variant="secondary" onClick={() => printPage(`/print/purchase/${id}`)}>
              <Printer className="h-4 w-4" /> Print GRN
            </Button>
          </>
        )
      }
    >
      {!d ? (
        <Spinner />
      ) : (
        <div className="space-y-3">
          <div className="text-sm text-slate-600">
            {d.date} · supplier invoice {d.supplier_invoice_no ?? '-'} · by {d.user_name}
            {d.status === 'void' && <Badge color="red">VOID: {d.void_reason}</Badge>}
          </div>
          <div className="overflow-x-auto"><table className="tbl">
            <thead>
              <tr>
                <th>Item</th>
                <th className="text-right">Qty</th>
                <th className="text-right">Cost</th>
                <th className="text-right">Amount</th>
              </tr>
            </thead>
            <tbody>
              {d.items.map((it: any) => (
                <tr key={it.id}>
                  <td>
                    {it.name} {[it.size, it.color].filter(Boolean).join(' / ')} <span className="text-xs text-slate-500">{it.sku}</span>
                  </td>
                  <td className="num">{formatQty(it.qty)}</td>
                  <td className="num">{formatMoney(it.unit_cost)}</td>
                  <td className="num">{formatMoney(it.line_total)}</td>
                </tr>
              ))}
            </tbody>
          </table></div>
          <div className="ml-auto w-64 space-y-1 text-sm">
            <div className="flex justify-between">
              <span>Subtotal</span>
              <Money cents={d.subtotal} />
            </div>
            {d.discount > 0 && (
              <div className="flex justify-between">
                <span>Discount</span>
                <Money cents={-d.discount} />
              </div>
            )}
            <div className="flex justify-between font-bold">
              <span>Total</span>
              <Money cents={d.total} />
            </div>
            {d.payments.map((x: any) => (
              <div key={x.id} className="flex justify-between text-slate-600">
                <span>
                  Paid {x.method} {x.reference}
                </span>
                <Money cents={x.amount} />
              </div>
            ))}
          </div>
        </div>
      )}
    </Modal>
  );
}

function SupplierReturnForm({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const sups = useQuery({ queryKey: ['suppliers', ''], queryFn: () => api.get<any[]>('/suppliers') });
  const [supplierId, setSupplierId] = useState('');
  const [lines, setLines] = useState<{ v: VariantRow; qty: number; unitCost: number }[]>([]);
  const [note, setNote] = useState('');
  const [err, setErr] = useState('');
  const total = lines.reduce((a, l) => a + Math.round(l.qty * l.unitCost), 0);
  const save = async () => {
    setErr('');
    try {
      await api.post('/supplier-returns', { supplierId: Number(supplierId), note: note || null, items: lines.map((l) => ({ variantId: l.v.id, qty: l.qty, unitCost: l.unitCost })) });
      toast('success', 'Return saved. Stock reduced and supplier balance lowered.');
      qc.invalidateQueries({ queryKey: ['supplier-returns'] });
      qc.invalidateQueries({ queryKey: ['suppliers'] });
      onClose();
    } catch (e) {
      setErr(errMsg(e));
    }
  };
  return (
    <Modal open onClose={onClose} size="lg" title="Return goods to supplier" footer={<Button onClick={save} disabled={!supplierId || !lines.length}>Save return · {formatMoney(total)}</Button>}>
      <div className="space-y-3">
        <ErrorBox error={err || null} />
        <Field label="Supplier">
          <Select value={supplierId} onChange={(e) => setSupplierId(e.target.value)}>
            <option value="">Select…</option>
            {sups.data?.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </Select>
        </Field>
        <ItemPicker onPick={(v) => setLines((ls) => (ls.some((l) => l.v.id === v.id) ? ls : [...ls, { v, qty: 1, unitCost: v.cost_price }]))} showCost />
        {lines.length > 0 && (
          <div className="overflow-x-auto"><table className="tbl">
            <tbody>
              {lines.map((l, i) => (
                <tr key={l.v.id}>
                  <td>{variantLabel(l.v)}</td>
                  <td className="w-24">
                    <NumberInput className="px-2 py-1" value={l.qty} onChange={(n) => setLines((ls) => ls.map((x, k) => (k === i ? { ...x, qty: Math.max(0, n) } : x)))} />
                  </td>
                  <td className="w-32">
                    <MoneyInput className="px-2 py-1" value={l.unitCost} onChange={(c) => setLines((ls) => ls.map((x, k) => (k === i ? { ...x, unitCost: c } : x)))} />
                  </td>
                  <td className="num">{formatMoney(Math.round(l.qty * l.unitCost))}</td>
                </tr>
              ))}
            </tbody>
          </table></div>
        )}
        <Field label="Note / reason">
          <Input value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
      </div>
    </Modal>
  );
}
