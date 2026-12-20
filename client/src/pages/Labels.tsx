import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Printer, Trash2 } from 'lucide-react';
import { api } from '../lib/api.ts';
import { useSettings } from '../lib/auth.tsx';
import { formatMoney, formatQty } from '../lib/format.ts';
import { printLabels, type LabelJob } from '../lib/print.ts';
import { Page } from '../components/Layout.tsx';
import { ItemPicker, type VariantRow } from '../components/ItemPicker.tsx';
import { Button, Card, Empty, NumberInput, PageHeader, Select, useToast } from '../components/ui.tsx';

type Row = { v: Pick<VariantRow, 'id' | 'sku' | 'barcode' | 'name' | 'size' | 'color' | 'sell_price' | 'stock_qty'>; qty: number };

export function LabelsPage() {
  const toast = useToast();
  const { data: settings } = useSettings();
  const [sp] = useSearchParams();
  const [rows, setRows] = useState<Row[]>([]);
  const [layout, setLayout] = useState<LabelJob['layout']>('sheet');

  // Pre-fill from an item (?product=) or a GRN (?purchase=)
  useEffect(() => {
    const pid = sp.get('product');
    const grn = sp.get('purchase');
    if (pid)
      api.get(`/products/${pid}`).then((p) =>
        setRows(p.variants.filter((v: any) => v.active).map((v: any) => ({ v: { ...v, name: p.name }, qty: Math.max(1, Math.floor(v.stock_qty)) }))),
      );
    if (grn) api.get(`/purchases/${grn}`).then((p) => setRows(p.items.map((it: any) => ({ v: { ...it, id: it.variant_id, sell_price: it.sell_price ?? 0 }, qty: Math.floor(it.qty) }))));
  }, [sp]);

  const add = (v: VariantRow) =>
    setRows((r) => {
      const i = r.findIndex((x) => x.v.id === v.id);
      if (i >= 0) return r.map((x, k) => (k === i ? { ...x, qty: x.qty + 1 } : x));
      return [...r, { v, qty: 1 }];
    });

  const total = rows.reduce((a, r) => a + Math.max(0, Math.floor(r.qty)), 0);
  const print = async () => {
    // fetch current prices (GRN rows don't carry the selling price)
    const items = await Promise.all(
      rows.map(async (r) => {
        let price = r.v.sell_price;
        if (!price) {
          try {
            price = (await api.get('/variants/lookup', { code: r.v.sku })).sell_price;
          } catch {
            price = 0;
          }
        }
        return { sku: r.v.sku, barcode: r.v.barcode || r.v.sku, name: r.v.name, variant: [r.v.size, r.v.color].filter(Boolean).join(' / '), price, qty: r.qty };
      }),
    );
    printLabels({ items, layout });
    toast('info', `Printing ${total} labels`);
  };

  return (
    <Page>
      <PageHeader
        title="Barcode labels"
        subtitle={`A4 sheet: ${settings?.label_columns} × ${settings?.label_rows} per page (change in Settings) · Roll: 50 × 30 mm`}
        actions={
          <>
            <Select value={layout} onChange={(e) => setLayout(e.target.value as LabelJob['layout'])}>
              <option value="sheet">A4 label sheet</option>
              <option value="roll">Label printer roll</option>
            </Select>
            <Button onClick={print} disabled={!total}>
              <Printer className="h-4 w-4" /> Print {total} labels
            </Button>
          </>
        }
      />
      <Card>
        <div className="border-b border-slate-100 p-4">
          <ItemPicker onPick={add} placeholder="Scan or search items to add labels" />
        </div>
        {!rows.length ? (
          <Empty>Add items above, or open “Print labels” from an item or a GRN.</Empty>
        ) : (
          <div className="overflow-x-auto"><table className="tbl">
            <thead>
              <tr>
                <th>Item</th>
                <th>Barcode</th>
                <th className="text-right">Price</th>
                <th className="text-right">In stock</th>
                <th className="w-32 text-right">Labels</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={r.v.id}>
                  <td>
                    {r.v.name} <span className="text-slate-500">{[r.v.size, r.v.color].filter(Boolean).join(' / ')}</span>
                  </td>
                  <td>{r.v.barcode || r.v.sku}</td>
                  <td className="num">{r.v.sell_price ? formatMoney(r.v.sell_price) : ''}</td>
                  <td className="num">{formatQty(r.v.stock_qty ?? 0)}</td>
                  <td>
                    <NumberInput allowDecimal={false} className="px-2 py-1" value={r.qty} onChange={(n) => setRows((x) => x.map((y, k) => (k === i ? { ...y, qty: Math.max(0, n) } : y)))} />
                  </td>
                  <td>
                    <button className="p-1 text-slate-400 hover:text-rose-600" onClick={() => setRows((x) => x.filter((_, k) => k !== i))}>
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table></div>
        )}
      </Card>
    </Page>
  );
}
