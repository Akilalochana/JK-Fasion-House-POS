import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Ban } from 'lucide-react';
import { api, errMsg } from '../lib/api.ts';
import { formatMoney, monthStart, todayStr, METHOD_LABEL } from '../lib/format.ts';
import { Page } from '../components/Layout.tsx';
import { Badge, Button, Card, Checkbox, Empty, ErrorBox, Field, Input, Modal, MoneyInput, PageHeader, Select, Spinner, useToast } from '../components/ui.tsx';

export function ExpensesPage() {
  const qc = useQueryClient();
  const toast = useToast();
  const [from, setFrom] = useState(monthStart());
  const [to, setTo] = useState(todayStr());
  const [adding, setAdding] = useState(false);
  const list = useQuery({ queryKey: ['expenses', from, to], queryFn: () => api.get<any[]>('/expenses', { from, to }) });
  const total = (list.data ?? []).filter((e) => e.status === 'ok').reduce((a, e) => a + e.amount, 0);
  const voidIt = async (id: number) => {
    const reason = prompt('Reason for cancelling this expense?');
    if (!reason) return;
    try {
      await api.post(`/expenses/${id}/void`, { reason });
      qc.invalidateQueries({ queryKey: ['expenses'] });
    } catch (e) {
      toast('error', errMsg(e));
    }
  };
  return (
    <Page>
      <PageHeader
        title="Expenses"
        subtitle={`Total for the period: Rs. ${formatMoney(total)}`}
        actions={
          <Button onClick={() => setAdding(true)}>
            <Plus className="h-4 w-4" /> Add expense
          </Button>
        }
      />
      <Card>
        <div className="flex gap-3 border-b border-slate-100 p-4">
          <Field label="From">
            <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
          </Field>
          <Field label="To">
            <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
          </Field>
        </div>
        {list.isLoading ? (
          <Spinner />
        ) : !list.data?.length ? (
          <Empty>No expenses in this period.</Empty>
        ) : (
          <div className="overflow-x-auto"><table className="tbl">
            <thead>
              <tr>
                <th>Date</th>
                <th>Category</th>
                <th>Description</th>
                <th>Paid by</th>
                <th>Entered by</th>
                <th className="text-right">Amount</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {list.data.map((e) => (
                <tr key={e.id} className={e.status === 'void' ? 'opacity-50' : ''}>
                  <td>{e.date}</td>
                  <td>{e.category}</td>
                  <td>{e.description}</td>
                  <td>
                    {METHOD_LABEL[e.method]}
                    {e.from_drawer ? ' (drawer)' : ''}
                  </td>
                  <td>{e.user_name}</td>
                  <td className="num font-medium">{formatMoney(e.amount)}</td>
                  <td>
                    {e.status === 'void' ? (
                      <Badge color="red">cancelled</Badge>
                    ) : (
                      <Button variant="ghost" size="sm" onClick={() => voidIt(e.id)}>
                        <Ban className="h-4 w-4" />
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table></div>
        )}
      </Card>
      {adding && <ExpenseForm onClose={() => setAdding(false)} />}
    </Page>
  );
}

export function ExpenseForm({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const cats = useQuery({ queryKey: ['expense-cats'], queryFn: () => api.get<string[]>('/expenses/categories') });
  const [f, setF] = useState({ date: todayStr(), category: 'Other', description: '', amount: 0, method: 'cash', fromDrawer: true });
  const [err, setErr] = useState('');
  const save = async () => {
    setErr('');
    try {
      await api.post('/expenses', { ...f, description: f.description || null });
      toast('success', 'Expense saved');
      qc.invalidateQueries({ queryKey: ['expenses'] });
      qc.invalidateQueries({ queryKey: ['shift-current'] });
      onClose();
    } catch (e) {
      setErr(errMsg(e));
    }
  };
  return (
    <Modal open onClose={onClose} title="Add expense" size="sm" footer={<Button onClick={save}>Save</Button>}>
      <div className="space-y-3">
        <ErrorBox error={err || null} />
        <div className="grid grid-cols-2 gap-3">
          <Field label="Date">
            <Input type="date" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} />
          </Field>
          <Field label="Amount (Rs)">
            <MoneyInput autoFocus value={f.amount} onChange={(c) => setF({ ...f, amount: c })} />
          </Field>
        </div>
        <Field label="Category">
          <Input list="expense-cats" value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })} />
          <datalist id="expense-cats">
            {cats.data?.map((c) => (
              <option key={c} value={c} />
            ))}
          </datalist>
        </Field>
        <Field label="Description">
          <Input value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} />
        </Field>
        <Field label="Paid by">
          <Select value={f.method} onChange={(e) => setF({ ...f, method: e.target.value })}>
            {['cash', 'card', 'cheque', 'bank'].map((m) => (
              <option key={m} value={m}>
                {METHOD_LABEL[m]}
              </option>
            ))}
          </Select>
        </Field>
        {f.method === 'cash' && <Checkbox label="Taken from the cash drawer of this counter" checked={f.fromDrawer} onChange={(b) => setF({ ...f, fromDrawer: b })} />}
      </div>
    </Modal>
  );
}
