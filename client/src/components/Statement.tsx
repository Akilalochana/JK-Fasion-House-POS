import { useState } from 'react';
import { formatMoney, METHOD_LABEL, todayStr } from '../lib/format.ts';
import { Button, Checkbox, ErrorBox, Field, Input, MoneyInput, Select, cx } from './ui.tsx';

export function StatementTable({ rows, debitLabel, creditLabel }: { rows: any[]; debitLabel: string; creditLabel: string }) {
  if (!rows.length) return <p className="p-4 text-sm text-slate-500">No transactions on account.</p>;
  return (
    <div className="max-h-96 overflow-y-auto">
      <table className="tbl">
        <thead>
          <tr>
            <th>Date</th>
            <th>Details</th>
            <th className="text-right">{debitLabel}</th>
            <th className="text-right">{creditLabel}</th>
            <th className="text-right">Balance</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i}>
              <td className="whitespace-nowrap">{r.at.slice(0, 10)}</td>
              <td>{r.ref}</td>
              <td className="num">{r.debit ? formatMoney(r.debit) : ''}</td>
              <td className="num">{r.credit ? formatMoney(r.credit) : ''}</td>
              <td className={cx('num font-medium', r.balance < 0 && 'text-emerald-700')}>{formatMoney(r.balance)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export interface PaymentFormValue {
  amount: number;
  method: string;
  reference: string;
  bank: string;
  chequeDate: string;
  fromDrawer: boolean;
  note: string;
}

export function PaymentForm({
  methods,
  showDrawer,
  suggested,
  onSubmit,
  submitLabel,
}: {
  methods: string[];
  showDrawer?: boolean;
  suggested?: number;
  onSubmit: (v: PaymentFormValue) => Promise<void>;
  submitLabel: string;
}) {
  const [v, setV] = useState<PaymentFormValue>({ amount: suggested && suggested > 0 ? suggested : 0, method: methods[0]!, reference: '', bank: '', chequeDate: todayStr(), fromDrawer: false, note: '' });
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (p: Partial<PaymentFormValue>) => setV((x) => ({ ...x, ...p }));
  const submit = async () => {
    setErr('');
    if (v.amount <= 0) return setErr('Enter the amount');
    if (v.method === 'cheque' && !v.reference.trim()) return setErr('Enter the cheque number');
    setBusy(true);
    try {
      await onSubmit(v);
      setV((x) => ({ ...x, amount: 0, reference: '', bank: '', note: '' }));
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <ErrorBox error={err || null} />
      <div className="grid grid-cols-2 gap-3">
        <Field label="Amount (Rs)">
          <MoneyInput value={v.amount} onChange={(c) => set({ amount: c })} />
        </Field>
        <Field label="Method">
          <Select value={v.method} onChange={(e) => set({ method: e.target.value })}>
            {methods.map((m) => (
              <option key={m} value={m}>
                {METHOD_LABEL[m]}
              </option>
            ))}
          </Select>
        </Field>
        {v.method !== 'cash' && (
          <Field label={v.method === 'cheque' ? 'Cheque no.' : 'Reference'}>
            <Input value={v.reference} onChange={(e) => set({ reference: e.target.value })} />
          </Field>
        )}
        {(v.method === 'cheque' || v.method === 'bank') && (
          <Field label="Bank">
            <Input value={v.bank} onChange={(e) => set({ bank: e.target.value })} />
          </Field>
        )}
        {v.method === 'cheque' && (
          <Field label="Cheque date">
            <Input type="date" value={v.chequeDate} onChange={(e) => set({ chequeDate: e.target.value })} />
          </Field>
        )}
        <Field label="Note" className="col-span-2">
          <Input value={v.note} onChange={(e) => set({ note: e.target.value })} />
        </Field>
      </div>
      {showDrawer && v.method === 'cash' && <Checkbox label="Paid from the cash drawer (reduces expected cash in this shift)" checked={v.fromDrawer} onChange={(b) => set({ fromDrawer: b })} />}
      <Button type="submit" loading={busy}>
        {submitLabel}
      </Button>
    </form>
  );
}
