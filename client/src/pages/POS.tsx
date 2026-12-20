import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Trash2, User, UserPlus, PauseCircle, PlayCircle, Undo2, CreditCard, Banknote, X, Printer, AlertTriangle, Percent, Plus, Minus, Ticket, Keyboard } from 'lucide-react';
import { api, errMsg } from '../lib/api.ts';
import { useAuth, useSettings, atLeast } from '../lib/auth.tsx';
import { formatMoney, formatQty, variantLabel, METHOD_LABEL } from '../lib/format.ts';
import { printReceipt } from '../lib/print.ts';
import { ItemPicker, type ItemPickerHandle, type VariantRow } from '../components/ItemPicker.tsx';
import { useApproval, Cancelled } from '../components/Approval.tsx';
import { Badge, Button, Checkbox, ErrorBox, Field, Input, Modal, MoneyInput, NumberInput, cx, useToast } from '../components/ui.tsx';

interface Line {
  key: string;
  variant: VariantRow;
  qty: number;
  unitPrice: number;
  discount: number;
  returnOfItemId?: number;
  restock?: boolean;
  refInvoice?: string;
}
interface Customer {
  id: number;
  name: string;
  phone: string | null;
  discount_pct: number;
  credit_limit: number;
  balance: number;
}
type BillDiscount = { mode: 'amount' | 'pct'; value: number };

const lineTotal = (l: Line) => Math.round(l.qty * l.unitPrice) - l.discount;
let keySeq = 0;
const newKey = () => `l${++keySeq}`;

export function PosPage() {
  const { user } = useAuth();
  const { data: settings } = useSettings();
  const toast = useToast();
  const nav = useNavigate();
  const qc = useQueryClient();
  const picker = useRef<ItemPickerHandle>(null);
  const shift = useQuery({ queryKey: ['shift-current'], queryFn: () => api.get('/shifts/current') });
  const held = useQuery({ queryKey: ['held-bills'], queryFn: () => api.get<any[]>('/held-bills') });

  const [lines, setLines] = useState<Line[]>([]);
  const [customer, setCustomer] = useState<Customer | null>(null);
  const [billDisc, setBillDisc] = useState<BillDiscount>({ mode: 'amount', value: 0 });
  const [note, setNote] = useState('');
  const [modal, setModal] = useState<null | 'pay' | 'customer' | 'return' | 'recall' | 'discount' | 'help'>(null);
  const [done, setDone] = useState<any>(null);
  const [selected, setSelected] = useState<string | null>(null);

  const subtotal = lines.reduce((a, l) => a + lineTotal(l), 0);
  const salesBase = lines.filter((l) => l.qty > 0).reduce((a, l) => a + lineTotal(l), 0);
  const billDiscount = Math.min(Math.max(0, billDisc.mode === 'pct' ? Math.round((salesBase * billDisc.value) / 100) : billDisc.value), Math.max(0, salesBase));
  const total = subtotal - billDiscount;
  const units = lines.reduce((a, l) => a + l.qty, 0);
  const requireShift = settings?.require_shift === '1';
  const noShift = requireShift && shift.isSuccess && !shift.data?.summary;

  const focusPicker = () => setTimeout(() => picker.current?.focus(), 50);

  const addVariant = useCallback(
    (v: VariantRow) => {
      if (v.stock_qty <= 0) toast('info', `${variantLabel(v)}: stock is ${formatQty(v.stock_qty)}`);
      setLines((ls) => {
        const i = ls.findIndex((l) => l.variant.id === v.id && l.qty > 0 && !l.returnOfItemId);
        if (i >= 0) {
          const copy = [...ls];
          copy[i] = { ...copy[i]!, qty: copy[i]!.qty + 1 };
          setSelected(copy[i]!.key);
          return copy;
        }
        const key = newKey();
        setSelected(key);
        return [...ls, { key, variant: v, qty: 1, unitPrice: v.sell_price, discount: 0 }];
      });
    },
    [toast],
  );

  const updateLine = (key: string, patch: Partial<Line>) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const removeLine = (key: string) => setLines((ls) => ls.filter((l) => l.key !== key));

  const clearBill = () => {
    setLines([]);
    setCustomer(null);
    setBillDisc({ mode: 'amount', value: 0 });
    setNote('');
    setSelected(null);
    focusPicker();
  };

  const holdBill = async () => {
    if (!lines.length) return;
    try {
      await api.post('/held-bills', { label: customer?.name ?? `${lines.length} items, ${formatMoney(total)}`, data: { lines, customer, billDisc, note } });
      toast('success', 'Bill held. Press F7 to bring it back.');
      qc.invalidateQueries({ queryKey: ['held-bills'] });
      clearBill();
    } catch (e) {
      toast('error', errMsg(e));
    }
  };

  const recallBill = async (h: any) => {
    if (lines.length) return toast('error', 'Finish or hold the current bill first');
    const d = JSON.parse(h.data);
    setLines(d.lines.map((l: Line) => ({ ...l, key: newKey() })));
    setCustomer(d.customer);
    setBillDisc(d.billDisc ?? { mode: 'amount', value: 0 });
    setNote(d.note ?? '');
    await api.del(`/held-bills/${h.id}`);
    qc.invalidateQueries({ queryKey: ['held-bills'] });
    setModal(null);
    focusPicker();
  };

  const pickCustomer = (c: Customer | null) => {
    setCustomer(c);
    if (c && c.discount_pct > 0 && billDisc.value === 0) setBillDisc({ mode: 'pct', value: c.discount_pct });
    setModal(null);
    focusPicker();
  };

  // ---- keyboard shortcuts ----
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (modal || done) return;
      const map: Record<string, () => void> = {
        F1: () => setModal('help'),
        F2: () => picker.current?.focus(),
        F4: () => setModal('customer'),
        F6: holdBill,
        F7: () => setModal('recall'),
        F8: () => setModal('return'),
        F9: () => lines.length && setModal('discount'),
        F10: () => lines.length && setModal('pay'),
        F12: () => lines.length && setModal('pay'),
      };
      if (map[e.key]) {
        e.preventDefault();
        map[e.key]!();
      } else if (e.key === 'Delete' && e.ctrlKey && lines.length && confirm('Clear the whole bill?')) clearBill();
      else if (selected && (e.target as HTMLElement).tagName !== 'INPUT') {
        if (e.key === '+' || e.key === 'Add') updateLine(selected, { qty: (lines.find((l) => l.key === selected)?.qty ?? 0) + 1 });
        if (e.key === '-' || e.key === 'Subtract') {
          const l = lines.find((x) => x.key === selected);
          if (l && l.qty > 1) updateLine(selected, { qty: l.qty - 1 });
        }
        if (e.key === 'Delete') removeLine(selected);
      }
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  });

  const onPaid = (sale: any) => {
    setModal(null);
    setDone(sale);
    if (settings?.receipt_auto_print === '1') printReceipt(sale.id);
    qc.invalidateQueries({ queryKey: ['shift-current'] });
    setLines([]);
    setCustomer(null);
    setBillDisc({ mode: 'amount', value: 0 });
    setNote('');
  };

  if (noShift) {
    return (
      <div className="flex h-full items-center justify-center p-6">
        <div className="max-w-md rounded-2xl border border-amber-200 bg-white p-8 text-center shadow">
          <AlertTriangle className="mx-auto mb-3 h-10 w-10 text-amber-500" />
          <h2 className="text-lg font-bold">No open shift on {user?.counter}</h2>
          <p className="mt-1 text-sm text-slate-600">Count the cash in the drawer and open the shift before billing.</p>
          <Button className="mt-4" size="lg" onClick={() => nav('/shift')}>
            Open shift
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-full flex-col gap-3 p-3 @4xl:h-full @4xl:flex-row @4xl:gap-4 @4xl:p-4">
      {/* ------------- left: items ------------- */}
      <div className="flex min-h-[55vh] min-w-0 flex-1 flex-col gap-3 @4xl:min-h-0">
        <div className="flex gap-2">
          <ItemPicker ref={picker} onPick={addVariant} onError={(m) => toast('error', m)} className="flex-1" />
          <Button variant="secondary" size="lg" onClick={() => setModal('help')} title="Keyboard shortcuts (F1)">
            <Keyboard className="h-5 w-5" />
          </Button>
        </div>
        <div className="flex-1 overflow-auto rounded-xl border border-slate-200 bg-white shadow-sm">
          {lines.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center gap-2 p-10 text-center text-slate-400">
              <div className="text-5xl">🛍️</div>
              <div className="text-lg">Scan an item to start the bill</div>
              <div className="text-sm">F2 search · F4 customer · F8 return · F12 pay · F1 all shortcuts</div>
            </div>
          ) : (
            <table className="tbl">
              <thead>
                <tr>
                  <th className="hidden w-8 @5xl:table-cell">#</th>
                  <th>Item</th>
                  <th className="w-28 text-right">Qty</th>
                  <th className="w-24 text-right @6xl:w-32">Price</th>
                  <th className="w-24 text-right @6xl:w-32">Discount</th>
                  <th className="w-28 text-right @6xl:w-32">Amount</th>
                  <th className="w-10" />
                </tr>
              </thead>
              <tbody>
                {lines.map((l, i) => (
                  <tr key={l.key} onClick={() => setSelected(l.key)} className={cx(selected === l.key && 'bg-indigo-50', l.qty < 0 && 'bg-rose-50/60')}>
                    <td className="hidden text-slate-400 @5xl:table-cell">{i + 1}</td>
                    <td>
                      <div className="font-medium">
                        {l.variant.name}
                        {(l.variant.size || l.variant.color) && <span className="ml-2 text-slate-500">{[l.variant.size, l.variant.color].filter(Boolean).join(' / ')}</span>}
                      </div>
                      <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                        <span>{l.variant.sku}</span>
                        {l.qty < 0 && <Badge color="red">Return{l.refInvoice ? ` · ${l.refInvoice}` : ' · no receipt'}</Badge>}
                        {l.qty < 0 && (
                          <Checkbox label="damaged (do not restock)" checked={l.restock === false} onChange={(v) => updateLine(l.key, { restock: !v })} />
                        )}
                        {l.qty > 0 && l.variant.stock_qty < l.qty && <span className="text-amber-600">only {formatQty(l.variant.stock_qty)} in stock</span>}
                      </div>
                    </td>
                    <td>
                      {l.returnOfItemId ? (
                        <div className="num">{formatQty(l.qty)}</div>
                      ) : (
                        <div className="flex items-center justify-end gap-1">
                          <button className="rounded p-1 text-slate-400 hover:bg-slate-100" onClick={() => l.qty > 1 && updateLine(l.key, { qty: l.qty - 1 })}>
                            <Minus className="h-3.5 w-3.5" />
                          </button>
                          <NumberInput className="w-16 px-2 py-1" value={l.qty} onChange={(n) => n !== 0 && updateLine(l.key, { qty: n })} />
                          <button className="rounded p-1 text-slate-400 hover:bg-slate-100" onClick={() => updateLine(l.key, { qty: l.qty + 1 })}>
                            <Plus className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      )}
                    </td>
                    <td>
                      {l.returnOfItemId ? (
                        <div className="num">{formatMoney(l.unitPrice)}</div>
                      ) : (
                        <MoneyInput className="px-2 py-1" value={l.unitPrice} onChange={(c) => updateLine(l.key, { unitPrice: c })} title="Changing the price needs a manager" />
                      )}
                    </td>
                    <td>{l.qty > 0 ? <DiscountInput base={Math.round(l.qty * l.unitPrice)} value={l.discount} onChange={(c) => updateLine(l.key, { discount: c })} /> : <div className="num text-slate-400">-</div>}</td>
                    <td className="num text-base font-semibold">{formatMoney(lineTotal(l))}</td>
                    <td>
                      <button className="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600" onClick={() => removeLine(l.key)} title="Remove (Delete)">
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {/* ------------- right: totals & actions ------------- */}
      <div className="@container flex w-full shrink-0 flex-col gap-3 @4xl:w-72 @6xl:w-80">
        <button
          onClick={() => setModal('customer')}
          className="flex items-center gap-3 rounded-xl border border-slate-200 bg-white p-3 text-left shadow-sm hover:border-indigo-300"
        >
          <div className="flex h-10 w-10 items-center justify-center rounded-full bg-indigo-50 text-indigo-600">
            <User className="h-5 w-5" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="truncate font-semibold">{customer ? customer.name : 'Walk-in customer'}</div>
            <div className="text-xs text-slate-500">
              {customer ? (
                <>
                  {customer.phone ?? ''} {customer.balance ? `· owes ${formatMoney(customer.balance)}` : ''}
                </>
              ) : (
                'F4 to select a customer'
              )}
            </div>
          </div>
          {customer && (
            <span
              role="button"
              className="rounded p-1 text-slate-400 hover:bg-slate-100"
              onClick={(e) => {
                e.stopPropagation();
                setCustomer(null);
              }}
            >
              <X className="h-4 w-4" />
            </span>
          )}
        </button>

        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <Row label={`Items (${formatQty(units)} pcs)`} value={formatMoney(subtotal + lines.reduce((a, l) => a + l.discount, 0))} />
          {lines.some((l) => l.discount) && <Row label="Item discounts" value={`- ${formatMoney(lines.reduce((a, l) => a + l.discount, 0))}`} />}
          <button className="flex w-full items-center justify-between gap-3 py-1 text-left text-sm text-indigo-700 hover:underline" onClick={() => lines.length && setModal('discount')}>
            <span className="flex min-w-0 items-center gap-1">
              <Percent className="h-3.5 w-3.5" /> Bill discount {billDisc.mode === 'pct' && billDisc.value ? `(${billDisc.value}%)` : ''} · F9
            </span>
            <span className="shrink-0 tabular-nums">- {formatMoney(billDiscount)}</span>
          </button>
          <div className="mt-2 border-t border-dashed border-slate-200 pt-3">
            <div className="text-xs font-semibold uppercase text-slate-500">{total < 0 ? 'Refund to customer' : 'Total'}</div>
            <div className={cx('break-all text-3xl font-bold tabular-nums @[19rem]:text-4xl', total < 0 ? 'text-rose-600' : 'text-slate-900')}>{formatMoney(Math.abs(total))}</div>
          </div>
        </div>

        <Button size="lg" variant="success" className="h-14 text-lg @[19rem]:h-16 @[19rem]:text-xl" disabled={!lines.length} onClick={() => setModal('pay')}>
          <Banknote className="h-6 w-6" /> {total < 0 ? 'Refund' : 'Pay'} · F12
        </Button>

        <div className="grid grid-cols-2 gap-2">
          <Button variant="secondary" className="px-2" onClick={holdBill} disabled={!lines.length}>
            <PauseCircle className="h-4 w-4" /> Hold · F6
          </Button>
          <Button variant="secondary" className="px-2" onClick={() => setModal('recall')}>
            <PlayCircle className="h-4 w-4" /> Recall · F7 {held.data?.length ? <Badge color="amber">{held.data.length}</Badge> : null}
          </Button>
          <Button variant="secondary" className="px-2" onClick={() => setModal('return')}>
            <Undo2 className="h-4 w-4" /> Return · F8
          </Button>
          <Button variant="secondary" className="px-2" onClick={() => lines.length && confirm('Clear the whole bill?') && clearBill()} disabled={!lines.length}>
            <Trash2 className="h-4 w-4" /> Clear
          </Button>
        </div>
        <Input placeholder="Note on bill (optional)" value={note} onChange={(e) => setNote(e.target.value)} />
      </div>

      {modal === 'customer' && <CustomerModal onClose={() => (setModal(null), focusPicker())} onPick={pickCustomer} />}
      {modal === 'discount' && (
        <BillDiscountModal
          base={salesBase}
          value={billDisc}
          onClose={() => (setModal(null), focusPicker())}
          onSave={(d) => {
            setBillDisc(d);
            setModal(null);
            focusPicker();
          }}
        />
      )}
      {modal === 'return' && (
        <ReturnModal
          onClose={() => (setModal(null), focusPicker())}
          existing={lines}
          onAdd={(newLines, cust) => {
            setLines((ls) => [...ls, ...newLines]);
            if (cust && !customer) setCustomer(cust);
            setModal(null);
            focusPicker();
          }}
          onAddNoReceipt={(v) => {
            setLines((ls) => [...ls, { key: newKey(), variant: v, qty: -1, unitPrice: v.sell_price, discount: 0, restock: true }]);
            setModal(null);
            focusPicker();
          }}
        />
      )}
      {modal === 'recall' && (
        <Modal open onClose={() => setModal(null)} title="Held bills">
          {!held.data?.length ? (
            <p className="text-sm text-slate-500">No held bills on this counter.</p>
          ) : (
            <div className="space-y-2">
              {held.data.map((h) => (
                <div key={h.id} className="flex items-center justify-between rounded-lg border border-slate-200 p-3">
                  <div>
                    <div className="font-medium">{h.label}</div>
                    <div className="text-xs text-slate-500">
                      {h.at.slice(11, 16)} · {h.user_name}
                    </div>
                  </div>
                  <div className="flex gap-2">
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={async () => {
                        if (!confirm('Delete this held bill?')) return;
                        await api.del(`/held-bills/${h.id}?reason=deleted`);
                        qc.invalidateQueries({ queryKey: ['held-bills'] });
                      }}
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                    <Button size="sm" onClick={() => recallBill(h)}>
                      Recall
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </Modal>
      )}
      {modal === 'pay' && (
        <PaymentModal
          total={total}
          customer={customer}
          body={{
            customerId: customer?.id ?? null,
            items: lines.map((l) => ({
              variantId: l.variant.id,
              qty: l.qty,
              unitPrice: l.unitPrice,
              discount: l.discount,
              returnOfItemId: l.returnOfItemId ?? null,
              restock: l.restock ?? true,
            })),
            billDiscount,
            note: note || null,
          }}
          onClose={() => (setModal(null), focusPicker())}
          onPaid={onPaid}
        />
      )}
      {modal === 'help' && <HelpModal onClose={() => (setModal(null), focusPicker())} />}
      {done && <DoneModal sale={done} onClose={() => (setDone(null), focusPicker())} />}
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-3 py-1 text-sm">
      <span className="min-w-0 text-slate-500">{label}</span>
      <span className="shrink-0 tabular-nums">{value}</span>
    </div>
  );
}

/** Accepts an amount (150) or a percentage (10%). */
function DiscountInput({ base, value, onChange }: { base: number; value: number; onChange: (cents: number) => void }) {
  const [text, setText] = useState(value ? String(value / 100) : '');
  useEffect(() => {
    if (!value) setText('');
  }, [value]);
  const apply = (t: string) => {
    const s = t.trim();
    if (!s) return onChange(0);
    const c = s.endsWith('%') ? Math.round((base * Number(s.slice(0, -1))) / 100) : Math.round(Number(s) * 100);
    if (Number.isFinite(c)) {
      onChange(Math.min(Math.max(0, c), base));
      if (s.endsWith('%')) setText(String(Math.min(c, base) / 100));
    }
  };
  return (
    <input
      value={text}
      placeholder="0 or 10%"
      onFocus={(e) => e.target.select()}
      onChange={(e) => setText(e.target.value.replace(/[^0-9.%]/g, ''))}
      onBlur={(e) => apply(e.target.value)}
      onKeyDown={(e) => e.key === 'Enter' && apply((e.target as HTMLInputElement).value)}
      className="w-full rounded-lg border border-slate-300 px-2 py-1 text-right text-sm tabular-nums outline-none focus:border-indigo-500"
    />
  );
}

function BillDiscountModal({ base, value, onClose, onSave }: { base: number; value: BillDiscount; onClose: () => void; onSave: (d: BillDiscount) => void }) {
  const [mode, setMode] = useState(value.mode);
  const [pct, setPct] = useState(value.mode === 'pct' ? value.value : 0);
  const [amt, setAmt] = useState(value.mode === 'amount' ? value.value : 0);
  const preview = mode === 'pct' ? Math.round((base * pct) / 100) : amt;
  const save = () => onSave(mode === 'pct' ? { mode, value: pct } : { mode, value: amt });
  return (
    <Modal
      open
      onClose={onClose}
      title="Bill discount"
      size="sm"
      footer={
        <>
          <Button variant="secondary" onClick={() => onSave({ mode: 'amount', value: 0 })}>
            Remove
          </Button>
          <Button onClick={save}>Apply</Button>
        </>
      }
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
        className="space-y-3"
      >
        <div className="flex gap-2">
          <Button variant={mode === 'pct' ? 'primary' : 'secondary'} onClick={() => setMode('pct')}>
            Percentage
          </Button>
          <Button variant={mode === 'amount' ? 'primary' : 'secondary'} onClick={() => setMode('amount')}>
            Amount
          </Button>
        </div>
        {mode === 'pct' ? (
          <Field label="Discount %">
            <NumberInput autoFocus value={pct} onChange={setPct} />
          </Field>
        ) : (
          <Field label="Discount amount (Rs)">
            <MoneyInput autoFocus value={amt} onChange={setAmt} />
          </Field>
        )}
        <div className="text-sm text-slate-600">
          Discount: <b>{formatMoney(Math.min(preview, base))}</b> of {formatMoney(base)}
        </div>
        <button type="submit" className="hidden" />
      </form>
    </Modal>
  );
}

function CustomerModal({ onClose, onPick }: { onClose: () => void; onPick: (c: Customer | null) => void }) {
  const [q, setQ] = useState('');
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [err, setErr] = useState('');
  const list = useQuery({ queryKey: ['customers', q], queryFn: () => api.get<Customer[]>('/customers', { q }) });
  const add = async () => {
    setErr('');
    try {
      const c = await api.post('/customers', { name, phone: phone || null });
      onPick({ ...c, balance: 0 });
    } catch (e) {
      setErr(errMsg(e));
    }
  };
  return (
    <Modal open onClose={onClose} title="Select customer" size="md">
      {adding ? (
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            add();
          }}
        >
          <ErrorBox error={err || null} />
          <Field label="Name">
            <Input autoFocus value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
          <Field label="Phone">
            <Input value={phone} onChange={(e) => setPhone(e.target.value)} />
          </Field>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setAdding(false)}>
              Back
            </Button>
            <Button type="submit" disabled={!name.trim()}>
              Save & select
            </Button>
          </div>
        </form>
      ) : (
        <div className="space-y-3">
          <div className="flex gap-2">
            <Input autoFocus placeholder="Search name, phone, NIC…" value={q} onChange={(e) => setQ(e.target.value)} />
            <Button variant="secondary" onClick={() => (setAdding(true), setName(/^\d+$/.test(q) ? '' : q), setPhone(/^\d+$/.test(q) ? q : ''))}>
              <UserPlus className="h-4 w-4" /> New
            </Button>
          </div>
          <div className="max-h-80 divide-y divide-slate-100 overflow-y-auto rounded-lg border border-slate-200">
            <button className="w-full px-3 py-2 text-left text-sm hover:bg-slate-50" onClick={() => onPick(null)}>
              Walk-in customer (no account)
            </button>
            {list.data?.map((c) => (
              <button key={c.id} className="flex w-full items-center justify-between px-3 py-2 text-left text-sm hover:bg-indigo-50" onClick={() => onPick(c)}>
                <span>
                  <span className="font-medium">{c.name}</span> <span className="text-slate-500">{c.phone}</span>
                  {c.discount_pct > 0 && <Badge color="green">{c.discount_pct}% off</Badge>}
                </span>
                {c.balance !== 0 && <span className="text-xs text-rose-600">owes {formatMoney(c.balance)}</span>}
              </button>
            ))}
          </div>
        </div>
      )}
    </Modal>
  );
}

function ReturnModal({
  onClose,
  onAdd,
  onAddNoReceipt,
  existing,
}: {
  onClose: () => void;
  onAdd: (lines: Line[], customer: Customer | null) => void;
  onAddNoReceipt: (v: VariantRow) => void;
  existing: Line[];
}) {
  const { user } = useAuth();
  const [no, setNo] = useState('');
  const [sale, setSale] = useState<any>(null);
  const [err, setErr] = useState('');
  const [qty, setQty] = useState<Record<number, number>>({});
  const [noReceipt, setNoReceipt] = useState(false);

  const load = async () => {
    setErr('');
    setSale(null);
    try {
      const s = await api.get(`/sales/by-invoice/${encodeURIComponent(no.trim())}`);
      if (s.status !== 'completed') throw new Error('This bill was voided');
      setSale(s);
      setQty({});
    } catch (e) {
      setErr(errMsg(e));
    }
  };

  const base = sale ? sale.items.filter((i: any) => i.qty > 0).reduce((a: number, i: any) => a + i.line_total, 0) : 0;
  const refundUnit = (it: any) => Math.round((it.line_total - (base > 0 ? (sale.bill_discount * it.line_total) / base : 0)) / it.qty);
  const inCart = (id: number) => -existing.filter((l) => l.returnOfItemId === id).reduce((a, l) => a + l.qty, 0);

  const add = () => {
    const out: Line[] = [];
    for (const it of sale.items) {
      const q = qty[it.id] ?? 0;
      if (q > 0)
        out.push({
          key: newKey(),
          variant: { id: it.variant_id, sku: it.sku, name: it.description, size: null, color: null, sell_price: it.unit_price, stock_qty: 0 } as VariantRow,
          qty: -q,
          unitPrice: refundUnit(it),
          discount: 0,
          returnOfItemId: it.id,
          restock: true,
          refInvoice: sale.invoice_no,
        });
    }
    if (!out.length) return setErr('Enter the quantity to return');
    onAdd(out, sale.customer_id ? { id: sale.customer_id, name: sale.customer_name, phone: sale.customer_phone, discount_pct: 0, credit_limit: 0, balance: sale.customerBalanceNow ?? 0 } : null);
  };

  return (
    <Modal
      open
      onClose={onClose}
      title="Return items"
      size="lg"
      footer={
        sale && (
          <Button onClick={add}>
            <Undo2 className="h-4 w-4" /> Add returns to bill
          </Button>
        )
      }
    >
      {noReceipt ? (
        <div className="space-y-3">
          <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
            Return without a receipt {atLeast(user, 'manager') ? '' : 'needs a manager password'}. The item is refunded at today’s price unless changed on the bill.
          </p>
          <ItemPicker onPick={onAddNoReceipt} placeholder="Scan the returned item" />
          <Button variant="ghost" onClick={() => setNoReceipt(false)}>
            Back
          </Button>
        </div>
      ) : (
        <div className="space-y-3">
          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              load();
            }}
          >
            <Input autoFocus placeholder="Scan or type the bill number (e.g. INV000123)" value={no} onChange={(e) => setNo(e.target.value)} />
            <Button type="submit">Find bill</Button>
          </form>
          <ErrorBox error={err || null} />
          {sale && (
            <div>
              <div className="mb-2 text-sm text-slate-600">
                Bill <b>{sale.invoice_no}</b> · {sale.at} · {sale.customer_name ?? 'Walk-in'} · total {formatMoney(sale.total)}
              </div>
              <div className="overflow-x-auto"><table className="tbl">
                <thead>
                  <tr>
                    <th>Item</th>
                    <th className="text-right">Sold</th>
                    <th className="text-right">Already returned</th>
                    <th className="text-right">Refund / unit</th>
                    <th className="w-28 text-right">Return qty</th>
                  </tr>
                </thead>
                <tbody>
                  {sale.items
                    .filter((it: any) => it.qty > 0)
                    .map((it: any) => {
                      const left = it.qty - it.returned_qty - inCart(it.id);
                      return (
                        <tr key={it.id}>
                          <td>
                            {it.description} <span className="text-xs text-slate-500">{it.sku}</span>
                          </td>
                          <td className="num">{formatQty(it.qty)}</td>
                          <td className="num">{formatQty(it.returned_qty + inCart(it.id))}</td>
                          <td className="num">{formatMoney(refundUnit(it))}</td>
                          <td>
                            {left > 0 ? (
                              <NumberInput className="px-2 py-1" value={qty[it.id] ?? 0} onChange={(n) => setQty((q) => ({ ...q, [it.id]: Math.max(0, Math.min(n, left)) }))} />
                            ) : (
                              <div className="num text-slate-400">none left</div>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                </tbody>
              </table></div>
            </div>
          )}
          <button className="text-sm text-indigo-700 hover:underline" onClick={() => setNoReceipt(true)}>
            Customer has no receipt?
          </button>
        </div>
      )}
    </Modal>
  );
}

type PayRow = { method: 'card' | 'cheque' | 'bank' | 'credit_note'; amount: number; reference: string };

function PaymentModal({ total, customer, body, onClose, onPaid }: { total: number; customer: Customer | null; body: any; onClose: () => void; onPaid: (sale: any) => void }) {
  const toast = useToast();
  const { withApproval, dialog } = useApproval();
  const [cash, setCash] = useState(total > 0 ? total : 0);
  const [others, setOthers] = useState<PayRow[]>([]);
  const [toAccount, setToAccount] = useState(false);
  const [refundMethod, setRefundMethod] = useState<'cash' | 'credit_note' | 'account'>('cash');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [cnInfo, setCnInfo] = useState<Record<number, string>>({});

  const nonCash = others.reduce((a, p) => a + p.amount, 0);
  const paid = cash + nonCash;
  const change = Math.max(0, paid - total);
  const short = Math.max(0, total - paid);

  const addOther = (method: PayRow['method']) => {
    const remaining = Math.max(0, total - nonCash);
    setOthers((o) => [...o, { method, amount: remaining, reference: '' }]);
    setCash(0);
  };

  const quick = useMemo(() => {
    if (total <= 0) return [];
    const opts = new Set<number>([total]);
    for (const step of [10000, 50000, 100000, 500000]) opts.add(Math.ceil(total / step) * step);
    return [...opts].sort((a, b) => a - b).slice(0, 5);
  }, [total]);

  const lookupCn = async (i: number, code: string) => {
    if (!code.trim()) return;
    try {
      const cn = await api.get(`/credit-notes/${encodeURIComponent(code.trim())}`);
      setCnInfo((x) => ({ ...x, [i]: cn.status === 'active' ? `Balance ${formatMoney(cn.balance)}` : `This credit note is ${cn.status}` }));
      if (cn.status === 'active') setOthers((o) => o.map((p, k) => (k === i ? { ...p, amount: Math.min(cn.balance, Math.max(0, total - (nonCash - p.amount))) } : p)));
    } catch (e) {
      setCnInfo((x) => ({ ...x, [i]: errMsg(e) }));
    }
  };

  const canPay = total < 0 ? refundMethod !== 'account' || !!customer : short === 0 || (toAccount && !!customer);

  const submit = async () => {
    if (!canPay || busy) return;
    setErr('');
    setBusy(true);
    try {
      const payload =
        total < 0
          ? { ...body, payments: [], refundMethod }
          : {
              ...body,
              payments: [...(cash ? [{ method: 'cash', amount: cash }] : []), ...others.filter((p) => p.amount > 0).map((p) => ({ method: p.method, amount: p.amount, reference: p.reference || null }))],
              chargeToAccount: short > 0 && toAccount,
            };
      const sale = await withApproval((approval) => api.post('/sales', { ...payload, approval: approval ?? null }));
      onPaid(sale);
    } catch (e) {
      if (!(e instanceof Cancelled)) {
        setErr(errMsg(e));
        toast('error', errMsg(e));
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={total < 0 ? 'Refund' : 'Payment'}
      size="md"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Back
          </Button>
          <Button variant="success" size="lg" onClick={submit} loading={busy} disabled={!canPay}>
            {total < 0 ? 'Complete refund' : 'Complete sale'} (Enter)
          </Button>
        </>
      }
    >
      {dialog}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
        className="space-y-4"
      >
        <div className="flex items-end justify-between rounded-xl bg-slate-900 px-5 py-4 text-white">
          <div className="text-sm text-slate-300">{total < 0 ? 'Refund' : 'To pay'}</div>
          <div className="text-4xl font-bold tabular-nums">{formatMoney(Math.abs(total))}</div>
        </div>
        <ErrorBox error={err || null} />

        {total < 0 ? (
          <div className="space-y-2">
            <div className="text-sm font-semibold text-slate-600">How to refund?</div>
            {(
              [
                ['cash', 'Give cash back', Banknote],
                ['credit_note', 'Give a credit note (customer can use it later)', Ticket],
                ['account', customer ? `Credit ${customer.name}'s account` : 'Credit customer account (select a customer first)', User],
              ] as const
            ).map(([m, label, Icon]) => (
              <label key={m} className={cx('flex cursor-pointer items-center gap-3 rounded-lg border p-3', refundMethod === m ? 'border-indigo-500 bg-indigo-50' : 'border-slate-200')}>
                <input type="radio" checked={refundMethod === m} onChange={() => setRefundMethod(m)} disabled={m === 'account' && !customer} />
                <Icon className="h-4 w-4 text-slate-500" />
                <span className="text-sm">{label}</span>
              </label>
            ))}
          </div>
        ) : total === 0 ? (
          <p className="text-sm text-slate-600">Nothing to pay (exchange of equal value).</p>
        ) : (
          <>
            <Field label="Cash received">
              <MoneyInput autoFocus value={cash} onChange={setCash} className="py-3 text-2xl" />
            </Field>
            <div className="flex flex-wrap gap-2">
              {quick.map((q) => (
                <Button key={q} variant="secondary" size="sm" onClick={() => setCash(Math.max(0, q - nonCash))}>
                  {q === total ? 'Exact' : formatMoney(q)}
                </Button>
              ))}
            </div>
            {others.map((p, i) => (
              <div key={i} className="grid grid-cols-[1fr_1fr_auto] items-end gap-2 rounded-lg border border-slate-200 p-3">
                <Field label={METHOD_LABEL[p.method]!}>
                  <MoneyInput value={p.amount} onChange={(c) => setOthers((o) => o.map((x, k) => (k === i ? { ...x, amount: c } : x)))} />
                </Field>
                <Field
                  label={p.method === 'card' ? 'Last 4 digits / approval no.' : p.method === 'cheque' ? 'Cheque no.' : p.method === 'credit_note' ? 'Credit note code' : 'Reference'}
                  hint={cnInfo[i]}
                >
                  <Input
                    value={p.reference}
                    onChange={(e) => setOthers((o) => o.map((x, k) => (k === i ? { ...x, reference: e.target.value } : x)))}
                    onBlur={(e) => p.method === 'credit_note' && lookupCn(i, e.target.value)}
                  />
                </Field>
                <Button variant="ghost" onClick={() => setOthers((o) => o.filter((_, k) => k !== i))}>
                  <X className="h-4 w-4" />
                </Button>
              </div>
            ))}
            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" size="sm" onClick={() => addOther('card')}>
                <CreditCard className="h-4 w-4" /> Card
              </Button>
              <Button variant="secondary" size="sm" onClick={() => addOther('bank')}>
                Bank / QR
              </Button>
              <Button variant="secondary" size="sm" onClick={() => addOther('cheque')}>
                Cheque
              </Button>
              <Button variant="secondary" size="sm" onClick={() => addOther('credit_note')}>
                <Ticket className="h-4 w-4" /> Credit note
              </Button>
            </div>
            <div className="grid grid-cols-2 gap-3 rounded-xl bg-slate-50 p-4">
              <div>
                <div className="text-xs font-semibold uppercase text-slate-500">Paid</div>
                <div className="text-xl font-bold tabular-nums">{formatMoney(paid)}</div>
              </div>
              <div className="text-right">
                <div className="text-xs font-semibold uppercase text-slate-500">{short > 0 ? 'Balance due' : 'Change'}</div>
                <div className={cx('text-3xl font-bold tabular-nums', short > 0 ? 'text-rose-600' : 'text-emerald-600')}>{formatMoney(short > 0 ? short : change)}</div>
              </div>
            </div>
            {short > 0 && (
              <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm">
                {customer ? (
                  <Checkbox
                    checked={toAccount}
                    onChange={setToAccount}
                    label={
                      <span>
                        Put {formatMoney(short)} on <b>{customer.name}</b>’s credit account (now owes {formatMoney(customer.balance)}, limit {formatMoney(customer.credit_limit)})
                      </span>
                    }
                  />
                ) : (
                  'Payment is short. Select a customer (F4) to sell on credit.'
                )}
              </div>
            )}
          </>
        )}
        <button type="submit" className="hidden" />
      </form>
    </Modal>
  );
}

function DoneModal({ sale, onClose }: { sale: any; onClose: () => void }) {
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        onClose();
      }
    };
    const t = setTimeout(() => window.addEventListener('keydown', h), 300);
    return () => {
      clearTimeout(t);
      window.removeEventListener('keydown', h);
    };
  }, [onClose]);
  return (
    <Modal
      open
      onClose={onClose}
      title={`Bill ${sale.invoice_no} saved`}
      size="sm"
      footer={
        <>
          <Button variant="secondary" onClick={() => printReceipt(sale.id)}>
            <Printer className="h-4 w-4" /> Print again
          </Button>
          <Button onClick={onClose}>New bill (Enter)</Button>
        </>
      }
    >
      <div className="space-y-3 text-center">
        {sale.total < 0 ? (
          <>
            <div className="text-sm text-slate-500">Refund</div>
            <div className="text-4xl font-bold text-rose-600 tabular-nums">{formatMoney(-sale.total)}</div>
          </>
        ) : (
          <>
            <div className="text-sm text-slate-500">Change to give</div>
            <div className="text-5xl font-bold text-emerald-600 tabular-nums">{formatMoney(sale.change_due)}</div>
          </>
        )}
        {sale.on_account > 0 && <p className="text-sm text-amber-700">{formatMoney(sale.on_account)} added to the customer’s account.</p>}
        {sale.creditNotes?.map((cn: any) => (
          <p key={cn.id} className="rounded-lg bg-indigo-50 p-2 text-sm text-indigo-800">
            Credit note <b>{cn.code}</b> for {formatMoney(cn.amount)} printed on the receipt.
          </p>
        ))}
      </div>
    </Modal>
  );
}

function HelpModal({ onClose }: { onClose: () => void }) {
  const keys = [
    ['F2', 'Go to item search / scanner box'],
    ['Enter', 'Add the scanned or highlighted item'],
    ['↑ ↓', 'Move in the search list'],
    ['+ / −', 'Change quantity of the selected line'],
    ['Delete', 'Remove the selected line'],
    ['F4', 'Select customer'],
    ['F6 / F7', 'Hold bill / recall held bill'],
    ['F8', 'Return items'],
    ['F9', 'Bill discount'],
    ['F12 or F10', 'Pay'],
    ['Enter (in payment)', 'Complete sale'],
    ['Ctrl + Delete', 'Clear whole bill'],
    ['Esc', 'Close any window'],
  ];
  return (
    <Modal open onClose={onClose} title="Keyboard shortcuts" size="sm">
      <div className="overflow-x-auto"><table className="tbl">
        <tbody>
          {keys.map(([k, v]) => (
            <tr key={k}>
              <td className="w-36">
                <kbd className="rounded border border-slate-300 bg-slate-50 px-2 py-0.5 text-xs font-semibold">{k}</kbd>
              </td>
              <td>{v}</td>
            </tr>
          ))}
        </tbody>
      </table></div>
    </Modal>
  );
}

