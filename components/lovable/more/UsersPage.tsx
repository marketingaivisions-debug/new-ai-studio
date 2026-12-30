'use client';

import InfoTip from '@/components/lovable/guide/InfoTip';
import { brand } from '@/config/brand';
import { useState } from 'react';
import { toast } from 'sonner';
import { ChevronRight, KeyRound, Mail, Plus, Settings2, Shield, ShieldOff, Sparkles, Trash2, Users as People, Wand2, X } from 'lucide-react';
import { notifyBackendChanged, ownerCall, useBackendInfo } from '@/lib/cloud/backend-client';
import { dateTime, myTimeZone, num, useOwner, useSettled, type AuthSettings, type UserRow } from '@/lib/cloud/more-client';
import { confirmDialog } from '@/lib/ui/confirm';
import { ChartCard, COLORS, DayChart } from './charts';
import { useCloudGate } from './cloud';
import { useMore } from './context';
import { Card, Empty, ErrorNote, Field, Loading, Modal, Page, Pager, Pill, presetRange, RefreshButton, SearchBox, Select, Spinner, SwitchRow, Table, TD, TH } from './ui';

/** More › Cloud › Users: the people who signed up, and how people may sign in */
export default function UsersPage() {
  const { view } = useMore();
  const gate = useCloudGate('People can sign up to your app, and their accounts are listed here.');
  if (gate) {
    return (
      <Page title="Users" guide="users" sub="The people who made an account in the app you built. Help someone who can’t sign in, add a member yourself or make a colleague an admin.">
        {gate}
      </Page>
    );
  }
  return view === 'settings' ? <Auth /> : <UserList />;
}

// ---------------------------------------------------------------- accounts

type Period = '7d' | '30d' | '90d';

function UserList() {
  const { backendId, go, ask } = useMore();
  const { info } = useBackendInfo(backendId);
  const [period, setPeriod] = useState<Period>('30d');
  const { from, to } = presetRange(period);
  const signups = useOwner<{ days: { day: string; count: number }[] }>('signups', { appId: backendId, from, to, tz: myTimeZone() });
  const [search, setSearch] = useState('');
  const settled = useSettled(search.trim());
  const [page, setPage] = useState(1);
  const [size, setSize] = useState(25);
  const { data, error, loading, reload } = useOwner<{ users: UserRow[]; total: number }>('users', { appId: backendId, search: settled, page, size });
  const [adding, setAdding] = useState(false);
  const [password, setPassword] = useState<UserRow | null>(null);
  const [busy, setBusy] = useState('');
  const least = info?.features?.minPassword ?? 8;
  const days = signups.data?.days ?? [];
  const total = days.reduce((n, d) => n + Number(d.count), 0);

  const refresh = () => {
    reload();
    signups.reload();
  };
  const act = async (u: UserRow, action: string, payload: Record<string, unknown>, done: string) => {
    setBusy(u.id);
    try {
      await ownerCall(action, { appId: backendId, userId: u.id, ...payload });
      toast.success(done);
      refresh();
      notifyBackendChanged();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy('');
    }
  };
  const who = (u: UserRow) => u.name || u.email || 'Guest';
  const admin = async (u: UserRow) => {
    if (!u.is_admin && !(await confirmDialog({ title: `Make ${who(u)} an admin?`, message: 'Admins of your app can read and change everything it keeps, also what is private to others.', confirmLabel: 'Make admin' }))) return;
    act(u, 'set_admin', { admin: !u.is_admin }, u.is_admin ? `${who(u)} is no longer an admin` : `${who(u)} is an admin now`);
  };
  const remove = async (u: UserRow) => {
    if (await confirmDialog({ title: `Delete ${u.is_guest ? 'this guest' : who(u)}?`, message: 'They can’t sign in any more. What they added to your app stays, but no longer belongs to anyone.', confirmLabel: 'Delete', danger: true })) act(u, 'delete_user', {}, 'Account deleted');
  };

  return (
    <Page
      title="Users"
      guide="users"
      sub="The people who made an account in the app you built. Help someone who can’t sign in, add a member yourself or make a colleague an admin."
      actions={
        <>
          <button type="button" className="lm-btn lm-btn-outline" onClick={() => go('users', 'settings')}>
            <Settings2 className="w-14 h-14" /> Auth settings
          </button>
          <button type="button" className="lm-btn lm-btn-dark" onClick={() => setAdding(true)}>
            <Plus className="w-14 h-14" /> Add user
          </button>
        </>
      }
    >
      <ChartCard
        title="Sign-ups"
        busy={signups.loading}
        right={
          <Select
            label="Period"
            className="!h-30 !text-[12px]"
            value={period}
            onChange={(v) => setPeriod(v as Period)}
            options={[
              { value: '7d', label: 'Last 7 days' },
              { value: '30d', label: 'Last 30 days' },
              { value: '90d', label: 'Last 90 days' },
            ]}
          />
        }
        table={() => ({ head: ['Day', 'Sign-ups'], rows: days.map((d) => [d.day, num(Number(d.count))]) })}
        above={
          signups.data && (
            <p className="mb-8 text-[13px] text-[var(--lm-ink-2)]">
              <strong className="text-[22px] font-semibold text-[var(--lm-ink)] tabular-nums">{num(total)}</strong> {total === 1 ? 'new account' : 'new accounts'}
            </p>
          )
        }
      >
        {signups.error ? (
          <ErrorNote text={signups.error} onRetry={signups.reload} />
        ) : signups.data ? (
          <DayChart kind="bars" height={170} label="Sign-ups by day" days={days.map((d) => d.day)} series={[{ name: 'sign-ups', color: COLORS[0], values: days.map((d) => Number(d.count)) }]} />
        ) : (
          <Loading label="Loading sign-ups" />
        )}
      </ChartCard>

      {error && <ErrorNote text={error} onRetry={reload} />}
      <Card>
        <div className="flex items-center gap-8">
          <SearchBox
            className="flex-1 max-w-[360px]"
            placeholder="Search by name or email"
            value={search}
            onChange={(v) => {
              setSearch(v);
              setPage(1);
            }}
          />
          <span className="ml-auto" />
          <RefreshButton loading={loading} onClick={refresh} />
        </div>
        <div className={`mt-12 transition-opacity ${loading && data ? 'opacity-60' : ''}`}>
          {!data ? (
            !error && <Loading label="Loading accounts" />
          ) : !data.users.length ? (
            <Empty
              icon={<People className="w-20 h-20" />}
              title={settled ? 'Nobody found' : 'No accounts yet'}
              action={
                !settled && (
                  <button type="button" className="lm-btn lm-btn-outline" onClick={() => ask('Let people sign up and sign in to my app with their email address, and show who is signed in.')}>
                    <Sparkles className="w-14 h-14" /> Ask AI to add sign-in
                  </button>
                )
              }
            >
              {settled ? `No account matches “${settled}”.` : 'When someone signs up to your app, they appear here.'}
            </Empty>
          ) : (
            <>
              <Table label="Accounts" minWidth={640}>
                <thead>
                  <tr>
                    {['Name', 'Signs in with', 'Signed up', 'Last signed in', ''].map((h) => (
                      <th key={h} scope="col" className={TH}>
                        {h || <span className="lm-sr-only">Actions</span>}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {data.users.map((u) => (
                    <tr key={u.id}>
                      <td className={`${TD} max-w-[260px]`}>
                        <div className="flex items-center gap-8">
                          <span className="truncate font-medium">{who(u)}</span>
                          {u.is_admin && <Pill tone="brand">Admin</Pill>}
                        </div>
                        {u.name && u.email && <div className="truncate text-[12px] text-[var(--lm-ink-3)]">{u.email}</div>}
                      </td>
                      <td className={TD}>
                        <Pill>{u.is_guest ? 'Guest, no account' : 'Email'}</Pill>
                      </td>
                      <td className={`${TD} whitespace-nowrap text-[var(--lm-ink-2)]`}>{dateTime(u.created_at)}</td>
                      <td className={`${TD} whitespace-nowrap text-[var(--lm-ink-2)]`}>{u.last_sign_in_at ? dateTime(u.last_sign_in_at) : 'Never'}</td>
                      <td className={`${TD} whitespace-nowrap text-right`}>
                        {busy === u.id ? (
                          <Spinner />
                        ) : (
                          <>
                            {!u.is_guest && (
                              <>
                                <button type="button" className="lm-btn lm-btn-ghost !h-28 !w-28 !px-0" onClick={() => admin(u)} title={u.is_admin ? 'Take admin away' : 'Make admin'} aria-label={u.is_admin ? `Take admin away from ${who(u)}` : `Make ${who(u)} an admin`}>
                                  {u.is_admin ? <ShieldOff className="w-14 h-14" /> : <Shield className="w-14 h-14" />}
                                </button>
                                <button type="button" className="lm-btn lm-btn-ghost !h-28 !w-28 !px-0" onClick={() => setPassword(u)} title="Set a new password" aria-label={`Set a new password for ${who(u)}`}>
                                  <KeyRound className="w-14 h-14" />
                                </button>
                              </>
                            )}
                            <button type="button" className="lm-btn lm-btn-ghost !h-28 !w-28 !px-0" onClick={() => remove(u)} title="Delete" aria-label={`Delete ${who(u)}`}>
                              <Trash2 className="w-14 h-14" />
                            </button>
                          </>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </Table>
              <Pager
                page={page}
                size={size}
                total={data.total}
                onPage={setPage}
                onSize={(n) => {
                  setSize(n);
                  setPage(1);
                }}
                noun={data.total === 1 ? 'account' : 'accounts'}
              />
            </>
          )}
        </div>
      </Card>

      {adding && (
        <AddUser
          least={least}
          onClose={() => setAdding(false)}
          onDone={() => {
            setAdding(false);
            refresh();
            notifyBackendChanged();
          }}
        />
      )}
      {password && <NewPassword user={password} least={least} onClose={() => setPassword(null)} />}
    </Page>
  );
}

/** A password that is easy to read out: no letters that look alike */
function makePassword(length: number) {
  const signs = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ23456789';
  const out: string[] = [];
  while (out.length < length) {
    for (const b of crypto.getRandomValues(new Uint8Array(32))) if (b < signs.length * 4 && out.length < length) out.push(signs[b % signs.length]);
  }
  return out.join('');
}

function PasswordField({ value, onChange, least, label }: { value: string; onChange: (v: string) => void; least: number; label: string }) {
  return (
    <Field label={label} hint={`At least ${least} characters. ${brand.shortName} doesn’t send it: give it to them yourself.`}>
      <span className="flex gap-8">
        <input className="lm-input font-mono" autoComplete="off" spellCheck={false} maxLength={200} value={value} onChange={(e) => onChange(e.target.value)} />
        <button type="button" className="lm-btn lm-btn-outline !h-38" onClick={() => onChange(makePassword(Math.max(14, least)))}>
          <Wand2 className="w-14 h-14" /> Make one
        </button>
      </span>
    </Field>
  );
}

function AddUser({ least, onClose, onDone }: { least: number; onClose: () => void; onDone: () => void }) {
  const { backendId } = useMore();
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [admin, setAdmin] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError('');
    try {
      await ownerCall('add_user', { appId: backendId, email: email.trim(), name: name.trim(), password, admin });
      toast.success('Account made', { description: 'They can sign in to your app right away.' });
      onDone();
    } catch (err) {
      setError((err as Error).message);
      setSaving(false);
    }
  };
  return (
    <Modal open onClose={onClose} title="Add user" sub="Makes an account in your app, without the person signing up.">
      <form onSubmit={save} className="flex flex-col gap-14">
        <Field label="Email" hint="They sign in with this address.">
          <input className="lm-input" type="email" autoComplete="off" required maxLength={254} value={email} onChange={(e) => setEmail(e.target.value)} />
        </Field>
        <Field label="Name" optional>
          <input className="lm-input" autoComplete="off" maxLength={120} value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <PasswordField label="Password" least={least} value={password} onChange={setPassword} />
        <SwitchRow title="Admin of the app" hint="Can read and change everything your app keeps." on={admin} onChange={setAdmin} />
        {error && (
          <p role="alert" className="text-[13px] text-[var(--lm-danger-ink)]">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-8">
          <button type="button" className="lm-btn lm-btn-outline" onClick={onClose}>
            Cancel
          </button>
          <button className="lm-btn lm-btn-dark" disabled={saving || !email.trim() || password.length < least}>
            {saving && <Spinner />} Add user
          </button>
        </div>
      </form>
    </Modal>
  );
}

function NewPassword({ user, least, onClose }: { user: UserRow; least: number; onClose: () => void }) {
  const { backendId } = useMore();
  const [password, setPassword] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError('');
    try {
      await ownerCall('set_password', { appId: backendId, userId: user.id, password });
      toast.success('Password changed');
      onClose();
    } catch (err) {
      setError((err as Error).message);
      setSaving(false);
    }
  };
  return (
    <Modal open onClose={onClose} title="Set a new password" sub={`For ${user.name || user.email}. They are signed out everywhere and sign in again with the new one.`}>
      <form onSubmit={save} className="flex flex-col gap-14">
        <PasswordField label="New password" least={least} value={password} onChange={setPassword} />
        {error && (
          <p role="alert" className="text-[13px] text-[var(--lm-danger-ink)]">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-8">
          <button type="button" className="lm-btn lm-btn-outline" onClick={onClose}>
            Cancel
          </button>
          <button className="lm-btn lm-btn-dark" disabled={saving || password.length < least}>
            {saving && <Spinner />} Set password
          </button>
        </div>
      </form>
    </Modal>
  );
}

// ---------------------------------------------------------------- how people sign in

interface AuthAnswer {
  settings: AuthSettings;
  /** The site's own addresses: always allowed */
  own: string[];
}

function Auth() {
  const { backendId, go } = useMore();
  const { data, error, reload, setData } = useOwner<AuthAnswer>('auth_settings', { appId: backendId });
  const [email, setEmail] = useState(false);

  /** Shows the change at once and puts it back if it couldn't be saved */
  const save = async (change: Partial<AuthSettings>) => {
    const before = data!.settings;
    setData((d) => ({ ...d, settings: { ...d.settings, ...change } }));
    try {
      const next = await ownerCall<AuthAnswer>('save_auth_settings', { appId: backendId, settings: change });
      setData(() => next);
      notifyBackendChanged();
      return true;
    } catch (e) {
      setData((d) => ({ ...d, settings: before }));
      toast.error((e as Error).message);
      return false;
    }
  };
  const s = data?.settings;

  return (
    <Page title="Auth settings" guide="auth-settings" sub="Choose how people sign in to your app and whether new people may join. Keep it open for everyone, or close registration for a private group." back={{ label: 'Users', onClick: () => go('users') }}>
      {error && <ErrorNote text={error} onRetry={reload} />}
      {!s ? (
        !error && (
          <Card>
            <Loading label="Loading settings" />
          </Card>
        )
      ) : (
        <>
          <h3 className="text-[14px] font-semibold -mb-6">Sign-in methods</h3>
          <button type="button" className="lm-card w-full px-14 py-12 flex items-center gap-12 text-left hover:border-[var(--lm-line-2)] transition-colors" onClick={() => setEmail(true)}>
            <span className="w-34 h-34 rounded-8 bg-[var(--lm-chip)] flex items-center justify-center shrink-0" aria-hidden>
              <Mail className="w-15 h-15" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-[14px] font-medium">Email</span>
              <span className="block text-[12px] text-[var(--lm-ink-3)]">An email address and a password of at least {s.minPassword} characters.</span>
            </span>
            <Pill tone={s.email ? 'brand' : 'off'}>{s.email ? 'Enabled' : 'Off'}</Pill>
            <ChevronRight className="w-14 h-14 text-[var(--lm-ink-3)]" aria-hidden />
          </button>

          <Card title="Who can sign in">
            <div className="mt-4 divide-y divide-[var(--lm-line)] -mb-10">
              <SwitchRow title="Allow new sign-ups" hint="Turn this off to close registration. People who already have an account keep signing in." on={s.signups} onChange={(on) => save({ signups: on })} disabled={!s.email} />
              <SwitchRow title="Anonymous users" hint="Visitors can start as a guest, without an account. What they save stays theirs when they sign up later." on={s.guests} onChange={(on) => save({ guests: on })} />
            </div>
          </Card>

          <details className="group lm-card" open={!!s.siteUrl || s.redirects.length > 0}>
            <summary className="list-none cursor-pointer select-none flex items-center justify-between gap-12 p-18 [&::-webkit-details-marker]:hidden">
              <h3 className="text-[14px] font-semibold">Advanced</h3>
              <ChevronRight className="w-14 h-14 text-[var(--lm-ink-3)] transition-transform group-open:rotate-90" aria-hidden />
            </summary>
            <div className="px-18 pb-18 flex flex-col gap-20">
              <SiteUrl value={s.siteUrl} placeholder={data.own[0]} onSave={(siteUrl) => save({ siteUrl })} />
              <Redirects own={data.own} list={s.redirects} onSave={(redirects) => save({ redirects })} />
            </div>
          </details>

          {email && <EmailMethod settings={s} onClose={() => setEmail(false)} onSave={save} />}
        </>
      )}
    </Page>
  );
}

function EmailMethod({ settings, onClose, onSave }: { settings: AuthSettings; onClose: () => void; onSave: (change: Partial<AuthSettings>) => Promise<boolean> }) {
  const [on, setOn] = useState(settings.email);
  const [least, setLeast] = useState(String(settings.minPassword));
  const [saving, setSaving] = useState(false);
  const n = Number(least);
  const bad = !Number.isInteger(n) || n < 8 || n > 64;
  return (
    <Modal open onClose={onClose} title="Email" sub="People sign in with their email address and a password they choose.">
      <form
        className="flex flex-col gap-10"
        onSubmit={async (e) => {
          e.preventDefault();
          setSaving(true);
          if (await onSave({ email: on, minPassword: n })) onClose();
          else setSaving(false);
        }}
      >
        <SwitchRow title="Email sign-in" hint={on ? undefined : 'Nobody can sign in with an email address while this is off, also people who have an account.'} on={on} onChange={setOn} />
        <Field label="Shortest password" hint="Passwords people already have keep working." error={bad ? 'Choose a number from 8 to 64.' : undefined}>
          <input className="lm-input !w-[110px]" type="number" min={8} max={64} value={least} onChange={(e) => setLeast(e.target.value)} />
        </Field>
        <div className="mt-6 flex justify-end gap-8">
          <button type="button" className="lm-btn lm-btn-outline" onClick={onClose}>
            Cancel
          </button>
          <button className="lm-btn lm-btn-dark" disabled={saving || bad}>
            {saving && <Spinner />} Save
          </button>
        </div>
      </form>
    </Modal>
  );
}

function SiteUrl({ value, placeholder, onSave }: { value: string; placeholder?: string; onSave: (v: string) => Promise<boolean> }) {
  const [text, setText] = useState(value);
  const [saving, setSaving] = useState(false);
  return (
    <form
      className="flex flex-wrap items-end justify-between gap-12"
      onSubmit={async (e) => {
        e.preventDefault();
        setSaving(true);
        await onSave(text.trim());
        setSaving(false);
      }}
    >
      <label className="flex-1 min-w-[240px]">
        <span className="block text-[13px] font-medium">Site URL</span>
        <span className="block mt-2 text-[12px] leading-[18px] text-[var(--lm-ink-3)]">Where people land after a payment when your app doesn’t name a page of its own.</span>
        <input className="lm-input mt-8 font-mono !text-[12px]" inputMode="url" placeholder={placeholder || 'https://your-app.com'} maxLength={300} spellCheck={false} value={text} onChange={(e) => setText(e.target.value)} />
      </label>
      <button className="lm-btn lm-btn-outline !h-38" disabled={saving || text.trim() === value}>
        {saving && <Spinner />} Save
      </button>
    </form>
  );
}

function Redirects({ own, list, onSave }: { own: string[]; list: string[]; onSave: (v: string[]) => Promise<boolean> }) {
  const [text, setText] = useState('');
  const [saving, setSaving] = useState(false);
  const save = async (next: string[]) => {
    setSaving(true);
    const ok = await onSave(next);
    setSaving(false);
    return ok;
  };
  return (
    <div>
      <div className="text-[13px] font-medium">
        Redirect URLs <InfoTip about="Redirect URLs">Web addresses people may be sent back to after they sign in or click a link in an email. Any other address is refused, so nobody can send your visitors to a fake site.</InfoTip>
      </div>
      <p className="mt-2 text-[12px] leading-[18px] text-[var(--lm-ink-3)]">Where people may be sent back to after a payment. An address that isn’t here is the usual reason a checkout doesn’t start. End one with /* to allow every page under it.</p>
      <div className="mt-10 rounded-12 border border-[var(--lm-line)] overflow-hidden">
        <div className="px-12 h-34 flex items-center text-[12px] text-[var(--lm-ink-2)] bg-[var(--lm-chip)]">Allowed addresses ({list.length}/50)</div>
        <ul className="divide-y divide-[var(--lm-line)]">
          {own.map((u) => (
            <li key={u} className="flex items-center gap-8 px-12 py-8">
              <span className="font-mono text-[12px] truncate">{`${u}/*`}</span> <Pill>{brand.shortName}</Pill>
            </li>
          ))}
          {list.map((u) => (
            <li key={u} className="flex items-center justify-between gap-8 px-12 py-4">
              <span className="font-mono text-[12px] truncate">{u}</span>
              <button type="button" className="lm-btn lm-btn-ghost !h-28 !w-28 !px-0" disabled={saving} onClick={() => save(list.filter((x) => x !== u))} aria-label={`Remove ${u}`} title="Remove">
                <X className="w-13 h-13" />
              </button>
            </li>
          ))}
          {!own.length && !list.length && <li className="px-12 py-10 text-[12px] text-[var(--lm-ink-3)]">Your site’s own address appears here when you publish.</li>}
        </ul>
        <form
          className="flex gap-8 p-10 border-t border-[var(--lm-line)]"
          onSubmit={async (e) => {
            e.preventDefault();
            if (text.trim() && (await save([...list, text.trim()]))) setText('');
          }}
        >
          <input className="lm-input !h-34 font-mono !text-[12px]" inputMode="url" aria-label="Another address" placeholder="https://your-app.com/thanks/*" maxLength={300} spellCheck={false} value={text} onChange={(e) => setText(e.target.value)} />
          <button className="lm-btn lm-btn-outline !h-34" disabled={saving || !text.trim() || list.length >= 50}>
            {saving ? <Spinner /> : 'Add URL'}
          </button>
        </form>
      </div>
    </div>
  );
}
