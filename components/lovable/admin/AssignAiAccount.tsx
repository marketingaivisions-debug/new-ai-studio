'use client';

import { useCallback, useEffect, useId, useState } from 'react';
import { toast } from 'sonner';
import { AlertTriangle, ArrowRightLeft, Check, Loader2, UserCog, X } from 'lucide-react';
import { authClient } from '@/lib/auth/browser';

/** One AI account the Owner can choose (owner_ai_accounts). */
type Account = {
  email: string;
  holder_id: string | null;
  holder_email: string | null;
  holder_name: string | null;
  reserved: boolean;
  connected: boolean;
};
type Taken = { email: string; holder_email: string; holder_name: string | null; holder_connected: boolean };

const box = 'mt-12 rounded-10 bg-[var(--lm-chip)] px-12 py-10 text-[12px] leading-[18px] text-[var(--lm-ink-2)]';

async function call(body: Record<string, unknown>) {
  const res = await fetch('/api/admin/ai-account', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }).catch(() => null);
  const json = res ? await res.json().catch(() => ({})) : {};
  if (!res?.ok || !json.success) throw new Error(json.error || 'Something went wrong. Try again.');
  return json as { status: string; from_email?: string | null; holder_email?: string; holder_name?: string | null; holder_connected?: boolean; signOutFailed?: boolean };
}

/**
 * The Owner chooses which AI account this person uses (Admin → User management → a person → AI plan).
 * The person still connects it themselves, with their own code. An AI account belongs to one person at a
 * time; one that is in use can be moved here, which signs the other person out of it.
 */
export default function AssignAiAccount({
  userId,
  userEmail,
  approved,
  onChanged,
}: {
  userId: string;
  userEmail: string;
  approved: boolean;
  onChanged: () => void;
}) {
  const [accounts, setAccounts] = useState<Account[] | null>(null);
  const [loadError, setLoadError] = useState('');
  const [picking, setPicking] = useState(false);
  const [choice, setChoice] = useState('');
  const [other, setOther] = useState('');
  const [taken, setTaken] = useState<Taken | null>(null);
  const [busy, setBusy] = useState<null | 'assign' | 'move' | 'remove'>(null);
  const [error, setError] = useState('');
  const [confirmRemove, setConfirmRemove] = useState(false);
  const otherId = useId();

  const load = useCallback(async () => {
    setLoadError('');
    const { data, error } = await authClient()!.rpc('owner_ai_accounts');
    if (error) {
      setLoadError(error.message?.replace(/^.*?: /, '') || 'Couldn’t load the AI accounts.');
      setAccounts([]);
    } else setAccounts((data as Account[]) || []);
  }, []);

  useEffect(() => {
    setPicking(false);
    setTaken(null);
    setError('');
    setConfirmRemove(false);
    setAccounts(null);
    load();
  }, [userId, load]);

  const mine = accounts?.find((a) => a.holder_id === userId) ?? null;
  const assigned = mine?.reserved ? mine : null;
  const chosen = (choice === 'other' ? other : choice).trim().toLowerCase();

  const reset = () => {
    setPicking(false);
    setTaken(null);
    setChoice('');
    setOther('');
    setError('');
  };

  const assign = async (move: boolean) => {
    if (!chosen) return void setError('Choose an AI account, or enter its email address.');
    setError('');
    setBusy(move ? 'move' : 'assign');
    try {
      const r = await call({ userId, email: chosen, move });
      if (r.status === 'taken') {
        setTaken({ email: chosen, holder_email: r.holder_email || 'someone else', holder_name: r.holder_name ?? null, holder_connected: !!r.holder_connected });
        return;
      }
      if (r.status === 'unchanged') toast.success(`${chosen} is already assigned to ${userEmail}.`);
      else
        toast.success(
          r.status === 'moved'
            ? `${chosen} moved from ${r.from_email} to ${userEmail}. Ask them to open More, then AI, and connect it.`
            : `${chosen} assigned to ${userEmail}. Ask them to open More, then AI, and connect it.`,
        );
      if (r.signOutFailed) toast.error('Someone’s AI plan could not be signed out on the server. Use Sign out AI plan on their account.');
      reset();
      await load();
      onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong. Try again.');
    } finally {
      setBusy(null);
    }
  };

  const remove = async () => {
    setBusy('remove');
    setError('');
    try {
      await call({ userId, action: 'remove' });
      toast.success(`${userEmail} no longer has an assigned AI account.`);
      setConfirmRemove(false);
      await load();
      onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong. Try again.');
    } finally {
      setBusy(null);
    }
  };

  if (accounts === null) {
    return (
      <div className={box}>
        <span className="inline-flex items-center gap-6">
          <Loader2 className="w-14 h-14 animate-spin" aria-hidden /> Loading AI accounts…
        </span>
      </div>
    );
  }

  return (
    <div className={box} data-testid="assign-ai-account">
      <div className="flex items-start justify-between gap-8">
        <div className="min-w-0">
          <div className="font-medium text-[var(--lm-ink)]">Assigned AI account</div>
          {assigned ? (
            <p className="mt-2 break-all">
              <span className="font-medium text-[var(--lm-ink)]">{assigned.email}</span>
              {assigned.connected ? (
                <span className="ml-6 inline-flex items-center gap-4 text-[var(--lm-ok-ink)]">
                  <Check className="w-12 h-12" aria-hidden /> connected
                </span>
              ) : (
                <span className="ml-6 text-[var(--lm-warn-ink)]">waiting for them to connect it</span>
              )}
            </p>
          ) : mine ? (
            <p className="mt-2 break-all">
              None. They connected <span className="font-medium text-[var(--lm-ink)]">{mine.email}</span> themselves.
            </p>
          ) : (
            <p className="mt-2">None. They can connect any AI account that isn&apos;t in use.</p>
          )}
        </div>
        {!picking && !confirmRemove && approved && (
          <button className="lm-btn lm-btn-outline !h-30 !px-10 shrink-0" disabled={!!busy} onClick={() => setPicking(true)}>
            <UserCog className="w-14 h-14" aria-hidden /> {assigned ? 'Change' : 'Assign'}
          </button>
        )}
      </div>
      {!approved && <p className="mt-6 text-[var(--lm-ink-3)]">Approve this account first, then you can assign an AI account.</p>}
      {loadError && <p role="alert" className="mt-6 text-[var(--lm-danger-ink)]">{loadError}</p>}

      {assigned && !picking && (
        <>
          <p className="mt-6 text-[var(--lm-ink-3)]">
            They sign in to it themselves in More, then AI. While it&apos;s assigned, it stays theirs when they disconnect, and they can&apos;t connect
            a different AI account.
          </p>
          {confirmRemove ? (
            <div className="mt-8">
              <p>
                Take {assigned.email} away from {userEmail}?{' '}
                {assigned.connected ? 'They stay connected to it, but can then switch to another AI account.' : 'The AI account becomes free for anyone.'}
              </p>
              <div className="mt-8 flex gap-8">
                <button className="lm-btn lm-btn-dark !h-30 !px-10" disabled={!!busy} onClick={remove}>
                  {busy === 'remove' ? <Loader2 className="w-14 h-14 animate-spin" /> : <X className="w-14 h-14" />} Remove assignment
                </button>
                <button className="lm-btn lm-btn-outline !h-30 !px-10" disabled={!!busy} onClick={() => setConfirmRemove(false)}>
                  Keep it
                </button>
              </div>
            </div>
          ) : (
            <button className="mt-6 underline text-[var(--lm-ink-2)]" disabled={!!busy} onClick={() => setConfirmRemove(true)}>
              Remove assignment
            </button>
          )}
        </>
      )}

      {picking && !taken && (
        <fieldset className="mt-10">
          <legend className="sr-only">Choose an AI account for {userEmail}</legend>
          <ul className="space-y-6">
            {accounts
              .filter((a) => a.holder_id !== userId || !a.reserved)
              .map((a) => (
                <li key={a.email}>
                  <label className="flex items-start gap-8 cursor-pointer">
                    <input
                      type="radio"
                      name={`ai-account-${userId}`}
                      className="mt-3"
                      checked={choice === a.email}
                      onChange={() => setChoice(a.email)}
                    />
                    <span className="min-w-0 break-all">
                      <span className="text-[var(--lm-ink)]">{a.email}</span>
                      <span className="block text-[var(--lm-ink-3)]">
                        {!a.holder_id
                          ? 'Free'
                          : a.holder_id === userId
                            ? 'Connected by them now'
                            : `In use by ${a.holder_email}${a.connected ? ', connected' : ''}`}
                      </span>
                    </span>
                  </label>
                </li>
              ))}
            <li>
              <label className="flex items-start gap-8 cursor-pointer">
                <input type="radio" name={`ai-account-${userId}`} className="mt-3" checked={choice === 'other'} onChange={() => setChoice('other')} />
                <span className="text-[var(--lm-ink)]">Another AI account</span>
              </label>
              {choice === 'other' && (
                <>
                  <label htmlFor={otherId} className="sr-only">
                    Email of the AI account
                  </label>
                  <input
                    id={otherId}
                    type="email"
                    autoFocus
                    className="lm-input mt-6 !h-32 w-full"
                    placeholder="name@example.com"
                    value={other}
                    onChange={(e) => setOther(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && assign(false)}
                  />
                </>
              )}
            </li>
          </ul>
          <p className="mt-8 text-[var(--lm-ink-3)]">
            The email of the account they sign in with on the AI plan&apos;s sign-in page. Each AI account can belong to one person at a time.
          </p>
          <div className="mt-8 flex gap-8">
            <button className="lm-btn lm-btn-dark !h-30 !px-10" disabled={!!busy || !chosen} onClick={() => assign(false)}>
              {busy === 'assign' ? <Loader2 className="w-14 h-14 animate-spin" /> : <Check className="w-14 h-14" />} Assign
            </button>
            <button className="lm-btn lm-btn-outline !h-30 !px-10" disabled={!!busy} onClick={reset}>
              Cancel
            </button>
          </div>
        </fieldset>
      )}

      {taken && (
        <div className="mt-10" role="alertdialog" aria-label={`Move ${taken.email}?`}>
          <p className="flex gap-6 text-[var(--lm-warn-ink)]">
            <AlertTriangle className="w-14 h-14 shrink-0 mt-2" aria-hidden />
            <span>
              {taken.email} is in use by {taken.holder_email}
              {taken.holder_connected ? ', who is connected to it' : ''}. An AI account can belong to one person at a time.
            </span>
          </p>
          <p className="mt-6">
            Move it to {userEmail}? {taken.holder_email} is signed out of it and can&apos;t build with it any more. Then {userEmail} connects it with
            their own code.
          </p>
          <div className="mt-8 flex flex-wrap gap-8">
            <button className="lm-btn lm-btn-dark !h-30 !px-10" disabled={!!busy} onClick={() => assign(true)}>
              {busy === 'move' ? <Loader2 className="w-14 h-14 animate-spin" /> : <ArrowRightLeft className="w-14 h-14" />} Move to {userEmail}
            </button>
            <button className="lm-btn lm-btn-outline !h-30 !px-10" disabled={!!busy} onClick={() => setTaken(null)}>
              Choose another
            </button>
          </div>
        </div>
      )}

      {error && (
        <p role="alert" className="mt-8 text-[var(--lm-danger-ink)]">
          {error}
        </p>
      )}
    </div>
  );
}
