import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { Plus, Download, DatabaseBackup, KeyRound } from 'lucide-react';
import { api, errMsg, getToken } from '../lib/api.ts';
import { useAuth, atLeast, useSettings } from '../lib/auth.tsx';
import { todayStr, daysAgo } from '../lib/format.ts';
import { Page } from '../components/Layout.tsx';
import { Badge, Button, Card, Checkbox, Empty, ErrorBox, Field, Input, Modal, PageHeader, Select, Spinner, Tabs, Textarea, useToast } from '../components/ui.tsx';

type Tab = 'shop' | 'rules' | 'users' | 'backup' | 'audit' | 'categories';

export function SettingsPage() {
  const { user } = useAuth();
  const isAdmin = atLeast(user, 'admin');
  const [tab, setTab] = useState<Tab>(isAdmin ? 'shop' : 'categories');
  const tabs: { id: Tab; label: string }[] = isAdmin
    ? [
        { id: 'shop', label: 'Shop & receipt' },
        { id: 'rules', label: 'Rules & numbering' },
        { id: 'users', label: 'Users' },
        { id: 'categories', label: 'Categories' },
        { id: 'backup', label: 'Backup' },
        { id: 'audit', label: 'Activity log' },
      ]
    : [{ id: 'categories', label: 'Categories' }];
  return (
    <Page>
      <PageHeader
        title="Settings"
        actions={
          <Link to="/password">
            <Button variant="secondary">
              <KeyRound className="h-4 w-4" /> Change my password
            </Button>
          </Link>
        }
      />
      <Tabs value={tab} onChange={setTab} tabs={tabs} />
      {tab === 'shop' && (
        <SettingsForm
          fields={[
            ['shop_name', 'Shop name', 'text'],
            ['shop_address', 'Address', 'text'],
            ['shop_phone', 'Phone', 'text'],
            ['receipt_footer', 'Receipt footer message', 'textarea'],
            ['receipt_show_sinhala', 'Print Sinhala item names on receipts (when entered)', 'bool'],
            ['receipt_auto_print', 'Print receipt automatically after each sale', 'bool'],
            ['label_columns', 'Barcode labels per row (A4 sheet)', 'number'],
            ['label_rows', 'Barcode label rows per A4 page', 'number'],
            ['label_show_price', 'Show price on barcode labels', 'bool'],
          ]}
        />
      )}
      {tab === 'rules' && (
        <SettingsForm
          fields={[
            ['cashier_max_discount_pct', 'Max discount a cashier can give without a manager (%)', 'number'],
            ['return_days_limit', 'Returns allowed within (days, 0 = no limit; later returns need a manager)', 'number'],
            ['require_shift', 'Cashiers must open a shift (count cash) before billing', 'bool'],
            ['allow_negative_stock', 'Allow selling when the system shows no stock (recommended until a full stock count is done)', 'bool'],
            ['invoice_prefix', 'Bill number prefix', 'text'],
            ['grn_prefix', 'GRN number prefix', 'text'],
            ['credit_note_prefix', 'Credit note prefix', 'text'],
          ]}
        />
      )}
      {tab === 'users' && <Users />}
      {tab === 'categories' && <Categories />}
      {tab === 'backup' && <Backups />}
      {tab === 'audit' && <Audit />}
    </Page>
  );
}

function SettingsForm({ fields }: { fields: [string, string, 'text' | 'textarea' | 'bool' | 'number'][] }) {
  const { data } = useSettings();
  const qc = useQueryClient();
  const toast = useToast();
  const [f, setF] = useState<Record<string, string>>({});
  const [err, setErr] = useState('');
  useEffect(() => {
    if (data) setF(data);
  }, [data]);
  if (!data) return <Spinner />;
  const save = async () => {
    setErr('');
    try {
      await api.put('/settings', Object.fromEntries(fields.map(([k]) => [k, f[k] ?? ''])));
      qc.invalidateQueries({ queryKey: ['settings'] });
      toast('success', 'Settings saved');
    } catch (e) {
      setErr(errMsg(e));
    }
  };
  return (
    <Card className="max-w-2xl">
      <div className="space-y-4 p-5">
        <ErrorBox error={err || null} />
        {fields.map(([k, label, type]) =>
          type === 'bool' ? (
            <Checkbox key={k} label={label} checked={f[k] === '1'} onChange={(b) => setF({ ...f, [k]: b ? '1' : '0' })} />
          ) : type === 'textarea' ? (
            <Field key={k} label={label}>
              <Textarea rows={3} value={f[k] ?? ''} onChange={(e) => setF({ ...f, [k]: e.target.value })} />
            </Field>
          ) : (
            <Field key={k} label={label}>
              <Input value={f[k] ?? ''} inputMode={type === 'number' ? 'decimal' : undefined} onChange={(e) => setF({ ...f, [k]: type === 'number' ? e.target.value.replace(/[^0-9.]/g, '') : e.target.value })} />
            </Field>
          ),
        )}
        <Button onClick={save}>Save</Button>
      </div>
    </Card>
  );
}

function Users() {
  const users = useQuery({ queryKey: ['users'], queryFn: () => api.get<any[]>('/users') });
  const [editing, setEditing] = useState<any | null>(null);
  return (
    <Card
      title="Users"
      actions={
        <Button size="sm" onClick={() => setEditing({ role: 'cashier', active: 1 })}>
          <Plus className="h-4 w-4" /> New user
        </Button>
      }
    >
      <div className="px-4 pt-3 text-xs text-slate-500">
        <b>Cashier</b>: billing, returns with receipt, customers, own shift. <b>Manager</b>: + items, stock, purchases, suppliers, reports, voids, approvals. <b>Admin</b>: + users, settings, backups, activity log.
      </div>
      <div className="overflow-x-auto"><table className="tbl">
        <thead>
          <tr>
            <th>Name</th>
            <th>Username</th>
            <th>Role</th>
            <th>Status</th>
          </tr>
        </thead>
        <tbody>
          {users.data?.filter((u) => u.username !== 'oldsystem').map((u) => (
            <tr key={u.id} className="cursor-pointer" onClick={() => setEditing(u)}>
              <td className="font-medium">{u.full_name}</td>
              <td>{u.username}</td>
              <td className="capitalize">{u.role}</td>
              <td>{u.active ? <Badge color="green">active</Badge> : <Badge>disabled</Badge>}</td>
            </tr>
          ))}
        </tbody>
      </table></div>
      {editing && <UserForm user={editing} onClose={() => setEditing(null)} />}
    </Card>
  );
}

function UserForm({ user, onClose }: { user: any; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [f, setF] = useState({ username: user.username ?? '', full_name: user.full_name ?? '', role: user.role, active: !!user.active, password: '' });
  const [err, setErr] = useState('');
  const save = async () => {
    setErr('');
    try {
      const body = { ...f, password: f.password || undefined };
      if (user.id) await api.put(`/users/${user.id}`, body);
      else await api.post('/users', body);
      toast('success', 'User saved');
      qc.invalidateQueries({ queryKey: ['users'] });
      onClose();
    } catch (e) {
      setErr(errMsg(e));
    }
  };
  return (
    <Modal open onClose={onClose} title={user.id ? 'Edit user' : 'New user'} size="sm" footer={<Button onClick={save}>Save</Button>}>
      <div className="space-y-3">
        <ErrorBox error={err || null} />
        <Field label="Full name">
          <Input autoFocus value={f.full_name} onChange={(e) => setF({ ...f, full_name: e.target.value })} />
        </Field>
        <Field label="Username (for login)">
          <Input value={f.username} onChange={(e) => setF({ ...f, username: e.target.value })} />
        </Field>
        <Field label="Role">
          <Select value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })}>
            <option value="cashier">Cashier</option>
            <option value="manager">Manager</option>
            <option value="admin">Admin</option>
          </Select>
        </Field>
        <Field label={user.id ? 'New password (leave empty to keep)' : 'Password'} hint="The user must change it at first login.">
          <Input type="password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} autoComplete="new-password" />
        </Field>
        {user.id && <Checkbox label="Active (disabled users cannot log in)" checked={f.active} onChange={(b) => setF({ ...f, active: b })} />}
      </div>
    </Modal>
  );
}

function Categories() {
  const qc = useQueryClient();
  const toast = useToast();
  const cats = useQuery({ queryKey: ['categories'], queryFn: () => api.get<any[]>('/categories') });
  const [name, setName] = useState('');
  const add = async () => {
    try {
      await api.post('/categories', { name });
      setName('');
      qc.invalidateQueries({ queryKey: ['categories'] });
    } catch (e) {
      toast('error', errMsg(e));
    }
  };
  const update = async (c: any, patch: any) => {
    try {
      await api.put(`/categories/${c.id}`, { name: c.name, active: !!c.active, ...patch });
      qc.invalidateQueries({ queryKey: ['categories'] });
    } catch (e) {
      toast('error', errMsg(e));
    }
  };
  return (
    <Card title="Item categories" className="max-w-xl">
      <div className="flex gap-2 p-4">
        <Input placeholder="New category e.g. Frocks, Sarees, Kids, Gents" value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && name.trim() && add()} />
        <Button onClick={add} disabled={!name.trim()}>
          Add
        </Button>
      </div>
      <div className="overflow-x-auto"><table className="tbl">
        <tbody>
          {cats.data?.map((c) => (
            <tr key={c.id}>
              <td>
                <Input className="py-1" defaultValue={c.name} onBlur={(e) => e.target.value.trim() && e.target.value !== c.name && update(c, { name: e.target.value.trim() })} />
              </td>
              <td className="w-32">
                <Checkbox label="active" checked={!!c.active} onChange={(b) => update(c, { active: b })} />
              </td>
            </tr>
          ))}
        </tbody>
      </table></div>
    </Card>
  );
}

function Backups() {
  const toast = useToast();
  const qc = useQueryClient();
  const b = useQuery({ queryKey: ['backups'], queryFn: () => api.get('/backups') });
  const [busy, setBusy] = useState(false);
  const now = async () => {
    setBusy(true);
    try {
      const r = await api.post('/backups');
      toast('success', `Backup saved: ${r.file}`);
      qc.invalidateQueries({ queryKey: ['backups'] });
    } catch (e) {
      toast('error', errMsg(e));
    } finally {
      setBusy(false);
    }
  };
  const download = async (name: string) => {
    const res = await fetch(`/api/backups/${encodeURIComponent(name)}`, { headers: { Authorization: `Bearer ${getToken()}` } });
    if (!res.ok) return toast('error', 'Download failed');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(await res.blob());
    a.download = name;
    a.click();
  };
  return (
    <div className="space-y-4">
      <Card title="Automatic backups" actions={<Button onClick={now} loading={busy}><DatabaseBackup className="h-4 w-4" /> Backup now</Button>}>
        <div className="space-y-2 p-4 text-sm text-slate-600">
          <p>
            The database is copied automatically when the server starts, every 4 hours, and every time a shift is closed. The newest 60 copies are kept in:
            <br />
            <code className="rounded bg-slate-100 px-1">{b.data?.dir}</code>
          </p>
          <p>
            For safety, set the backup folder below to a <b>USB drive or a Google Drive / OneDrive folder</b> so a copy survives if the PC fails.
          </p>
          <SettingsForm fields={[['backup_dir', 'Backup folder (leave empty for the default)', 'text']]} />
        </div>
      </Card>
      <Card title="Backup files">
        {!b.data?.files?.length ? (
          <Empty>No backups yet.</Empty>
        ) : (
          <div className="overflow-x-auto"><table className="tbl">
            <tbody>
              {b.data.files.map((f: any) => (
                <tr key={f.name}>
                  <td>{f.name}</td>
                  <td className="num">{(f.size / 1024 / 1024).toFixed(1)} MB</td>
                  <td className="text-right">
                    <Button variant="ghost" size="sm" onClick={() => download(f.name)}>
                      <Download className="h-4 w-4" /> Download
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table></div>
        )}
      </Card>
    </div>
  );
}

const ACTIONS = ['', 'login', 'login_failed', 'void', 'approve', 'return', 'price_change', 'stock_adjust', 'create', 'update', 'backup', 'open', 'close'];

function Audit() {
  const [from, setFrom] = useState(daysAgo(7));
  const [to, setTo] = useState(todayStr());
  const [action, setAction] = useState('');
  const a = useQuery({ queryKey: ['audit', from, to, action], queryFn: () => api.get<any[]>('/audit', { from, to, action }) });
  return (
    <Card>
      <div className="flex flex-wrap gap-3 border-b border-slate-100 p-4">
        <Field label="From">
          <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
        </Field>
        <Field label="To">
          <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
        </Field>
        <Field label="Action">
          <Select value={action} onChange={(e) => setAction(e.target.value)}>
            {ACTIONS.map((x) => (
              <option key={x} value={x}>
                {x || 'All'}
              </option>
            ))}
          </Select>
        </Field>
      </div>
      {a.isLoading ? (
        <Spinner />
      ) : !a.data?.length ? (
        <Empty>No activity.</Empty>
      ) : (
        <div className="max-h-[65vh] overflow-auto"><table className="tbl">
            <thead>
              <tr>
                <th>When</th>
                <th>User</th>
                <th>Action</th>
                <th>What</th>
                <th>Details</th>
              </tr>
            </thead>
            <tbody>
              {a.data.map((r) => (
                <tr key={r.id}>
                  <td className="whitespace-nowrap">{r.at}</td>
                  <td>{r.user_name ?? '-'}</td>
                  <td>
                    <Badge color={['void', 'login_failed', 'price_change'].includes(r.action) ? 'red' : r.action === 'approve' ? 'amber' : 'slate'}>{r.action}</Badge>
                  </td>
                  <td>
                    {r.entity} {r.entity_id ?? ''}
                  </td>
                  <td className="max-w-md truncate font-mono text-xs text-slate-500" title={r.details ?? ''}>
                    {r.details}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}
