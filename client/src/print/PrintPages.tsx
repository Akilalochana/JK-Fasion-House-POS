import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import JsBarcode from 'jsbarcode';
import { api } from '../lib/api.ts';
import { formatMoney, formatQty, METHOD_LABEL } from '../lib/format.ts';
import type { LabelJob } from '../lib/print.ts';

/** Loads data, then prints automatically when opened with ?autoprint=1 (inside the hidden print iframe). */
function usePrintData<T>(load: () => Promise<T>, deps: unknown[]) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState('');
  const [sp] = useSearchParams();
  useEffect(() => {
    load().then(setData, (e) => setError(String(e?.message ?? e)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  useEffect(() => {
    if (data && sp.get('autoprint')) setTimeout(() => window.print(), 300);
  }, [data, sp]);
  return { data, error };
}

function PageStyle({ css }: { css: string }) {
  return <style>{css}</style>;
}

const RECEIPT_CSS = `
@page { size: 80mm auto; margin: 0; }
html, body, #root { background: white !important; height: auto; }
.receipt { width: 72mm; margin: 0 auto; padding: 3mm 0 6mm; font-family: 'SF Mono', Consolas, 'Courier New', 'Iskoola Pota', 'Noto Sans Sinhala', monospace; font-size: 11px; color: #000; }
.receipt .c { text-align: center; }
.receipt .r { text-align: right; }
.receipt hr { border: 0; border-top: 1px dashed #000; margin: 4px 0; }
.receipt table { width: 100%; border-collapse: collapse; }
.receipt td { padding: 1px 0; vertical-align: top; }
.receipt .big { font-size: 15px; font-weight: 700; }
.receipt .shop { font-size: 16px; font-weight: 700; }
.receipt .credit { text-align: center; font-size: 7px; font-weight: 400; margin-top: 6px; }
`;

function Receipt({ children }: { children: ReactNode }) {
  return (
    <>
      <PageStyle css={RECEIPT_CSS} />
      <div className="receipt">
        {children}
        <div className="credit">Software by itative.com</div>
      </div>
    </>
  );
}

function ShopHeader({ s }: { s: Record<string, string> }) {
  return (
    <div className="c">
      <div className="shop">{s.shop_name}</div>
      {s.shop_address && <div>{s.shop_address}</div>}
      {s.shop_phone && <div>Tel: {s.shop_phone}</div>}
    </div>
  );
}

function Barcode({ value, height = 40, width = 1.6, fontSize = 12, displayValue = true }: { value: string; height?: number; width?: number; fontSize?: number; displayValue?: boolean }) {
  const ref = useRef<SVGSVGElement>(null);
  useEffect(() => {
    if (!ref.current) return;
    try {
      JsBarcode(ref.current, value, { format: 'CODE128', height, width, fontSize, margin: 0, displayValue });
    } catch {
      /* invalid code */
    }
  }, [value, height, width, fontSize, displayValue]);
  return <svg ref={ref} />;
}

export function PrintReceipt() {
  const { id } = useParams();
  const { data, error } = usePrintData(() => Promise.all([api.get(`/sales/${id}`), api.get('/settings')]), [id]);
  if (error) return <p>{error}</p>;
  if (!data) return null;
  const [sale, s] = data;
  const showSi = s.receipt_show_sinhala === '1';
  const pieces = sale.items.filter((i: any) => i.qty > 0).reduce((a: number, i: any) => a + i.qty, 0);
  return (
    <Receipt>
      <ShopHeader s={s} />
      <hr />
      <table>
        <tbody>
          <tr>
            <td>Bill: {sale.invoice_no}</td>
            <td className="r">{sale.at.slice(0, 16)}</td>
          </tr>
          <tr>
            <td>Cashier: {sale.cashier}</td>
            <td className="r">{sale.counter}</td>
          </tr>
          {sale.customer_name && (
            <tr>
              <td colSpan={2}>Customer: {sale.customer_name}</td>
            </tr>
          )}
        </tbody>
      </table>
      {sale.status === 'void' && <div className="c big">*** VOID ***</div>}
      <hr />
      <table>
        <tbody>
          {sale.items.map((it: any) => (
            <tr key={it.id}>
              <td colSpan={3}>
                <div>
                  {it.qty < 0 ? 'RETURN: ' : ''}
                  {showSi && it.name_si ? it.name_si : it.description}
                </div>
                <table>
                  <tbody>
                    <tr>
                      <td style={{ width: '50%' }}>
                        {formatQty(it.qty)} x {formatMoney(it.unit_price)}
                      </td>
                      <td className="r">{it.discount ? `-${formatMoney(it.discount)}` : ''}</td>
                      <td className="r" style={{ width: '32%' }}>
                        {formatMoney(it.line_total)}
                      </td>
                    </tr>
                  </tbody>
                </table>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <hr />
      <table>
        <tbody>
          {sale.bill_discount > 0 && (
            <>
              <tr>
                <td>Subtotal</td>
                <td className="r">{formatMoney(sale.subtotal)}</td>
              </tr>
              <tr>
                <td>Discount</td>
                <td className="r">-{formatMoney(sale.bill_discount)}</td>
              </tr>
            </>
          )}
          <tr className="big">
            <td>{sale.total < 0 ? 'REFUND' : 'TOTAL'}</td>
            <td className="r">{formatMoney(Math.abs(sale.total))}</td>
          </tr>
          {sale.payments.map((p: any) => (
            <tr key={p.id}>
              <td>
                {METHOD_LABEL[p.method]}
                {p.reference && p.reference !== 'refund' ? ` (${p.reference})` : ''}
              </td>
              <td className="r">{formatMoney(p.method === 'cash' && sale.change_due ? p.amount + sale.change_due : p.amount)}</td>
            </tr>
          ))}
          {sale.change_due > 0 && (
            <tr className="big">
              <td>Change</td>
              <td className="r">{formatMoney(sale.change_due)}</td>
            </tr>
          )}
          {sale.on_account !== 0 && (
            <tr>
              <td>{sale.on_account > 0 ? 'On credit' : 'Credited to account'}</td>
              <td className="r">{formatMoney(Math.abs(sale.on_account))}</td>
            </tr>
          )}
          {sale.customerBalanceNow != null && sale.customerBalanceNow !== 0 && (
            <tr>
              <td>Account balance</td>
              <td className="r">{formatMoney(sale.customerBalanceNow)}</td>
            </tr>
          )}
        </tbody>
      </table>
      <hr />
      <div>Items: {sale.items.length} · Pieces: {formatQty(pieces)}</div>
      {(sale.line_discount + sale.bill_discount) > 0 && <div>You saved: Rs. {formatMoney(sale.line_discount + sale.bill_discount)}</div>}
      {sale.creditNotes?.map((cn: any) => (
        <div key={cn.id} style={{ border: '1px solid #000', padding: 4, margin: '6px 0' }} className="c">
          <div className="big">CREDIT NOTE</div>
          <div>Value: Rs. {formatMoney(cn.amount)}</div>
          <Barcode value={cn.code} height={35} />
          <div>Bring this slip to use it on your next purchase.</div>
        </div>
      ))}
      <div className="c" style={{ marginTop: 6 }}>
        <Barcode value={sale.invoice_no} height={30} width={1.3} fontSize={10} />
      </div>
      {s.receipt_footer && <div className="c" style={{ marginTop: 4, whiteSpace: 'pre-line' }}>{s.receipt_footer}</div>}
      <div className="c" style={{ fontSize: 9, marginTop: 4 }}>
        Exchange within {s.return_days_limit} days with this receipt
      </div>
    </Receipt>
  );
}

export function PrintShift() {
  const { id } = useParams();
  const { data, error } = usePrintData(() => Promise.all([api.get(`/shifts/${id}`), api.get('/settings')]), [id]);
  if (error) return <p>{error}</p>;
  if (!data) return null;
  const [z, s] = data;
  const sh = z.shift;
  const denoms: Record<string, number> = sh.denominations ? JSON.parse(sh.denominations) : {};
  return (
    <Receipt>
      <ShopHeader s={s} />
      <hr />
      <div className="c big">{sh.status === 'closed' ? 'DAY END (Z) REPORT' : 'SHIFT (X) REPORT'}</div>
      <table>
        <tbody>
          <Tr l="Counter" r={sh.counter} />
          <Tr l="Opened" r={`${sh.opened_at.slice(0, 16)} ${sh.opened_by_name}`} />
          {sh.closed_at && <Tr l="Closed" r={`${sh.closed_at.slice(0, 16)} ${sh.closed_by_name}`} />}
        </tbody>
      </table>
      <hr />
      <table>
        <tbody>
          <Tr l="Bills" r={z.sales.bills} />
          <Tr l="Gross sales" r={formatMoney(z.sales.gross_sales)} />
          <Tr l="Refunds" r={`-${formatMoney(z.sales.refunds)}`} />
          <Tr l="Discounts given" r={formatMoney(z.sales.discounts)} />
          <Tr l="NET SALES" r={formatMoney(z.sales.net_sales)} bold />
          {z.voids.n > 0 && <Tr l={`Voided bills (${z.voids.n})`} r={formatMoney(z.voids.amount)} />}
        </tbody>
      </table>
      <hr />
      <div>Payments</div>
      <table>
        <tbody>
          {z.byMethod.map((m: any) => (
            <Tr key={m.method} l={METHOD_LABEL[m.method] ?? m.method} r={formatMoney(m.amount)} />
          ))}
          {z.sales.on_account !== 0 && <Tr l="On credit" r={formatMoney(z.sales.on_account)} />}
          {z.customerPayments.map((m: any) => (
            <Tr key={'c' + m.method} l={`Credit received (${METHOD_LABEL[m.method]})`} r={formatMoney(m.amount)} />
          ))}
        </tbody>
      </table>
      <hr />
      <div>Cash drawer</div>
      <table>
        <tbody>
          <Tr l="Opening cash" r={formatMoney(sh.opening_float)} />
          <Tr l="+ Cash sales" r={formatMoney(z.cashSales)} />
          <Tr l="+ Credit received" r={formatMoney(z.cashReceipts)} />
          <Tr l="- Expenses" r={formatMoney(z.expensesCash)} />
          <Tr l="- Supplier payments" r={formatMoney(z.supplierCash)} />
          <Tr l="EXPECTED CASH" r={formatMoney(z.expectedCash)} bold />
          {sh.counted_cash != null && (
            <>
              <Tr l="COUNTED CASH" r={formatMoney(sh.counted_cash)} bold />
              <Tr l={sh.counted_cash - z.expectedCash >= 0 ? 'Over' : 'SHORT'} r={formatMoney(sh.counted_cash - z.expectedCash)} bold />
            </>
          )}
        </tbody>
      </table>
      {Object.keys(denoms).length > 0 && (
        <>
          <hr />
          <table>
            <tbody>
              {Object.entries(denoms)
                .filter(([, n]) => n > 0)
                .sort((a, b) => Number(b[0]) - Number(a[0]))
                .map(([d, n]) => (
                  <Tr key={d} l={`${formatMoney(Number(d))} x ${n}`} r={formatMoney(Number(d) * n)} />
                ))}
            </tbody>
          </table>
        </>
      )}
      {sh.note && <div>Note: {sh.note}</div>}
      <div style={{ marginTop: 18 }}>Signature: ..............................</div>
    </Receipt>
  );
}

function Tr({ l, r, bold }: { l: ReactNode; r: ReactNode; bold?: boolean }) {
  return (
    <tr style={bold ? { fontWeight: 700 } : undefined}>
      <td>{l}</td>
      <td className="r">{r}</td>
    </tr>
  );
}

export function PrintPurchase() {
  const { id } = useParams();
  const { data, error } = usePrintData(() => Promise.all([api.get(`/purchases/${id}`), api.get('/settings')]), [id]);
  if (error) return <p>{error}</p>;
  if (!data) return null;
  const [p, s] = data;
  return (
    <Receipt>
      <ShopHeader s={s} />
      <hr />
      <div className="c big">GOODS RECEIVED NOTE</div>
      <table>
        <tbody>
          <Tr l="GRN" r={p.grn_no} />
          <Tr l="Date" r={p.date} />
          <Tr l="Supplier" r={p.supplier_name} />
          {p.supplier_invoice_no && <Tr l="Supplier invoice" r={p.supplier_invoice_no} />}
          <Tr l="Received by" r={p.user_name} />
        </tbody>
      </table>
      {p.status === 'void' && <div className="c big">*** VOID ***</div>}
      <hr />
      <table>
        <tbody>
          {p.items.map((it: any) => (
            <tr key={it.id}>
              <td>
                {it.name} {[it.size, it.color].filter(Boolean).join('/')}
                <br />
                {formatQty(it.qty)} x {formatMoney(it.unit_cost)}
              </td>
              <td className="r">{formatMoney(it.line_total)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <hr />
      <table>
        <tbody>
          <Tr l="Subtotal" r={formatMoney(p.subtotal)} />
          {p.discount > 0 && <Tr l="Discount" r={`-${formatMoney(p.discount)}`} />}
          <Tr l="TOTAL" r={formatMoney(p.total)} bold />
          {p.payments.map((x: any) => (
            <Tr key={x.id} l={`Paid (${x.method}${x.reference ? ' ' + x.reference : ''})`} r={formatMoney(x.amount)} />
          ))}
        </tbody>
      </table>
    </Receipt>
  );
}

export function PrintLabels() {
  const [settings, setSettings] = useState<Record<string, string> | null>(null);
  const [sp] = useSearchParams();
  const job: LabelJob | null = JSON.parse(localStorage.getItem('pos_label_job') ?? 'null');
  useEffect(() => {
    api.get('/settings').then(setSettings);
  }, []);
  useEffect(() => {
    if (settings && sp.get('autoprint')) setTimeout(() => window.print(), 500);
  }, [settings, sp]);
  if (!job || !settings) return null;
  const labels = job.items.flatMap((it) => Array.from({ length: Math.max(0, Math.floor(it.qty)) }, () => it));
  const cols = Number(settings.label_columns) || 4;
  const rows = Number(settings.label_rows) || 10;
  const showPrice = settings.label_show_price === '1';
  const label = (it: LabelJob['items'][number], i: number) => (
    <div key={i} className="lbl">
      <div className="lbl-shop">{settings.shop_name}</div>
      <div className="lbl-name">
        {it.name}
        {it.variant ? ` · ${it.variant}` : ''}
      </div>
      <Barcode value={it.barcode} height={job.layout === 'roll' ? 28 : 26} width={1.2} fontSize={10} />
      {showPrice && <div className="lbl-price">Rs. {formatMoney(it.price)}</div>}
    </div>
  );
  if (job.layout === 'roll') {
    return (
      <>
        <PageStyle
          css={`@page { size: 50mm 30mm; margin: 0; } html,body,#root{background:white!important;height:auto}
          .lbl{width:50mm;height:30mm;box-sizing:border-box;padding:1.5mm;text-align:center;overflow:hidden;page-break-after:always;font-family:'SF Mono', Consolas, 'Courier New', 'Iskoola Pota', 'Noto Sans Sinhala', monospace}
          .lbl-shop{font-size:8px;font-weight:700}.lbl-name{font-size:9px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.lbl-price{font-size:11px;font-weight:700}
          .lbl svg{max-width:100%}`}
        />
        {labels.map(label)}
      </>
    );
  }
  return (
    <>
      <PageStyle
        css={`@page { size: A4; margin: 8mm; } html,body,#root{background:white!important;height:auto}
        .sheet{display:grid;grid-template-columns:repeat(${cols},1fr);grid-auto-rows:calc((297mm - 16mm) / ${rows});}
        .lbl{box-sizing:border-box;padding:1.5mm;text-align:center;overflow:hidden;border:0.2mm dashed #ccc;font-family:'SF Mono', Consolas, 'Courier New', 'Iskoola Pota', 'Noto Sans Sinhala', monospace;break-inside:avoid}
        .lbl-shop{font-size:8px;font-weight:700}.lbl-name{font-size:9px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.lbl-price{font-size:11px;font-weight:700}
        .lbl svg{max-width:100%;height:auto}`}
      />
      <div className="sheet">{labels.map(label)}</div>
    </>
  );
}
