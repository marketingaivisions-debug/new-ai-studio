'use client';

import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Loader2 } from 'lucide-react';
import { authClient } from '@/lib/auth/browser';
import { ROLE_LABEL, type LumenRole } from '@/lib/auth/config';

type Answer = Record<string, { allowed: boolean; by_role: boolean }>;
type Row = { key: string; name: string; note: string };

const OWN_APPS: Row[] = [
  { key: 'sites.publish', name: 'Publish apps', note: 'Put their apps online and update them. Turning this off leaves sites that are already live as they are.' },
  { key: 'sites.domains', name: 'Connect custom domains', note: 'Use a domain they own for a published app.' },
];
const ADMIN: Row[] = [
  { key: 'users.view', name: 'See other people', note: 'Names, emails, sign-ins and sites of everyone. The other rights here need it, except the audit log.' },
  { key: 'users.approve', name: 'Approve sign-ups', note: 'Let new accounts in, or reject them.' },
  { key: 'users.create', name: 'Add people', note: 'Create customer accounts.' },
  { key: 'users.access', name: 'Help people sign in', note: 'Set a temporary password, mark an email as verified.' },
  { key: 'users.suspend', name: 'Suspend accounts', note: 'Block a customer, and let them back in.' },
  { key: 'users.delete', name: 'Delete accounts', note: 'Remove a customer and everything they made.' },
  { key: 'sessions.revoke', name: 'Sign people out', note: 'End a customer’s sign-in on their device.' },
  { key: 'ai.manage', name: 'Manage AI access', note: 'Pause a customer’s AI, sign out their AI plan, allow the workspace AI key.' },
  { key: 'audit.view', name: 'See the audit log', note: 'Everything admins did, with names.' },
];

function Switch({ on, label, busy, disabled, onChange }: { on: boolean; label: string; busy: boolean; disabled: boolean; onChange: (v: boolean) => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!on)}
      className={`relative shrink-0 w-[40px] h-[24px] rounded-full transition-colors disabled:opacity-60 ${on ? 'bg-[var(--lm-ink)]' : 'bg-[var(--lm-line-2,#d4d4d4)]'}`}
    >
      {busy ? (
        <Loader2 className={`absolute top-[5px] w-14 h-14 animate-spin ${on ? 'left-[21px] text-[var(--lm-bg)]' : 'left-[5px] text-white'}`} aria-hidden />
      ) : (
        <span className={`absolute top-[3px] w-[18px] h-[18px] rounded-full shadow transition-all ${on ? 'left-[19px] bg-[var(--lm-bg)]' : 'left-[3px] bg-white'}`} />
      )}
    </button>
  );
}

/**
 * The Owner's switches for one person: what they may do with their own apps, and which parts of the admin
 * panel they may use. It works the same whether or not the person connected an AI plan. The database checks
 * that only an Owner changes these, and enforces each of them.
 */
export default function PermissionsCard({
  user,
  onChanged,
}: {
  user: { id: string; email: string; role: LumenRole; ai_paused: boolean };
  onChanged: () => void;
}) {
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    setAnswer(null);
    setError('');
    authClient()!
      .rpc('admin_user_permissions', { p_user: user.id })
      .then(({ data, error }) => {
        if (!alive) return;
        if (error) setError(error.message);
        else setAnswer(data as Answer);
      });
    return () => {
      alive = false;
    };
  }, [user.id, user.role]);

  const set = async (row: Row, allowed: boolean) => {
    setBusy(row.key);
    const { data, error } = await authClient()!.rpc('admin_set_user_permission', { p_user: user.id, p_permission: row.key, p_allowed: allowed });
    setBusy(null);
    if (error) return void toast.error(error.message);
    setAnswer(data as Answer);
    toast.success(`${row.name}: ${allowed ? 'on' : 'off'} for ${user.email}.`);
    onChanged();
  };
  const setBuild = async (allowed: boolean) => {
    setBusy('build');
    const { error } = await authClient()!.rpc('admin_set_ai_paused', { p_user: user.id, p_paused: !allowed, p_reason: null });
    setBusy(null);
    if (error) return void toast.error(error.message);
    toast.success(`Build with AI: ${allowed ? 'on' : 'off'} for ${user.email}.`);
    onChanged();
  };

  const line = (key: string, name: string, note: string, on: boolean, change: (v: boolean) => void, differs = false) => (
    <li key={key} className="flex items-start justify-between gap-12 py-10">
      <div className="min-w-0">
        <div className="font-medium">
          {name}
          {differs && <span className="ml-6 inline-flex items-center h-18 px-6 rounded-full bg-[var(--lm-chip)] text-[11px] font-medium text-[var(--lm-ink-2)]">Changed</span>}
        </div>
        <p className="mt-2 text-[12px] leading-[17px] text-[var(--lm-ink-3)]">{note}</p>
      </div>
      <Switch on={on} label={`${name} for ${user.email}`} busy={busy === key} disabled={busy !== null} onChange={change} />
    </li>
  );
  const rows = (list: Row[]) =>
    list.map((r) => {
      const p = answer?.[r.key];
      return line(r.key, r.name, r.note, !!p?.allowed, (v) => set(r, v), !!p && p.allowed !== p.by_role);
    });

  return (
    <section aria-labelledby="person-permissions">
      <h3 id="person-permissions" className="mt-28 text-[13px] font-semibold">
        Permissions
      </h3>
      <div className="mt-8 rounded-12 border border-[var(--lm-line)] px-12 text-[13px]">
        {user.role === 'owner' ? (
          <p className="py-12 leading-[19px] text-[var(--lm-ink-2)]">An Owner always has every permission.</p>
        ) : error ? (
          <p role="alert" className="py-12 text-[var(--lm-danger-ink)]">
            {error}
          </p>
        ) : !answer ? (
          <p className="py-12 flex items-center gap-8 text-[var(--lm-ink-3)]">
            <Loader2 className="w-14 h-14 animate-spin" aria-hidden /> Loading permissions…
          </p>
        ) : (
          <>
            <h4 className="pt-12 text-[12px] font-medium text-[var(--lm-ink-3)]">Their own apps</h4>
            <ul className="divide-y divide-[var(--lm-line)]">
              {line('build', 'Build with AI', 'Make and change apps. When off, they can still sign in and see their projects.', !user.ai_paused, setBuild, user.ai_paused)}
              {rows(OWN_APPS)}
            </ul>
            <h4 className="pt-12 border-t border-[var(--lm-line)] text-[12px] font-medium text-[var(--lm-ink-3)]">Admin panel</h4>
            <ul className="divide-y divide-[var(--lm-line)]">{rows(ADMIN)}</ul>
            <p className="py-12 border-t border-[var(--lm-line)] text-[12px] leading-[17px] text-[var(--lm-ink-3)]">
              “Changed” means different from what the {ROLE_LABEL[user.role]} role normally has. Roles, permissions and the workspace settings stay
              with the Owner.
            </p>
          </>
        )}
      </div>
    </section>
  );
}
