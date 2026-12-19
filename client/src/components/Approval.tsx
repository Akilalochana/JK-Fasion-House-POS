import { useRef, useState, type ReactNode } from 'react';
import { ShieldCheck } from 'lucide-react';
import { ApiError } from '../lib/api.ts';
import { Button, ErrorBox, Field, Input, Modal } from './ui.tsx';

export type Approval = { username: string; password: string };
export class Cancelled extends Error {
  constructor() {
    super('Cancelled');
  }
}

/**
 * Wrap an API call that may need a manager's approval (big discount, credit over limit, return without receipt...).
 * If the server answers APPROVAL_REQUIRED, a dialog asks a manager to type their username/password and the call is retried.
 */
export function useApproval(): { withApproval: <T>(fn: (a?: Approval) => Promise<T>) => Promise<T>; dialog: ReactNode } {
  const [state, setState] = useState<{ reason: string; error?: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const pending = useRef<{ fn: (a?: Approval) => Promise<any>; resolve: (v: any) => void; reject: (e: unknown) => void } | null>(null);

  const withApproval = <T,>(fn: (a?: Approval) => Promise<T>) =>
    fn().catch((e) => {
      if (!(e instanceof ApiError && e.code === 'APPROVAL_REQUIRED')) throw e;
      return new Promise<T>((resolve, reject) => {
        pending.current = { fn, resolve, reject };
        setPassword('');
        setState({ reason: e.message });
      });
    });

  const close = () => {
    pending.current?.reject(new Cancelled());
    pending.current = null;
    setState(null);
  };

  const submit = async () => {
    const p = pending.current;
    if (!p) return;
    setBusy(true);
    try {
      const out = await p.fn({ username, password });
      p.resolve(out);
      pending.current = null;
      setState(null);
    } catch (e) {
      if (e instanceof ApiError && e.code === 'APPROVAL_REQUIRED') setState((s) => (s ? { ...s, error: e.message } : s));
      else {
        p.reject(e);
        pending.current = null;
        setState(null);
      }
    } finally {
      setBusy(false);
      setPassword('');
    }
  };

  const dialog = (
    <Modal
      open={!!state}
      onClose={close}
      title={
        <span className="flex items-center gap-2">
          <ShieldCheck className="h-5 w-5 text-amber-600" /> Manager approval
        </span>
      }
      size="sm"
      footer={
        <>
          <Button variant="secondary" onClick={close}>
            Cancel
          </Button>
          <Button onClick={submit} loading={busy} disabled={!username || !password}>
            Approve
          </Button>
        </>
      }
    >
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">{state?.reason.replace(/^Manager approval needed: /, '')}</p>
        {state?.error && <ErrorBox error={state.error} />}
        <Field label="Manager username">
          <Input autoFocus value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="off" />
        </Field>
        <Field label="Password">
          <Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="off" />
        </Field>
        <button type="submit" className="hidden" />
      </form>
    </Modal>
  );

  return { withApproval, dialog };
}
