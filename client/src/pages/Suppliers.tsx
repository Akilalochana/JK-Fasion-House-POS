import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Search, Pencil } from 'lucide-react';
import { api, errMsg } from '../lib/api.ts';
import { formatMoney, downloadCsv } from '../lib/format.ts';
import { Page } from '../components/Layout.tsx';
import { StatementTable, PaymentForm } from '../components/Statement.tsx';
import { Badge, Button, Card, Checkbox, Empty, ErrorBox, Field, Input, Modal, Money, MoneyInput, NumberInput, PageHeader, Spinner, Tabs, Textarea, useToast } from '../components/ui.tsx';

export function SuppliersPage() {
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<number | null>(null);
  const [editing, setEditing] = useState<any | null>(null);
  const list = useQuery({ queryKey: ['suppliers', q], queryFn: () => api.get<any[]>('/suppliers', { q, all: 1 }) });
  const owed = (list.data ?? []).reduce((a, s) => a + Math.max(0, s.balance), 0);
  return (
    <Page>
      <PageHeader
        title="Suppliers"
        subtitle={`Total the shop owes suppliers: Rs. ${formatMoney(owed)}`}
        actions={
          <>
            <Button variant="secondary" onClick={() => downloadCsv('suppliers.csv', (list.data ?? []).map((s) => ({ name: s.name, phone: s.phone, balance: s.balance / 100 })))}>
              Export CSV
            </Button>
            <Button onClick={() => setEditing({})}>
              <Plus className="h-4 w-4" /> New supplier
            </Button>
          </>
        }
      />
      <Card>
        <div className="border-b border-slate-100 p-4">
          <div className="relative max-w-md">
            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <Input className="pl-9" placeholder="Search name, phone, code" value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
        </div>
        {list.isLoading ? (
          <Spinner />
        ) : !list.data?.length ? (
          <Empty>No suppliers yet.</Empty>
        ) : (
          <div className="max-h-[70vh] overflow-y-auto">
            <table className="tbl">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Phone</th>
                  <th className="text-right">Credit days</th>
                  <th className="text-right">We owe</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {list.data.map((s) => (
                  <tr key={s.id} className="cursor-pointer" onClick={() => setOpen(s.id)}>
                    <td className="font-medium">
                      {s.name} {!s.active && <Badge>inactive</Badge>}
                    </td>
                    <td>{s.phone}</td>
                    <td className="num">{s.credit_days || ''}</td>
                    <td className="num font-semibold">
                      <Money cents={s.balance} />
                    </td>
                    <td className="text-right">
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={(e) => {
                          e.stopPropagation();
                          setEditing(s);
                        }}
                      >
                        <Pencil className="h-4 w-4" />
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      {open && <SupplierDetail id={open} onClose={() => setOpen(null)} />}
      {editing && <SupplierForm supplier={editing} onClose={() => setEditing(null)} />}
    </Page>
  );
}

function SupplierForm({ supplier, onClose }: { supplier: any; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [f, setF] = useState({
    name: supplier.name ?? '',
    code: supplier.code ?? '',
    phone: supplier.phone ?? '',
    email: supplier.email ?? '',
    address: supplier.address ?? '',
    credit_days: supplier.credit_days ?? 0,
    credit_limit: supplier.credit_limit ?? 0,
    notes: supplier.notes ?? '',
    active: supplier.active !== 0,
  });
  const [err, setErr] = useState('');
  const set = (p: Partial<typeof f>) => setF((x) => ({ ...x, ...p }));
  const save = async () => {
    setErr('');
    try {
      if (supplier.id) await api.put(`/suppliers/${supplier.id}`, f);
      else await api.post('/suppliers', f);
      toast('success', 'Supplier saved');
      qc.invalidateQueries({ queryKey: ['suppliers'] });
      onClose();
    } catch (e) {
      setErr(errMsg(e));
    }
  };
  return (
    <Modal open onClose={onClose} title={supplier.id ? 'Edit supplier' : 'New supplier'} footer={<Button onClick={save}>Save</Button>}>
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
        <Field label="Code">
          <Input value={f.code} onChange={(e) => set({ code: e.target.value })} />
        </Field>
        <Field label="Email">
          <Input value={f.email} onChange={(e) => set({ email: e.target.value })} />
        </Field>
        <Field label="Address">
          <Input value={f.address} onChange={(e) => set({ address: e.target.value })} />
        </Field>
        <Field label="Credit period (days)">
          <NumberInput allowDecimal={false} value={f.credit_days} onChange={(n) => set({ credit_days: Math.max(0, Math.floor(n)) })} />
        </Field>
        <Field label="Credit limit (Rs)">
          <MoneyInput value={f.credit_limit} onChange={(c) => set({ credit_limit: c })} />
        </Field>
        <Field label="Notes" className="col-span-2">
          <Textarea rows={2} value={f.notes} onChange={(e) => set({ notes: e.target.value })} />
        </Field>
        {supplier.id && <Checkbox label="Active" checked={f.active} onChange={(b) => set({ active: b })} />}
      </div>
    </Modal>
  );
}

function SupplierDetail({ id, onClose }: { id: number; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [tab, setTab] = useState<'statement' | 'pay'>('statement');
  const s = useQuery({ queryKey: ['supplier', id], queryFn: () => api.get(`/suppliers/${id}`) });
  const d = s.data;
  return (
    <Modal open onClose={onClose} size="lg" title={d ? d.name : 'Supplier'}>
      {!d ? (
        <Spinner />
      ) : (
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <div className="text-sm text-slate-600">
              {d.phone} {d.credit_days ? `· ${d.credit_days} days credit` : ''}
            </div>
            <div className="text-right">
              <div className="text-xs text-slate-500">We owe</div>
              <div className="text-2xl font-bold">
                <Money cents={d.balance} />
              </div>
            </div>
          </div>
          <Tabs
            value={tab}
            onChange={setTab}
            tabs={[
              { id: 'statement', label: 'Statement' },
              { id: 'pay', label: 'Make payment' },
            ]}
          />
          {tab === 'statement' ? (
            <StatementTable rows={d.statement} debitLabel="GRN" creditLabel="Paid / returned" />
          ) : (
            <PaymentForm
              methods={['cash', 'cheque', 'bank']}
              showDrawer
              suggested={d.balance}
              submitLabel="Save payment"
              onSubmit={async (v) => {
                await api.post(`/suppliers/${id}/payments`, { ...v, reference: v.reference || null, bank: v.bank || null, note: v.note || null });
                toast('success', 'Payment saved');
                qc.invalidateQueries({ queryKey: ['supplier', id] });
                qc.invalidateQueries({ queryKey: ['suppliers'] });
                setTab('statement');
              }}
            />
          )}
        </div>
      )}
    </Modal>
  );
}

