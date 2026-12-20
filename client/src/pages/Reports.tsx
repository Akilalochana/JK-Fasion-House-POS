import { useState, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Printer, Download } from 'lucide-react';
import { api, errMsg } from '../lib/api.ts';
import { useSettings } from '../lib/auth.tsx';
import { formatMoney, formatQty, todayStr, monthStart, daysAgo, downloadCsv, METHOD_LABEL } from '../lib/format.ts';
import { Page } from '../components/Layout.tsx';
import { Badge, Button, Card, Empty, Field, Input, Select, Spinner, Stat, Tabs, useToast, cx } from '../components/ui.tsx';

type Tab = 'sales' | 'pl' | 'stock' | 'slow' | 'receivables' | 'payables' | 'cheques' | 'purchases';

export function ReportsPage() {
  const [tab, setTab] = useState<Tab>('sales');
  const [from, setFrom] = useState(monthStart());
  const [to, setTo] = useState(todayStr());
  const { data: settings } = useSettings();
  const ranged = ['sales', 'pl', 'purchases'].includes(tab);
  return (
    <Page>
      <div className="hidden print:block">
        <div className="text-lg font-bold">{settings?.shop_name}</div>
        <div className="mb-2 text-sm">{ranged ? `${from} to ${to}` : `As at ${todayStr()}`}</div>
      </div>
      <div className="no-print mb-2 flex flex-wrap items-end justify-between gap-3">
        <h1 className="text-xl font-bold">Reports</h1>
        {ranged && (
          <div className="flex flex-wrap items-end gap-2">
            {[
              ['Today', todayStr(), todayStr()],
              ['Yesterday', daysAgo(1), daysAgo(1)],
              ['Last 7 days', daysAgo(6), todayStr()],
              ['This month', monthStart(), todayStr()],
            ].map(([l, f, t]) => (
              <Button key={l} variant="ghost" size="sm" onClick={() => (setFrom(f!), setTo(t!))}>
                {l}
              </Button>
            ))}
            <Field label="From">
              <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
            </Field>
            <Field label="To">
              <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
            </Field>
          </div>
        )}
      </div>
      <Tabs
        value={tab}
        onChange={setTab}
        tabs={[
          { id: 'sales', label: 'Sales' },
          { id: 'pl', label: 'Profit & loss' },
          { id: 'stock', label: 'Stock' },
          { id: 'slow', label: 'Slow moving' },
          { id: 'receivables', label: 'Customers owe' },
          { id: 'payables', label: 'We owe' },
          { id: 'cheques', label: 'Cheques' },
          { id: 'purchases', label: 'Purchases' },
        ]}
      />
      {tab === 'sales' && <SalesReport from={from} to={to} />}
      {tab === 'pl' && <ProfitLoss from={from} to={to} />}
      {tab === 'stock' && <StockReport />}
      {tab === 'slow' && <SlowMoving />}
      {tab === 'receivables' && <SimpleList url="/reports/receivables" title="Customers who owe the shop" cols={[['name', 'Customer'], ['phone', 'Phone'], ['last_payment', 'Last payment'], ['credit_limit', 'Limit', 'money'], ['balance', 'Balance', 'money']]} />}
      {tab === 'payables' && <SimpleList url="/reports/payables" title="Suppliers the shop owes" cols={[['name', 'Supplier'], ['phone', 'Phone'], ['credit_days', 'Credit days'], ['last_payment', 'Last payment'], ['balance', 'Balance', 'money']]} />}
      {tab === 'cheques' && <Cheques />}
      {tab === 'purchases' && <PurchasesReport from={from} to={to} />}
    </Page>
  );
}

function Actions({ onCsv }: { onCsv?: () => void }) {
  return (
    <>
      {onCsv && (
        <Button variant="secondary" size="sm" onClick={onCsv}>
          <Download className="h-4 w-4" /> CSV
        </Button>
      )}
      <Button variant="secondary" size="sm" onClick={() => window.print()}>
        <Printer className="h-4 w-4" /> Print
      </Button>
    </>
  );
}

const GROUPS: [string, string][] = [
  ['day', 'Day'],
  ['month', 'Month'],
  ['item', 'Item (size/colour)'],
  ['product', 'Product'],
  ['category', 'Category'],
  ['brand', 'Brand'],
  ['supplier', 'Supplier'],
  ['size', 'Size'],
  ['color', 'Colour'],
  ['cashier', 'Cashier'],
  ['customer', 'Customer'],
  ['hour', 'Hour of day'],
  ['weekday', 'Day of week'],
];

function SalesReport({ from, to }: { from: string; to: string }) {
  const [groupBy, setGroupBy] = useState('day');
  const r = useQuery({ queryKey: ['rep-sales', from, to, groupBy], queryFn: () => api.get('/reports/sales', { from, to, groupBy }) });
  if (r.isLoading || !r.data) return <Spinner />;
  const { rows, totals, byMethod, voids } = r.data;
  const sum = (k: string) => rows.reduce((a: number, x: any) => a + (x[k] ?? 0), 0);
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 @3xl:grid-cols-3 @5xl:grid-cols-5">
        <Stat label="Net sales" value={formatMoney(totals.net)} tone="indigo" sub={`${totals.bills} bills`} />
        <Stat label="Gross profit" value={formatMoney(sum('profit'))} tone="green" sub={sum('net') ? `${((sum('profit') / sum('net')) * 100).toFixed(1)}% margin` : ''} />
        <Stat label="Discounts" value={formatMoney(totals.discounts)} />
        <Stat label="Refunds" value={formatMoney(totals.refunds)} />
        <Stat label="Voided bills" value={voids.n} sub={formatMoney(voids.amount)} tone={voids.n ? 'red' : 'slate'} />
      </div>
      <Card title="By payment method">
        <div className="flex flex-wrap gap-6 p-4 text-sm">
          {byMethod.map((m: any) => (
            <div key={m.method}>
              <span className="text-slate-500">{METHOD_LABEL[m.method]}: </span>
              <b className="tabular-nums">{formatMoney(m.amount)}</b>
            </div>
          ))}
          {totals.on_account !== 0 && (
            <div>
              <span className="text-slate-500">On credit: </span>
              <b>{formatMoney(totals.on_account)}</b>
            </div>
          )}
        </div>
      </Card>
      <Card
        title={
          <span className="flex items-center gap-2">
            Sales by
            <Select className="no-print w-48 py-1" value={groupBy} onChange={(e) => setGroupBy(e.target.value)}>
              {GROUPS.map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </Select>
            <span className="hidden print:inline">{GROUPS.find((g) => g[0] === groupBy)?.[1]}</span>
          </span>
        }
        actions={<Actions onCsv={() => downloadCsv(`sales-by-${groupBy}-${from}-${to}.csv`, rows.map((x: any) => ({ [groupBy]: x.label, sold: x.qty_sold, returned: x.qty_returned, bills: x.bills, net: x.net / 100, cost: x.cost / 100, profit: x.profit / 100 })))} />}
      >
        {!rows.length ? (
          <Empty>No sales in this period.</Empty>
        ) : (
          <div className="overflow-x-auto"><table className="tbl">
            <thead>
              <tr>
                <th>{GROUPS.find((g) => g[0] === groupBy)?.[1]}</th>
                <th className="text-right">Qty sold</th>
                <th className="text-right">Returned</th>
                <th className="text-right">Bills</th>
                <th className="text-right">Net sales</th>
                <th className="text-right">Cost</th>
                <th className="text-right">Profit</th>
                <th className="text-right">Margin</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((x: any) => (
                <tr key={String(x.key)}>
                  <td>{x.label}</td>
                  <td className="num">{formatQty(x.qty_sold)}</td>
                  <td className="num">{x.qty_returned ? formatQty(x.qty_returned) : ''}</td>
                  <td className="num">{x.bills}</td>
                  <td className="num font-medium">{formatMoney(x.net)}</td>
                  <td className="num">{formatMoney(x.cost)}</td>
                  <td className={cx('num', x.profit < 0 && 'text-rose-600')}>{formatMoney(x.profit)}</td>
                  <td className="num text-slate-500">{x.net ? `${((x.profit / x.net) * 100).toFixed(0)}%` : ''}</td>
                </tr>
              ))}
              <tr className="font-bold">
                <td>Total</td>
                <td className="num">{formatQty(sum('qty_sold'))}</td>
                <td className="num">{formatQty(sum('qty_returned'))}</td>
                <td />
                <td className="num">{formatMoney(sum('net'))}</td>
                <td className="num">{formatMoney(sum('cost'))}</td>
                <td className="num">{formatMoney(sum('profit'))}</td>
                <td />
              </tr>
            </tbody>
          </table></div>
        )}
      </Card>
    </div>
  );
}

function ProfitLoss({ from, to }: { from: string; to: string }) {
  const r = useQuery({ queryKey: ['rep-pl', from, to], queryFn: () => api.get('/reports/profit-loss', { from, to }) });
  if (r.isLoading || !r.data) return <Spinner />;
  const d = r.data;
  const line = (l: ReactNode, v: number, bold?: boolean, indent?: boolean) => (
    <div className={cx('flex justify-between gap-4 py-1', bold && 'border-t border-slate-200 font-bold', indent && 'pl-6 text-slate-600')}>
      <span className="min-w-0">{l}</span>
      <span className={cx('shrink-0 tabular-nums', v < 0 && 'text-rose-600')}>{formatMoney(v)}</span>
    </div>
  );
  return (
    <Card title={`Profit & loss · ${from} to ${to}`} actions={<Actions />} className="max-w-2xl">
      <div className="p-5 text-sm">
        {line('Net sales', d.revenue)}
        {line('Cost of goods sold', -d.cost, false, true)}
        {line('Gross profit', d.gross, true)}
        <div className="mt-3 font-semibold">Expenses</div>
        {d.expenses.length === 0 && <div className="pl-6 text-slate-500">No expenses recorded</div>}
        {d.expenses.map((e: any) => line(e.category, -e.amount, false, true))}
        {line('Stock count differences (at cost)', d.stockAdjustments, false, true)}
        {line('Net profit', d.net, true)}
      </div>
    </Card>
  );
}

function StockReport() {
  const [only, setOnly] = useState('all');
  const cats = useQuery({ queryKey: ['categories'], queryFn: () => api.get<any[]>('/categories') });
  const [category, setCategory] = useState('');
  const r = useQuery({ queryKey: ['rep-stock', only, category], queryFn: () => api.get('/reports/stock', { only, category_id: category }) });
  return (
    <Card
      title={
        <span className="no-print flex gap-2">
          <Select className="w-40 py-1" value={only} onChange={(e) => setOnly(e.target.value)}>
            <option value="all">All items</option>
            <option value="in">In stock</option>
            <option value="low">Low stock / reorder</option>
            <option value="out">Out of stock</option>
          </Select>
          <Select className="w-44 py-1" value={category} onChange={(e) => setCategory(e.target.value)}>
            <option value="">All categories</option>
            {cats.data?.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Select>
        </span>
      }
      actions={
        r.data && (
          <Actions
            onCsv={() =>
              downloadCsv(
                'stock.csv',
                r.data.rows.map((x: any) => ({ sku: x.sku, item: x.name, size: x.size, colour: x.color, category: x.category, stock: x.stock_qty, reorder: x.reorder_level, cost: x.cost_price / 100, price: x.sell_price / 100, value_cost: x.value_cost / 100, last_sold: x.last_sold })),
              )
            }
          />
        )
      }
    >
      {r.isLoading || !r.data ? (
        <Spinner />
      ) : (
        <>
          <div className="grid grid-cols-1 gap-3 p-4 @2xl:grid-cols-3">
            <Stat label="Pieces in stock" value={formatQty(r.data.totals.qty)} />
            <Stat label="Value at cost" value={formatMoney(r.data.totals.cost)} tone="indigo" />
            <Stat label="Value at selling price" value={formatMoney(r.data.totals.retail)} tone="green" />
          </div>
          <div className="overflow-x-auto"><table className="tbl">
            <thead>
              <tr>
                <th>SKU</th>
                <th>Item</th>
                <th>Category</th>
                <th className="text-right">Stock</th>
                <th className="text-right">Reorder at</th>
                <th className="text-right">Cost</th>
                <th className="text-right">Price</th>
                <th className="text-right">Value (cost)</th>
                <th>Last sold</th>
              </tr>
            </thead>
            <tbody>
              {r.data.rows.map((x: any) => (
                <tr key={x.id}>
                  <td>{x.sku}</td>
                  <td>
                    {x.name} <span className="text-slate-500">{[x.size, x.color].filter(Boolean).join(' / ')}</span>
                  </td>
                  <td>{x.category}</td>
                  <td className={cx('num font-medium', x.stock_qty <= 0 ? 'text-rose-600' : x.stock_qty <= x.reorder_level ? 'text-amber-600' : '')}>{formatQty(x.stock_qty)}</td>
                  <td className="num">{x.reorder_level || ''}</td>
                  <td className="num">{formatMoney(x.cost_price)}</td>
                  <td className="num">{formatMoney(x.sell_price)}</td>
                  <td className="num">{formatMoney(x.value_cost)}</td>
                  <td className="text-xs">{x.last_sold?.slice(0, 10)}</td>
                </tr>
              ))}
            </tbody>
          </table></div>
        </>
      )}
    </Card>
  );
}

function SlowMoving() {
  const [days, setDays] = useState('60');
  const r = useQuery({ queryKey: ['rep-slow', days], queryFn: () => api.get<any[]>('/reports/slow-moving', { days }) });
  const value = (r.data ?? []).reduce((a, x) => a + x.value_cost, 0);
  return (
    <Card
      title={
        <span className="flex items-center gap-2">
          Items in stock not sold for
          <Select className="no-print w-28 py-1" value={days} onChange={(e) => setDays(e.target.value)}>
            {['30', '60', '90', '180', '365'].map((d) => (
              <option key={d} value={d}>
                {d} days
              </option>
            ))}
          </Select>
          <Badge color="amber">{formatMoney(value)} at cost</Badge>
        </span>
      }
      actions={r.data && <Actions onCsv={() => downloadCsv('slow-moving.csv', r.data!.map((x) => ({ sku: x.sku, item: x.name, size: x.size, colour: x.color, stock: x.stock_qty, value_cost: x.value_cost / 100, last_sold: x.last_sold })))} />}
    >
      {r.isLoading ? (
        <Spinner />
      ) : !r.data?.length ? (
        <Empty>Nothing slow-moving. 🎉</Empty>
      ) : (
        <div className="overflow-x-auto"><table className="tbl">
          <thead>
            <tr>
              <th>SKU</th>
              <th>Item</th>
              <th className="text-right">Stock</th>
              <th className="text-right">Price</th>
              <th className="text-right">Value (cost)</th>
              <th>Last sold</th>
            </tr>
          </thead>
          <tbody>
            {r.data.map((x) => (
              <tr key={x.id}>
                <td>{x.sku}</td>
                <td>
                  {x.name} <span className="text-slate-500">{[x.size, x.color].filter(Boolean).join(' / ')}</span>
                </td>
                <td className="num">{formatQty(x.stock_qty)}</td>
                <td className="num">{formatMoney(x.sell_price)}</td>
                <td className="num">{formatMoney(x.value_cost)}</td>
                <td>{x.last_sold?.slice(0, 10) ?? <span className="text-slate-400">never</span>}</td>
              </tr>
            ))}
          </tbody>
        </table></div>
      )}
    </Card>
  );
}

function SimpleList({ url, title, cols }: { url: string; title: string; cols: [string, string, string?][] }) {
  const r = useQuery({ queryKey: ['rep', url], queryFn: () => api.get<any[]>(url) });
  const total = (r.data ?? []).reduce((a, x) => a + (x.balance ?? 0), 0);
  return (
    <Card
      title={
        <span>
          {title} · <span className="tabular-nums">Rs. {formatMoney(total)}</span>
        </span>
      }
      actions={r.data && <Actions onCsv={() => downloadCsv('report.csv', r.data!.map((x) => Object.fromEntries(cols.map(([k, l, t]) => [l, t === 'money' ? (x[k] ?? 0) / 100 : x[k]]))))} />}
    >
      {r.isLoading ? (
        <Spinner />
      ) : !r.data?.length ? (
        <Empty>Nothing outstanding.</Empty>
      ) : (
        <div className="overflow-x-auto"><table className="tbl">
          <thead>
            <tr>
              {cols.map(([k, l, t]) => (
                <th key={k} className={t === 'money' ? 'text-right' : ''}>
                  {l}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {r.data.map((x, i) => (
              <tr key={i}>
                {cols.map(([k, , t]) => (
                  <td key={k} className={t === 'money' ? 'num' : ''}>
                    {t === 'money' ? formatMoney(x[k] ?? 0) : k === 'last_payment' ? x[k]?.slice(0, 10) : x[k]}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table></div>
      )}
    </Card>
  );
}

function Cheques() {
  const qc = useQueryClient();
  const toast = useToast();
  const [status, setStatus] = useState('pending');
  const r = useQuery({ queryKey: ['rep-cheques', status], queryFn: () => api.get('/reports/cheques', { status }) });
  const setChequeStatus = async (id: number, s: string) => {
    try {
      await api.post(`/supplier-payments/${id}/cheque-status`, { status: s });
      qc.invalidateQueries({ queryKey: ['rep-cheques'] });
      toast('success', `Cheque marked ${s}`);
    } catch (e) {
      toast('error', errMsg(e));
    }
  };
  if (r.isLoading || !r.data) return <Spinner />;
  return (
    <div className="space-y-4">
      <Card
        title={
          <span className="flex items-center gap-2">
            Cheques we issued
            <Select className="no-print w-32 py-1" value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="pending">Pending</option>
              <option value="cleared">Cleared</option>
              <option value="bounced">Bounced</option>
              <option value="all">All</option>
            </Select>
          </span>
        }
        actions={<Actions />}
      >
        {!r.data.issued.length ? (
          <Empty>No cheques.</Empty>
        ) : (
          <div className="overflow-x-auto"><table className="tbl">
            <thead>
              <tr>
                <th>Cheque date</th>
                <th>Supplier</th>
                <th>Cheque no.</th>
                <th>Bank</th>
                <th className="text-right">Amount</th>
                <th>Status</th>
                <th className="no-print" />
              </tr>
            </thead>
            <tbody>
              {r.data.issued.map((c: any) => (
                <tr key={c.id}>
                  <td className={cx(c.cheque_status === 'pending' && c.cheque_date <= todayStr() && 'font-semibold text-rose-600')}>{c.cheque_date}</td>
                  <td>{c.party}</td>
                  <td>{c.reference}</td>
                  <td>{c.bank}</td>
                  <td className="num">{formatMoney(c.amount)}</td>
                  <td>
                    <Badge color={c.cheque_status === 'cleared' ? 'green' : c.cheque_status === 'bounced' ? 'red' : 'amber'}>{c.cheque_status}</Badge>
                  </td>
                  <td className="no-print text-right">
                    {c.cheque_status !== 'cleared' && (
                      <Button size="sm" variant="ghost" onClick={() => setChequeStatus(c.id, 'cleared')}>
                        Cleared
                      </Button>
                    )}
                    {c.cheque_status !== 'bounced' && (
                      <Button size="sm" variant="ghost" onClick={() => setChequeStatus(c.id, 'bounced')}>
                        Bounced
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table></div>
        )}
      </Card>
      <Card title="Cheques received from customers">
        {!r.data.received.length ? (
          <Empty>No customer cheques.</Empty>
        ) : (
          <div className="overflow-x-auto"><table className="tbl">
            <thead>
              <tr>
                <th>Cheque date</th>
                <th>Customer</th>
                <th>Cheque no.</th>
                <th>Bank</th>
                <th className="text-right">Amount</th>
              </tr>
            </thead>
            <tbody>
              {r.data.received.map((c: any) => (
                <tr key={c.id}>
                  <td>{c.cheque_date}</td>
                  <td>{c.party}</td>
                  <td>{c.reference}</td>
                  <td>{c.bank}</td>
                  <td className="num">{formatMoney(c.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table></div>
        )}
      </Card>
    </div>
  );
}

function PurchasesReport({ from, to }: { from: string; to: string }) {
  const [groupBy, setGroupBy] = useState('supplier');
  const r = useQuery({ queryKey: ['rep-pur', from, to, groupBy], queryFn: () => api.get<any[]>('/reports/purchases', { from, to, groupBy }) });
  const total = (r.data ?? []).reduce((a, x) => a + x.amount, 0);
  return (
    <Card
      title={
        <span className="flex items-center gap-2">
          Purchases by
          <Select className="no-print w-32 py-1" value={groupBy} onChange={(e) => setGroupBy(e.target.value)}>
            <option value="supplier">Supplier</option>
            <option value="item">Item</option>
            <option value="day">Day</option>
          </Select>
          <span className="tabular-nums">· Rs. {formatMoney(total)}</span>
        </span>
      }
      actions={r.data && <Actions onCsv={() => downloadCsv('purchases.csv', r.data!.map((x) => ({ [groupBy]: x.label, grns: x.grns, qty: x.qty, amount: x.amount / 100 })))} />}
    >
      {r.isLoading ? (
        <Spinner />
      ) : !r.data?.length ? (
        <Empty>No purchases in this period.</Empty>
      ) : (
        <div className="overflow-x-auto"><table className="tbl">
          <thead>
            <tr>
              <th>{groupBy}</th>
              <th className="text-right">GRNs</th>
              <th className="text-right">Qty</th>
              <th className="text-right">Amount</th>
            </tr>
          </thead>
          <tbody>
            {r.data.map((x) => (
              <tr key={String(x.key)}>
                <td>{x.label}</td>
                <td className="num">{x.grns}</td>
                <td className="num">{formatQty(x.qty)}</td>
                <td className="num font-medium">{formatMoney(x.amount)}</td>
              </tr>
            ))}
          </tbody>
        </table></div>
      )}
    </Card>
  );
}
