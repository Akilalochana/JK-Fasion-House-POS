import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { LogIn, KeyRound } from 'lucide-react';
import { useAuth, useShop } from '../lib/auth.tsx';
import { api, errMsg } from '../lib/api.ts';
import { Button, ErrorBox, Field, Input, useToast } from '../components/ui.tsx';

const COUNTER_KEY = 'pos_counter';

export function LoginPage() {
  const { login } = useAuth();
  const shop = useShop();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [counter, setCounter] = useState(localStorage.getItem(COUNTER_KEY) ?? 'Counter 1');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!username.trim() || !password) return setError('Enter your username and password');
    setBusy(true);
    try {
      localStorage.setItem(COUNTER_KEY, counter.trim() || 'Counter 1');
      await login(username.trim(), password, counter.trim() || 'Counter 1');
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-full items-center justify-center bg-gradient-to-br from-slate-900 via-indigo-950 to-slate-900 p-4">
      <form onSubmit={submit} className="w-full max-w-sm space-y-4 rounded-2xl bg-white p-8 shadow-2xl">
        <div className="text-center">
          <h1 className="text-2xl font-bold">{shop?.name ?? ' '}</h1>
          {shop?.address && <p className="mt-1 text-sm text-slate-500">{shop.address}</p>}
          {shop?.phone && <p className="text-sm text-slate-500">{shop.phone}</p>}
          <p className="mt-3 text-sm text-slate-400">Sign in to start</p>
        </div>
        {error && <ErrorBox error={error} />}
        <Field label="Username">
          <Input autoFocus value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" />
        </Field>
        <Field label="Password">
          <Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" />
        </Field>
        <Field label="Counter (this computer)" hint="Each billing PC uses its own counter name. It is remembered on this PC.">
          <Input value={counter} onChange={(e) => setCounter(e.target.value)} />
        </Field>
        <Button type="submit" size="lg" className="w-full" loading={busy}>
          <LogIn className="h-4 w-4" /> Log in
        </Button>
      </form>
    </div>
  );
}

export function ChangePasswordPage({ forced }: { forced?: boolean }) {
  const { refresh, logout, user } = useAuth();
  const toast = useToast();
  const nav = useNavigate();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (next.length < 6) return setError('New password must have at least 6 characters');
    if (next !== again) return setError('The two new passwords do not match');
    setBusy(true);
    try {
      await api.post('/auth/change-password', { current, next });
      toast('success', 'Password changed');
      await refresh();
      if (!forced) nav(-1);
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-full items-center justify-center p-4">
      <form onSubmit={submit} className="w-full max-w-sm space-y-4 rounded-2xl border border-slate-200 bg-white p-8 shadow-lg">
        <div className="flex items-center gap-2">
          <KeyRound className="h-5 w-5 text-indigo-600" />
          <h1 className="text-lg font-bold">Change password</h1>
        </div>
        {forced && <p className="text-sm text-slate-600">Hello {user?.full_name}. Please set your own password before you continue.</p>}
        {error && <ErrorBox error={error} />}
        <Field label="Current password">
          <Input type="password" autoFocus value={current} onChange={(e) => setCurrent(e.target.value)} />
        </Field>
        <Field label="New password">
          <Input type="password" value={next} onChange={(e) => setNext(e.target.value)} />
        </Field>
        <Field label="New password again">
          <Input type="password" value={again} onChange={(e) => setAgain(e.target.value)} />
        </Field>
        <div className="flex gap-2">
          {forced ? (
            <Button variant="secondary" onClick={logout}>
              Log out
            </Button>
          ) : (
            <Button variant="secondary" onClick={() => nav(-1)}>
              Cancel
            </Button>
          )}
          <Button type="submit" className="flex-1" loading={busy}>
            Save password
          </Button>
        </div>
      </form>
    </div>
  );
}
