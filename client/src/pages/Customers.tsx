import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Search, Pencil } from 'lucide-react';
import { api, errMsg } from '../lib/api.ts';
import { useAuth, atLeast } from '../lib/auth.tsx';
import { formatMoney, downloadCsv } from '../lib/format.ts';
import { Page } from '../components/Layout.tsx';
import { StatementTable, PaymentForm } from '../components/Statement.tsx';
import { SaleDetail } from './Sales.tsx';
import { Badge, Button, Card, Checkbox, Empty, ErrorBox, Field, Input, Modal, Money, MoneyInput, NumberInput, PageHeader, Spinner, Tabs, Textarea, useToast } from '../components/ui.tsx';

export function CustomersPage() {
  const { user } = useAuth();
  const [q, setQ] = useState('');
  const [owing, setOwing] = useState(false);
  const [open, setOpen] = useState<number | null>(null);
  const [editing, setEditing] = useState<any | null>(null);
  const list = useQuery({ queryKey: ['customers', q, owing], queryFn: () => api.get<any[]>('/customers', { q, owing: owing ? 1 : undefined, all: 1 }) });
  const totalOwing = (list.data ?? []).reduce((a, c) => a + Math.max(0, c.balance), 0);
  return (
    <Page>
      <PageHeader
        title="Customers"
        subtitle={`Total owed to the shop: Rs. ${formatMoney(totalOwing)}`}
        actions={
          <>
            <Button variant="secondary" onClick={() => downloadCsv('customers.csv', (list.data ?? []).map((c) => ({ name: c.name, phone: c.phone, balance: c.balance / 100 })))}>
              Export CSV
            </Button>
            <Button onClick={() => setEditing({})}>
              <Plus className="h-4 w-4" /> New customer
            </Button>
          </>
        }
      />
      <Card>
        <div className="flex flex-wrap items-center gap-3 border-b border-slate-100 p-4">
          <div className="relative min-w-72 flex-1">
            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <Input className="pl-9" placeholder="Search name, phone, code, NIC" value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
          <Checkbox label="Only customers with a balance" checked={owing} onChange={setOwing} />
        </div>
        {list.isLoading ? (
          <Spinner />
        ) : !list.data?.length ? (
          <Empty>No customers yet.</Empty>
        ) : (
          <div className="overflow-x-auto"><table className="tbl">
            <thead>
              <tr>
                <th>Name</th>
                <th>Phone</th>
                <th className="text-right">Discount</th>
                <th className="text-right">Credit limit</th>
                <th className="text-right">Balance</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {list.data.map((c) => (
                <tr key={c.id} className="cursor-pointer" onClick={() => setOpen(c.id)}>
                  <td className="font-medium">
                    {c.name} {!c.active && <Badge>inactive</Badge>}
                  </td>
                  <td>{c.phone}</td>
                  <td className="num">{c.discount_pct ? `${c.discount_pct}%` : ''}</td>
                  <td className="num">{c.credit_limit ? formatMoney(c.credit_limit) : ''}</td>
                  <td className="num font-semibold">
                    <Money cents={c.balance} />
                  </td>
                  <td className="text-right">
                    {atLeast(user, 'manager') && (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={(e) => {
                          e.stopPropagation();
                          setEditing(c);
                        }}
                      >
                        <Pencil className="h-4 w-4" />
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table></div>
        )}
      </Card>
      {open && <CustomerDetail id={open} onClose={() => setOpen(null)} />}
      {editing && <CustomerForm customer={editing} onClose={() => setEditing(null)} />}
    </Page>
  );
}

function CustomerForm({ customer, onClose }: { customer: any; onClose: () => void }) {
  const { user } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const isMgr = atLeast(user, 'manager');
  const [f, setF] = useState({
    name: customer.name ?? '',
    phone: customer.phone ?? '',
    email: customer.email ?? '',
    address: customer.address ?? '',
    nic: customer.nic ?? '',
    code: customer.code ?? '',
    credit_limit: customer.credit_limit ?? 0,
    discount_pct: customer.discount_pct ?? 0,
    notes: customer.notes ?? '',
    active: customer.active !== 0,
  });
  const [err, setErr] = useState('');
  const set = (p: Partial<typeof f>) => setF((x) => ({ ...x, ...p }));
  const save = async () => {
    setErr('');
    try {
      if (customer.id) await api.put(`/customers/${customer.id}`, f);
      else await api.post('/customers', f);
      toast('success', 'Customer saved');
      qc.invalidateQueries({ queryKey: ['customers'] });
      qc.invalidateQueries({ queryKey: ['customer'] });
      onClose();
    } catch (e) {
      setErr(errMsg(e));
    }
  };
  return (
    <Modal open onClose={onClose} title={customer.id ? 'Edit customer' : 'New customer'} footer={<Button onClick={save}>Save</Button>}>
      <div className="grid grid-cols-2 gap-3">
        <div className="col-span-2">
          <ErrorBox error={err || null} />
        </div>
        <Field label="Name" className="col-span-2">
          <Input autoFocus value={f.name} onChange={(e) => set({ name: e.target.value })} />
        </Field>
        <Field label="Phone">
          <Input value={f.phone} onChange={(e) => set({ phone: e.target.value })} />
        </Field>
        <Field label="Email">
          <Input value={f.email} onChange={(e) => set({ email: e.target.value })} />
        </Field>
        <Field label="NIC">
          <Input value={f.nic} onChange={(e) => set({ nic: e.target.value })} />
        </Field>
        <Field label="Customer code">
          <Input value={f.code} onChange={(e) => set({ code: e.target.value })} />
        </Field>
        <Field label="Address" className="col-span-2">
          <Input value={f.address} onChange={(e) => set({ address: e.target.value })} />
        </Field>
        {isMgr && (
          <>
            <Field label="Credit limit (Rs)" hint="0 = no credit without manager approval">
              <MoneyInput value={f.credit_limit} onChange={(c) => set({ credit_limit: c })} />
            </Field>
            <Field label="Default discount %">
              <NumberInput value={f.discount_pct} onChange={(n) => set({ discount_pct: n })} />
            </Field>
          </>
        )}
        <Field label="Notes" className="col-span-2">
          <Textarea rows={2} value={f.notes} onChange={(e) => set({ notes: e.target.value })} />
        </Field>
        {customer.id && <Checkbox label="Active" checked={f.active} onChange={(b) => set({ active: b })} />}
      </div>
    </Modal>
  );
}

function CustomerDetail({ id, onClose }: { id: number; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [tab, setTab] = useState<'statement' | 'pay' | 'bills'>('statement');
  const [sale, setSale] = useState<number | null>(null);
  const c = useQuery({ queryKey: ['customer', id], queryFn: () => api.get(`/customers/${id}`) });
  const d = c.data;
  return (
    <Modal open onClose={onClose} size="lg" title={d ? d.name : 'Customer'}>
      {!d ? (
        <Spinner />
      ) : (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-sm text-slate-600">
              {d.phone} {d.address ? `· ${d.address}` : ''} {d.credit_limit ? `· limit ${formatMoney(d.credit_limit)}` : ''}
            </div>
            <div className="text-right">
              <div className="text-xs text-slate-500">Balance owed</div>
              <div className="text-2xl font-bold">
                <Money cents={d.balance} />
              </div>
            </div>
          </div>
          <Tabs
            value={tab}
            onChange={setTab}
            tabs={[
              { id: 'statement', label: 'Account statement' },
              { id: 'pay', label: 'Receive payment' },
              { id: 'bills', label: 'Recent bills' },
            ]}
          />
          {tab === 'statement' && <StatementTable rows={d.statement} debitLabel="Charged" creditLabel="Paid" />}
          {tab === 'pay' && (
            <PaymentForm
              methods={['cash', 'card', 'cheque', 'bank']}
              suggested={d.balance}
              submitLabel="Save payment"
              onSubmit={async (v) => {
                const r = await api.post(`/customers/${id}/payments`, { ...v, reference: v.reference || null, bank: v.bank || null, note: v.note || null });
                toast('success', `Payment saved. New balance ${formatMoney(r.balanceAfter)}`);
                qc.invalidateQueries({ queryKey: ['customer', id] });
                qc.invalidateQueries({ queryKey: ['customers'] });
                qc.invalidateQueries({ queryKey: ['shift-current'] });
                setTab('statement');
              }}
            />
          )}
          {tab === 'bills' && (
            <div className="overflow-x-auto"><table className="tbl">
              <tbody>
                {d.recentSales.map((s: any) => (
                  <tr key={s.id} className="cursor-pointer" onClick={() => setSale(s.id)}>
                    <td>{s.invoice_no}</td>
                    <td>{s.at.slice(0, 16)}</td>
                    <td className="num">
                      <Money cents={s.total} />
                    </td>
                    <td>{s.status === 'void' && <Badge color="red">void</Badge>}</td>
                  </tr>
                ))}
              </tbody>
            </table></div>
          )}
        </div>
      )}
      {sale && <SaleDetail id={sale} onClose={() => setSale(null)} />}
    </Modal>
  );
}
