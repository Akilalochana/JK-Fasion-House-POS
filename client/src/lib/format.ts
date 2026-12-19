export { formatMoney, toCents, fromCents, formatQty, pctOf } from '../../../shared/money.ts';

const pad = (n: number) => String(n).padStart(2, '0');
export const todayStr = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const daysAgo = (n: number) => todayStr(new Date(Date.now() - n * 86_400_000));
export const monthStart = () => todayStr().slice(0, 8) + '01';

export function fmtDateTime(s?: string | null) {
  if (!s) return '';
  return s.slice(0, 16);
}
export function fmtDate(s?: string | null) {
  return s ? s.slice(0, 10) : '';
}

export const METHOD_LABEL: Record<string, string> = {
  cash: 'Cash',
  card: 'Card',
  cheque: 'Cheque',
  bank: 'Bank transfer',
  credit_note: 'Credit note',
};

export function downloadCsv(filename: string, rows: Record<string, unknown>[]) {
  if (!rows.length) return;
  const cols = Object.keys(rows[0]!);
  const esc = (v: unknown) => {
    const s = v == null ? '' : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const csv = '\uFEFF' + [cols.join(','), ...rows.map((r) => cols.map((c) => esc(r[c])).join(','))].join('\r\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  a.download = filename;
  a.click();
  URL.revokeObjectURL(a.href);
}

export function variantLabel(v: { name?: string; size?: string | null; color?: string | null }) {
  return [v.name, v.size, v.color].filter(Boolean).join(' / ');
}
