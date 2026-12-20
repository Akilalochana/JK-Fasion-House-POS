import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Search, History, ClipboardCheck, Trash2, Wand2, Tags } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { api, errMsg } from '../lib/api.ts';
import { formatMoney, formatQty, variantLabel, downloadCsv } from '../lib/format.ts';
import { Page } from '../components/Layout.tsx';
import { ItemPicker, type VariantRow } from '../components/ItemPicker.tsx';
import { Badge, Button, Card, Checkbox, Empty, ErrorBox, Field, Input, Modal, MoneyInput, NumberInput, PageHeader, Select, Spinner, useToast, cx } from '../components/ui.tsx';

export function ProductsPage() {
  const [q, setQ] = useState('');
  const [category, setCategory] = useState('');
  const [status, setStatus] = useState('active');
  const [stock, setStock] = useState('all');
  const [editing, setEditing] = useState<number | 'new' | null>(null);
  const [counting, setCounting] = useState(false);
  const cats = useQuery({ queryKey: ['categories'], queryFn: () => api.get<any[]>('/categories') });
  const list = useQuery({ queryKey: ['products', q, category, status, stock], queryFn: () => api.get('/products', { q, category_id: category, status, stock }) });
  return (
    <Page>
      <PageHeader
        title="Items & Stock"
        subtitle={list.data ? `${list.data.total} items` : ''}
        actions={
          <>
            <Button variant="secondary" onClick={() => setCounting(true)}>
              <ClipboardCheck className="h-4 w-4" /> Stock count
            </Button>
            <Button onClick={() => setEditing('new')}>
              <Plus className="h-4 w-4" /> New item
            </Button>
          </>
        }
      />
      <Card>
        <div className="flex flex-wrap items-end gap-3 border-b border-slate-100 p-4">
          <div className="relative min-w-72 flex-1">
            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <Input className="pl-9" placeholder="Search name, Sinhala name, brand, SKU or barcode" value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
          <Select className="w-44" value={category} onChange={(e) => setCategory(e.target.value)}>
            <option value="">All categories</option>
            {cats.data?.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Select>
          <Select className="w-36" value={stock} onChange={(e) => setStock(e.target.value)}>
            <option value="all">Any stock</option>
            <option value="low">Low stock</option>
            <option value="out">Out of stock</option>
          </Select>
          <Select className="w-32" value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="active">Active</option>
            <option value="inactive">Inactive</option>
            <option value="all">All</option>
          </Select>
        </div>
        {list.isLoading ? (
          <Spinner />
        ) : !list.data?.rows.length ? (
          <Empty>No items found.</Empty>
        ) : (
          <div className="max-h-[70vh] overflow-auto"><table className="tbl">
              <thead>
                <tr>
                  <th>Item</th>
                  <th>Category</th>
                  <th>Supplier</th>
                  <th className="text-right">Variants</th>
                  <th className="text-right">Price</th>
                  <th className="text-right">In stock</th>
                </tr>
              </thead>
              <tbody>
                {list.data.rows.map((p: any) => (
                  <tr key={p.id} className="cursor-pointer" onClick={() => setEditing(p.id)}>
                    <td>
                      <div className="font-medium">
                        {p.name} {!p.active && <Badge>inactive</Badge>}
                      </div>
                      <div className="text-xs text-slate-500">
                        {p.name_si} {p.brand ? `· ${p.brand}` : ''}
                      </div>
                    </td>
                    <td>{p.category}</td>
                    <td>{p.supplier}</td>
                    <td className="num">{p.variant_count}</td>
                    <td className="num">{p.min_price === p.max_price ? formatMoney(p.min_price ?? 0) : `${formatMoney(p.min_price)} – ${formatMoney(p.max_price)}`}</td>
                    <td className={cx('num font-semibold', p.stock_qty <= 0 && 'text-rose-600')}>
                      {formatQty(p.stock_qty)} {p.low_count > 0 && <Badge color="amber">{p.low_count} low</Badge>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      {editing && <ProductForm id={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
      {counting && <StockCountModal onClose={() => setCounting(false)} />}
    </Page>
  );
}

interface VariantForm {
  id?: number;
  sku: string;
  barcode: string;
  size: string;
  color: string;
  cost_price: number;
  sell_price: number;
  reorder_level: number;
  opening_qty: number;
  active: boolean;
  stock_qty?: number;
}

const blankVariant = (from?: Partial<VariantForm>): VariantForm => ({
  sku: '',
  barcode: '',
  size: '',
  color: '',
  cost_price: from?.cost_price ?? 0,
  sell_price: from?.sell_price ?? 0,
  reorder_level: from?.reorder_level ?? 0,
  opening_qty: 0,
  active: true,
});

function ProductForm({ id, onClose }: { id: number | null; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const nav = useNavigate();
  const cats = useQuery({ queryKey: ['categories'], queryFn: () => api.get<any[]>('/categories') });
  const sups = useQuery({ queryKey: ['suppliers', ''], queryFn: () => api.get<any[]>('/suppliers') });
  const prod = useQuery({ queryKey: ['product', id], queryFn: () => api.get(`/products/${id}`), enabled: !!id });
  const [f, setF] = useState<any>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [gen, setGen] = useState({ sizes: '', colors: '' });
  const [history, setHistory] = useState<VariantForm | null>(null);

  if (!f && (!id || prod.data)) {
    const p = prod.data;
    setF(
      p
        ? {
            name: p.name,
            name_si: p.name_si ?? '',
            category_id: p.category_id ?? '',
            brand: p.brand ?? '',
            supplier_id: p.supplier_id ?? '',
            description: p.description ?? '',
            max_discount_pct: p.max_discount_pct ?? '',
            active: !!p.active,
            variants: p.variants.map((v: any) => ({ ...v, barcode: v.barcode ?? '', size: v.size ?? '', color: v.color ?? '', opening_qty: 0, active: !!v.active })),
          }
        : { name: '', name_si: '', category_id: '', brand: '', supplier_id: '', description: '', max_discount_pct: '', active: true, variants: [blankVariant()] },
    );
  }

  const set = (p: any) => setF((x: any) => ({ ...x, ...p }));
  const setV = (i: number, p: Partial<VariantForm>) => setF((x: any) => ({ ...x, variants: x.variants.map((v: VariantForm, k: number) => (k === i ? { ...v, ...p } : v)) }));

  const generate = () => {
    const sizes = gen.sizes.split(',').map((s) => s.trim()).filter(Boolean);
    const colors = gen.colors.split(',').map((s) => s.trim()).filter(Boolean);
    if (!sizes.length && !colors.length) return;
    const base = f.variants[0] ?? blankVariant();
    const existing = new Set(f.variants.map((v: VariantForm) => `${v.size}|${v.color}`.toLowerCase()));
    const out: VariantForm[] = [];
    for (const s of sizes.length ? sizes : ['']) for (const c of colors.length ? colors : ['']) if (!existing.has(`${s}|${c}`.toLowerCase())) out.push({ ...blankVariant(base), size: s, color: c });
    // replace the single empty starter row
    const keep = f.variants.filter((v: VariantForm) => v.id || v.size || v.color || v.sku);
    set({ variants: [...keep, ...out] });
    setGen({ sizes: '', colors: '' });
  };

  const addCategory = async () => {
    const name = prompt('New category name');
    if (!name?.trim()) return;
    try {
      const r = await api.post('/categories', { name: name.trim() });
      await qc.invalidateQueries({ queryKey: ['categories'] });
      set({ category_id: r.id });
    } catch (e) {
      toast('error', errMsg(e));
    }
  };

  const save = async () => {
    setErr('');
    setBusy(true);
    try {
      const body = {
        name: f.name,
        name_si: f.name_si || null,
        category_id: f.category_id ? Number(f.category_id) : null,
        brand: f.brand || null,
        supplier_id: f.supplier_id ? Number(f.supplier_id) : null,
        description: f.description || null,
        max_discount_pct: f.max_discount_pct === '' ? null : Number(f.max_discount_pct),
        active: f.active,
        variants: f.variants.map((v: VariantForm) => ({
          id: v.id,
          sku: v.sku || null,
          barcode: v.barcode || null,
          size: v.size || null,
          color: v.color || null,
          cost_price: v.cost_price,
          sell_price: v.sell_price,
          reorder_level: v.reorder_level,
          opening_qty: v.id ? undefined : v.opening_qty,
          active: v.active,
        })),
      };
      if (id) await api.put(`/products/${id}`, body);
      else await api.post('/products', body);
      toast('success', 'Item saved');
      qc.invalidateQueries({ queryKey: ['products'] });
      qc.invalidateQueries({ queryKey: ['product', id] });
      onClose();
    } catch (e) {
      setErr(errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      size="xl"
      title={id ? 'Edit item' : 'New item'}
      footer={
        <>
          {id && (
            <Button variant="secondary" onClick={() => nav(`/labels?product=${id}`)}>
              <Tags className="h-4 w-4" /> Print labels
            </Button>
          )}
          <Button onClick={save} loading={busy}>
            Save item
          </Button>
        </>
      }
    >
      {!f ? (
        <Spinner />
      ) : (
        <div className="space-y-4">
          <ErrorBox error={err || null} />
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Field label="Item name" className="col-span-2">
              <Input autoFocus value={f.name} onChange={(e) => set({ name: e.target.value })} placeholder="e.g. Batik Frock" />
            </Field>
            <Field label="Sinhala name (for receipt)" className="col-span-2">
              <Input value={f.name_si} onChange={(e) => set({ name_si: e.target.value })} />
            </Field>
            <Field label="Category">
              <div className="flex gap-1">
                <Select value={f.category_id} onChange={(e) => set({ category_id: e.target.value })}>
                  <option value="">-</option>
                  {cats.data?.filter((c) => c.active || c.id === f.category_id).map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </Select>
                <Button variant="secondary" onClick={addCategory} title="Add category">
                  <Plus className="h-4 w-4" />
                </Button>
              </div>
            </Field>
            <Field label="Brand">
              <Input value={f.brand} onChange={(e) => set({ brand: e.target.value })} />
            </Field>
            <Field label="Main supplier">
              <Select value={f.supplier_id} onChange={(e) => set({ supplier_id: e.target.value })}>
                <option value="">-</option>
                {sups.data?.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Max cashier discount %" hint="Empty = shop default">
              <Input value={f.max_discount_pct} onChange={(e) => set({ max_discount_pct: e.target.value.replace(/[^0-9.]/g, '') })} />
            </Field>
          </div>

          <div className="rounded-xl border border-indigo-100 bg-indigo-50/50 p-3">
            <div className="mb-2 flex items-center gap-2 text-sm font-semibold text-indigo-900">
              <Wand2 className="h-4 w-4" /> Create size / colour variants
            </div>
            <div className="flex flex-wrap items-end gap-2">
              <Field label="Sizes (comma separated)" className="min-w-52 flex-1">
                <Input placeholder="S, M, L, XL  or  28, 30, 32" value={gen.sizes} onChange={(e) => setGen({ ...gen, sizes: e.target.value })} />
              </Field>
              <Field label="Colours (comma separated)" className="min-w-52 flex-1">
                <Input placeholder="Red, Blue, Black" value={gen.colors} onChange={(e) => setGen({ ...gen, colors: e.target.value })} />
              </Field>
              <Button variant="secondary" onClick={generate}>
                Add variants
              </Button>
            </div>
            <p className="mt-1 text-xs text-slate-500">New variants copy the cost and price of the first row. Each variant gets its own barcode and stock.</p>
          </div>

          <div className="overflow-x-auto">
            <div className="overflow-x-auto"><table className="tbl">
              <thead>
                <tr>
                  <th>Size</th>
                  <th>Colour</th>
                  <th>SKU</th>
                  <th>Barcode</th>
                  <th className="text-right">Cost</th>
                  <th className="text-right">Selling price</th>
                  <th className="text-right">Margin</th>
                  <th className="text-right">Reorder at</th>
                  <th className="text-right">{id ? 'Stock' : 'Opening stock'}</th>
                  <th>Active</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {f.variants.map((v: VariantForm, i: number) => {
                  const margin = v.sell_price > 0 ? ((v.sell_price - v.cost_price) / v.sell_price) * 100 : 0;
                  return (
                    <tr key={v.id ?? `n${i}`} className={cx(!v.active && 'opacity-50')}>
                      <td>
                        <Input className="w-20 px-2 py-1" value={v.size} onChange={(e) => setV(i, { size: e.target.value })} />
                      </td>
                      <td>
                        <Input className="w-24 px-2 py-1" value={v.color} onChange={(e) => setV(i, { color: e.target.value })} />
                      </td>
                      <td>
                        <Input className="w-24 px-2 py-1" placeholder="auto" value={v.sku} onChange={(e) => setV(i, { sku: e.target.value })} />
                      </td>
                      <td>
                        <Input className="w-32 px-2 py-1" placeholder="= SKU" value={v.barcode} onChange={(e) => setV(i, { barcode: e.target.value })} />
                      </td>
                      <td>
                        <MoneyInput className="w-24 px-2 py-1" value={v.cost_price} onChange={(c) => setV(i, { cost_price: c })} />
                      </td>
                      <td>
                        <MoneyInput className="w-24 px-2 py-1" value={v.sell_price} onChange={(c) => setV(i, { sell_price: c })} />
                      </td>
                      <td className={cx('num text-xs', margin < 0 ? 'text-rose-600' : 'text-slate-500')}>{margin.toFixed(0)}%</td>
                      <td>
                        <NumberInput className="w-16 px-2 py-1" value={v.reorder_level} onChange={(n) => setV(i, { reorder_level: Math.max(0, n) })} />
                      </td>
                      <td className="num">
                        {v.id ? (
                          <button className="inline-flex items-center gap-1 text-indigo-700 hover:underline" onClick={() => setHistory(v)}>
                            {formatQty(v.stock_qty ?? 0)} <History className="h-3.5 w-3.5" />
                          </button>
                        ) : (
                          <NumberInput className="w-16 px-2 py-1" value={v.opening_qty} onChange={(n) => setV(i, { opening_qty: Math.max(0, n) })} />
                        )}
                      </td>
                      <td>
                        <input type="checkbox" className="h-4 w-4 accent-indigo-600" checked={v.active} onChange={(e) => setV(i, { active: e.target.checked })} />
                      </td>
                      <td>
                        {!v.id && f.variants.length > 1 && (
                          <button className="rounded p-1 text-slate-400 hover:text-rose-600" onClick={() => set({ variants: f.variants.filter((_: unknown, k: number) => k !== i) })}>
                            <Trash2 className="h-4 w-4" />
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table></div>
          </div>
          <div className="flex items-center justify-between">
            <Button variant="secondary" size="sm" onClick={() => set({ variants: [...f.variants, blankVariant(f.variants[f.variants.length - 1])] })}>
              <Plus className="h-4 w-4" /> Add variant row
            </Button>
            {id && <Checkbox label="Item is active (inactive items cannot be sold, history is kept)" checked={f.active} onChange={(b) => set({ active: b })} />}
          </div>
          {id && <p className="text-xs text-slate-500">To change stock, use a GRN (purchase), a return, or “Stock count”. Every change is recorded in the item history.</p>}
        </div>
      )}
      {history?.id && <MovementsModal variantId={history.id} title={`${f?.name} ${[history.size, history.color].filter(Boolean).join(' / ')}`} onClose={() => setHistory(null)} />}
    </Modal>
  );
}

const MOVE_LABEL: Record<string, string> = {
  opening: 'Opening stock',
  purchase: 'Purchase (GRN)',
  sale: 'Sale',
  return: 'Customer return',
  adjustment: 'Stock count / adjustment',
  supplier_return: 'Return to supplier',
  sale_void: 'Bill voided',
  purchase_void: 'GRN voided',
};

export function MovementsModal({ variantId, title, onClose }: { variantId: number; title: string; onClose: () => void }) {
  const m = useQuery({ queryKey: ['movements', variantId], queryFn: () => api.get<any[]>('/stock/movements', { variantId }) });
  return (
    <Modal open onClose={onClose} size="lg" title={`Stock history · ${title}`}>
      {m.isLoading ? (
        <Spinner />
      ) : !m.data?.length ? (
        <Empty>No stock movements yet.</Empty>
      ) : (
        <div className="overflow-x-auto"><table className="tbl">
          <thead>
            <tr>
              <th>Date</th>
              <th>Type</th>
              <th>Document</th>
              <th>By</th>
              <th className="text-right">In / Out</th>
              <th className="text-right">Balance</th>
            </tr>
          </thead>
          <tbody>
            {m.data.map((r) => (
              <tr key={r.id}>
                <td className="whitespace-nowrap">{r.at.slice(0, 16)}</td>
                <td>
                  {MOVE_LABEL[r.type] ?? r.type}
                  {r.note && <div className="text-xs text-slate-500">{r.note}</div>}
                </td>
                <td>{r.ref_no}</td>
                <td>{r.user_name}</td>
                <td className={cx('num font-medium', r.qty < 0 ? 'text-rose-600' : 'text-emerald-700')}>
                  {r.qty > 0 ? '+' : ''}
                  {formatQty(r.qty)}
                </td>
                <td className="num">{formatQty(r.balance_after)}</td>
              </tr>
            ))}
          </tbody>
        </table></div>
      )}
    </Modal>
  );
}

function StockCountModal({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [rows, setRows] = useState<{ v: VariantRow; counted: number }[]>([]);
  const [reason, setReason] = useState('Stock count');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const add = (v: VariantRow) =>
    setRows((r) => {
      const i = r.findIndex((x) => x.v.id === v.id);
      if (i >= 0) return r.map((x, k) => (k === i ? { ...x, counted: x.counted + 1 } : x)); // scanning again counts one more
      return [{ v, counted: 1 }, ...r];
    });
  const save = async () => {
    setErr('');
    setBusy(true);
    try {
      const r = await api.post('/stock/adjust', { items: rows.map((x) => ({ variantId: x.v.id, countedQty: x.counted })), reason });
      toast('success', `Stock updated for ${r.changed} item(s)`);
      qc.invalidateQueries({ queryKey: ['products'] });
      onClose();
    } catch (e) {
      setErr(errMsg(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title="Stock count"
      footer={
        <>
          <Button variant="secondary" onClick={() => downloadCsv('stock-count.csv', rows.map((x) => ({ sku: x.v.sku, item: variantLabel(x.v), system: x.v.stock_qty, counted: x.counted, difference: x.counted - x.v.stock_qty })))} disabled={!rows.length}>
            Export
          </Button>
          <Button onClick={save} loading={busy} disabled={!rows.length || !reason.trim()}>
            Save counts
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <p className="text-sm text-slate-600">Scan each piece on the shelf (each scan adds 1), or type the counted quantity. Saving sets the system stock to the counted quantity and records the difference.</p>
        <ErrorBox error={err || null} />
        <ItemPicker onPick={add} includeInactive />
        <Field label="Reason">
          <Input value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
        {rows.length > 0 && (
          <div className="overflow-x-auto"><table className="tbl">
            <thead>
              <tr>
                <th>Item</th>
                <th className="text-right">System</th>
                <th className="w-28 text-right">Counted</th>
                <th className="text-right">Difference</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.map((x, i) => (
                <tr key={x.v.id}>
                  <td>
                    {variantLabel(x.v)} <span className="text-xs text-slate-500">{x.v.sku}</span>
                  </td>
                  <td className="num">{formatQty(x.v.stock_qty)}</td>
                  <td>
                    <NumberInput className="px-2 py-1" value={x.counted} onChange={(n) => setRows((r) => r.map((y, k) => (k === i ? { ...y, counted: Math.max(0, n) } : y)))} />
                  </td>
                  <td className={cx('num font-semibold', x.counted - x.v.stock_qty < 0 ? 'text-rose-600' : 'text-emerald-700')}>{formatQty(x.counted - x.v.stock_qty)}</td>
                  <td>
                    <button className="p-1 text-slate-400 hover:text-rose-600" onClick={() => setRows((r) => r.filter((_, k) => k !== i))}>
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table></div>
        )}
      </div>
    </Modal>
  );
}
