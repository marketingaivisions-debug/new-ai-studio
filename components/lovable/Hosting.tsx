'use client';

import { useEffect, useId, useRef, useState } from 'react';
import Link from 'next/link';
import { toast } from 'sonner';
import { AlertTriangle, Check, KeyRound, Loader2, RefreshCw, Server, Trash2 } from 'lucide-react';
import { confirmDialog } from '@/lib/ui/confirm';
import { CloudError, cloudCall, labelProblem, refreshCloudStatus, useCloudStatus, type Site } from '@/lib/cloud/sites-client';

// ---------- A site's address ----------

/** Answers about the name itself, so they are shown at the field where it is typed */
export const ADDRESS_CODES = new Set(['address_taken', 'address_invalid', 'address_refused']);

export interface AddressState {
  /** Nothing is known against this name. The server has the last word when the site is made. */
  ok: boolean;
  checking: boolean;
}

type Checked = { label: string; address: string; suffix: string; free: boolean; suggestion?: string };

/** What a person may type or paste: a name, or a whole address whose first part is the name */
const asLabel = (v: string) =>
  v
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/[/?#].*$/, '')
    .replace(/\..*$/, '')
    .replace(/[\s_]+/g, '-')
    .replace(/[^a-z0-9-]/g, '')
    .slice(0, 48);

/**
 * Whether a name can be a site's address: what is wrong with it as typed, and what the server says about it
 * being free. With autoPick, a taken name is replaced by the one the server suggests.
 */
export function useAddressCheck({ value, onChange, siteId, disabled, optional, autoPick, current: now }: { value: string; onChange: (label: string) => void; siteId?: string; disabled?: boolean; optional?: boolean; autoPick?: boolean; current?: string }) {
  const [checked, setChecked] = useState<Checked | null>(null);
  const [checking, setChecking] = useState(false);
  const [refused, setRefused] = useState('');
  const run = useRef(0);
  const same = !!now && value === now;
  const problem = same ? '' : value ? labelProblem(value) : optional ? '' : 'Choose a name for the address.';

  useEffect(() => {
    const mine = ++run.current;
    setRefused('');
    if (!value || problem || disabled || same) {
      setChecking(false);
      return;
    }
    setChecking(true);
    const t = setTimeout(async () => {
      try {
        const r = await cloudCall<Omit<Checked, 'label'>>('check_address', { address: value, ...(siteId ? { siteId } : {}), suggest: true });
        if (mine === run.current) setChecked({ label: value, ...r });
      } catch (e) {
        if (mine !== run.current) return;
        setChecked(null);
        // A name the server refuses is said here. A check that couldn't run doesn't block: saving checks again.
        setRefused(e instanceof CloudError && e.code === 'address_invalid' ? e.message : '');
      } finally {
        if (mine === run.current) setChecking(false);
      }
    }, 450);
    return () => clearTimeout(t);
  }, [value, siteId, problem, disabled, same]);

  const current = !same && checked && checked.label === value ? checked : null;
  const taken = !!current && !current.free;
  const ok = !problem && !refused && !taken;

  const suggestion = taken ? current?.suggestion : undefined;
  useEffect(() => {
    if (autoPick && suggestion) onChange(suggestion);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoPick, suggestion]);
  return { checked, checking, refused, same, problem, current, taken, ok };
}

/**
 * The name in a site's address, with what follows it (.vercel.app, or the workspace's own domain).
 * Says while typing whether the name is free, and offers another one when it is taken.
 */
export function AddressField({
  id,
  value,
  onChange,
  suffix,
  siteId,
  disabled,
  optional,
  autoPick,
  current: now,
  autoFocus,
  error,
  onState,
}: {
  id?: string;
  value: string;
  onChange: (label: string) => void;
  /** What follows the name, until the server says (it knows where this person's sites go) */
  suffix: string;
  /** The site whose address is being changed: its own name counts as free */
  siteId?: string;
  disabled?: boolean;
  /** Empty is fine: AI Studio then picks a name */
  optional?: boolean;
  /** The name wasn't typed by the person (it was made from the project's name): when it is taken, take the suggested one */
  autoPick?: boolean;
  /** The name the site has now: it needs no check, and nothing is said about it being free */
  current?: string;
  /** Put the cursor in the field as it appears (after the person pressed Change) */
  autoFocus?: boolean;
  /** Something the server said when the address was saved */
  error?: string;
  onState?: (s: AddressState) => void;
}) {
  const hintId = useId();
  const { checked, checking, refused, same, problem, current, taken, ok } = useAddressCheck({ value, onChange, siteId, disabled, optional, autoPick, current: now });
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!autoFocus) return;
    input.current?.focus();
    input.current?.select();
    // Only as the field appears
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    onState?.({ ok, checking });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ok, checking]);

  const shownSuffix = checked?.suffix || suffix;
  const bad = !!(error || (value && problem) || refused || taken);
  const red = 'text-[var(--lm-danger-ink)]';
  return (
    <div>
      <div
        className={`lm-input !p-0 flex items-stretch overflow-hidden focus-within:border-[var(--lm-brand)] focus-within:shadow-[0_0_0_3px_var(--lm-brand-ring)] ${
          bad ? '!border-[var(--lm-danger-line)]' : ''
        } ${disabled ? 'opacity-60' : ''}`}
      >
        <input
          id={id}
          ref={input}
          className="flex-1 min-w-0 bg-transparent px-12 text-[14px] outline-none disabled:cursor-not-allowed"
          value={value}
          onChange={(e) => onChange(asLabel(e.target.value))}
          placeholder="my-app"
          disabled={disabled}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          aria-invalid={bad}
          aria-describedby={hintId}
        />
        <span className="shrink-0 max-w-[60%] flex items-center px-12 text-[13px] text-[var(--lm-ink-3)] bg-[var(--lm-chip)] border-l border-[var(--lm-line)]">
          <span className="truncate">.{shownSuffix}</span>
        </span>
      </div>
      <div id={hintId} aria-live="polite" className="mt-4 min-h-18 text-[12px] leading-[18px] text-[var(--lm-ink-3)]">
        {error ? (
          <span className={red}>{error}</span>
        ) : same ? (
          'This is the address now. Type another name to change it.'
        ) : value && problem ? (
          <span className={red}>{problem}</span>
        ) : refused ? (
          <span className={red}>{refused}</span>
        ) : !value ? (
          optional ? (
            'Leave it empty and AI Studio picks a name.'
          ) : (
            problem
          )
        ) : checking ? (
          <span className="inline-flex items-center gap-4">
            <Loader2 className="w-12 h-12 animate-spin" aria-hidden /> Checking…
          </span>
        ) : taken && current ? (
          <span className={red}>
            {current.address} is taken.
            {current.suggestion && (
              <>
                {' '}
                Try{' '}
                <button type="button" className="underline underline-offset-2 font-medium" onClick={() => onChange(current.suggestion!)}>
                  {current.suggestion}
                </button>
              </>
            )}
          </span>
        ) : current ? (
          <span className="inline-flex items-center gap-4 text-[var(--lm-ok)]">
            <Check className="w-12 h-12" aria-hidden /> {current.address} is available
          </span>
        ) : null}
      </div>
    </div>
  );
}

// ---------- Hosting that isn't set up ----------

/** Shown where publishing would be, while this person has nowhere to publish to */
export function HostingSetup({ canManage, onUseOwn, compact }: { canManage?: boolean; onUseOwn: () => void; compact?: boolean }) {
  return (
    <div className={`rounded-14 border border-[var(--lm-line)] text-[13px] text-[var(--lm-ink-2)] ${compact ? 'bg-[var(--lm-chip)] p-14' : 'bg-[var(--lm-bg)] p-16'}`}>
      <div className="flex items-center gap-8 text-[14px] font-semibold text-[var(--lm-ink)]">
        <Server className="w-16 h-16 shrink-0" aria-hidden /> Hosting isn&apos;t set up yet
      </div>
      <p className="mt-4 leading-[19px]">
        {canManage
          ? 'Connect a hosting account once and everyone in your workspace can publish. You can also publish to your own Vercel account.'
          : 'Publishing turns on once your administrator connects hosting. You can also publish to your own Vercel account. Your app keeps working in the preview.'}
      </p>
      <div className="mt-10 flex flex-wrap gap-8">
        {canManage && (
          <Link href="/admin?tab=settings#hosting" className="lm-btn lm-btn-dark !h-32">
            Set up hosting
          </Link>
        )}
        <button type="button" className="lm-btn lm-btn-outline !h-32" onClick={onUseOwn}>
          Use my own Vercel account
        </button>
      </div>
    </div>
  );
}

// ---------- Connecting a Vercel account ----------

type Team = { id: string; name: string };
type ConnectAnswer = { connected: boolean; name?: string; hint?: string; teams?: Team[]; confirm?: number };

/** Same check as TOKEN_SHAPE in the lumen-cloud function, so a mistyped token never leaves the browser */
const looksLikeToken = (t: string) => /^[A-Za-z0-9_.-]{20,300}$/.test(t);

/**
 * Takes a Vercel access token for the workspace (admins) or for the person themselves. The server checks
 * it with Vercel, keeps it encrypted, and never sends it back. Asks which team when the token has several.
 */
export function ConnectHostingForm({
  scope,
  replacing,
  onDone,
  onCancel,
}: {
  scope: 'workspace' | 'own';
  replacing?: boolean;
  onDone: (account: { name: string; hint: string }) => void;
  onCancel?: () => void;
}) {
  const [token, setToken] = useState('');
  const [teams, setTeams] = useState<Team[] | null>(null);
  const [teamId, setTeamId] = useState('');
  const [switching, setSwitching] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const id = useId();

  async function connect(confirmed = false) {
    const value = token.trim();
    setError('');
    if (!looksLikeToken(value)) return void setError("That doesn't look like a Vercel access token. Copy it again from Vercel: Account Settings, Tokens.");
    if (teams && !teamId) return void setError('Choose the team that should hold the sites.');
    setBusy(true);
    try {
      const r = await cloudCall<ConnectAnswer>('host_connect', { scope, token: value, ...(teamId ? { teamId } : {}), ...(confirmed ? { confirm: true } : {}) });
      if (r.connected) {
        setToken('');
        setTeams(null);
        setTeamId('');
        setSwitching(null);
        refreshCloudStatus();
        onDone({ name: r.name || '', hint: r.hint || '' });
      } else if (r.teams?.length) {
        setTeams(r.teams);
        setTeamId('');
      } else if (r.confirm) {
        setSwitching(r.confirm);
      } else {
        setError('Vercel didn’t connect. Try again.');
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        connect();
      }}
    >
      <label htmlFor={id} className="text-[13px] font-medium">
        {replacing ? 'New Vercel access token' : 'Vercel access token'}
      </label>
      <div className="mt-6 flex flex-col sm:flex-row gap-8">
        <input
          id={id}
          className="lm-input sm:flex-1 min-w-0 font-mono"
          type="password"
          autoComplete="off"
          spellCheck={false}
          placeholder="Paste the token"
          value={token}
          onChange={(e) => {
            setToken(e.target.value);
            // What Vercel said belongs to the token it was asked about
            setTeams(null);
            setTeamId('');
            setSwitching(null);
            setError('');
          }}
          disabled={busy}
          aria-invalid={!!error}
          aria-describedby={`${id}-help`}
        />
        {switching === null && (
          <div className="flex gap-8">
            <button type="submit" className="lm-btn lm-btn-dark" disabled={busy || !token.trim()}>
              {busy ? <Loader2 className="w-14 h-14 animate-spin" /> : <Check className="w-14 h-14" />} {busy ? 'Checking…' : replacing ? 'Replace' : 'Connect'}
            </button>
            {onCancel && (
              <button type="button" className="lm-btn lm-btn-ghost" disabled={busy} onClick={onCancel}>
                Cancel
              </button>
            )}
          </div>
        )}
      </div>

      {teams && (
        <fieldset className="mt-10" disabled={busy}>
          <legend className="text-[13px] font-medium">This token can use several teams. Which one should hold the sites?</legend>
          <div className="mt-6 flex flex-col gap-4">
            {teams.map((t) => (
              <label key={t.id} className="flex items-center gap-8 text-[13px]">
                <input type="radio" name={`${id}-team`} value={t.id} checked={teamId === t.id} onChange={() => setTeamId(t.id)} />
                {t.name}
              </label>
            ))}
          </div>
        </fieldset>
      )}

      {switching !== null && (
        <div role="alert" className="mt-10 rounded-12 border border-[var(--lm-warn-line)] bg-[var(--lm-warn-bg)] p-12 text-[13px] leading-[19px] text-[var(--lm-warn-ink)]">
          <div className="flex gap-6">
            <AlertTriangle className="w-14 h-14 shrink-0 mt-2" aria-hidden />
            <span>
              {switching} {switching === 1 ? 'site is' : 'sites are'} already in the account connected now. {switching === 1 ? 'It stays' : 'They stay'} online there, but
              AI Studio can no longer update {switching === 1 ? 'it' : 'them'} after you switch to this other account.
            </span>
          </div>
          <div className="mt-10 flex flex-wrap gap-8">
            <button type="button" className="lm-btn lm-btn-dark !h-32" disabled={busy} onClick={() => connect(true)}>
              {busy && <Loader2 className="w-14 h-14 animate-spin" />} Switch anyway
            </button>
            <button
              type="button"
              className="lm-btn lm-btn-ghost !h-32"
              disabled={busy}
              onClick={() => {
                setSwitching(null);
                setToken('');
                onCancel?.();
              }}
            >
              Keep the current account
            </button>
          </div>
        </div>
      )}

      {error && (
        <p role="alert" className="mt-6 text-[12px] text-[var(--lm-danger-ink)]">
          {error}
        </p>
      )}
      <p id={`${id}-help`} className="mt-6 text-[12px] leading-[18px] text-[var(--lm-ink-3)]">
        Create a token in{' '}
        <a href="https://vercel.com/account/settings/tokens" target="_blank" rel="noreferrer" className="underline">
          Vercel, under Account Settings, Tokens
        </a>
        . For its scope, choose the team that should hold the sites. If it has an end date, publishing stops on that day until you connect a new token. AI Studio
        checks the token with Vercel, keeps it encrypted, and never shows it again, not even to you.
      </p>
    </form>
  );
}

// ---------- The Hosting tab of the Publish window ----------

/** Where this person's sites are published, and their own Vercel account when they want to use one */
export function HostingSettings({ site }: { site: Site | null }) {
  const cloud = useCloudStatus();
  const [replacing, setReplacing] = useState(false);
  const [busy, setBusy] = useState(false);

  if (cloud === undefined) {
    return (
      <div className="flex items-center gap-8 text-[13px] text-[var(--lm-ink-3)] py-24 justify-center">
        <Loader2 className="w-14 h-14 animate-spin" /> Checking hosting…
      </div>
    );
  }
  if (cloud === null) return <CloudUnreachable />;
  const own = cloud.own ?? null;
  // Said only when the open site isn't where new sites go, or can't be reached there any more
  const where = !site
    ? ''
    : site.hosting === 'own'
      ? own
        ? ''
        : 'is in the Vercel account you disconnected. Connect that account again to update it.'
      : !cloud.workspace
        ? `is in the workspace’s hosting, which isn’t connected now. ${cloud.canManage ? 'Connect it again under Admin, Settings to update the site.' : 'Your administrator needs to connect it again before you can update the site.'}`
        : own
          ? 'is in the workspace’s hosting and stays there.'
          : '';

  async function disconnect() {
    const ok = await confirmDialog({
      title: 'Disconnect your Vercel account?',
      message: cloud?.workspace
        ? 'New sites go to the workspace’s hosting again. Sites that are in your Vercel account stay online, but you can’t update them from AI Studio until you connect the account again.'
        : 'You won’t be able to publish until hosting is connected again. Sites that are in your Vercel account stay online, but you can’t update them from AI Studio until you connect the account again.',
      confirmLabel: 'Disconnect',
      danger: true,
    });
    if (!ok) return;
    setBusy(true);
    try {
      await cloudCall('host_disconnect', { scope: 'own' });
      refreshCloudStatus();
      setReplacing(false);
      toast.success('Your Vercel account is disconnected');
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-14">
      <div className="rounded-14 border border-[var(--lm-line)] p-14">
        <div className="text-[12px] text-[var(--lm-ink-3)] font-medium">New sites are published to</div>
        <div className="mt-2 text-[15px] font-semibold">{own ? `Your Vercel account${own.name ? `: ${own.name}` : ''}` : cloud.workspace ? 'The workspace’s hosting' : 'Nowhere yet'}</div>
        <p className="mt-2 text-[12px] leading-[18px] text-[var(--lm-ink-3)]">
          {own
            ? 'You see these sites in Vercel too, and Vercel bills you for them.'
            : cloud.workspace
              ? cloud.canManage
                ? 'It is set up for everyone under Admin, Settings.'
                : 'Your administrator set this up. There is nothing you need to do.'
              : 'Connect your own Vercel account below, or ask your administrator to set up hosting for everyone.'}
        </p>
        {site && where && (
          <p className="mt-8 text-[12px] leading-[18px] text-[var(--lm-ink-2)]">
            This site ({site.name}) {where}
          </p>
        )}
      </div>

      <div className="rounded-14 border border-[var(--lm-line)] p-14">
        <div className="flex items-start gap-10">
          <div className="w-32 h-32 rounded-10 bg-[var(--lm-chip)] flex items-center justify-center shrink-0">
            <KeyRound className="w-16 h-16" aria-hidden />
          </div>
          <div className="min-w-0">
            <h3 className="text-[14px] font-semibold">Your own Vercel account</h3>
            <p className="mt-2 text-[13px] leading-[19px] text-[var(--lm-ink-2)]">
              {cloud.workspace ? 'Optional. ' : ''}Connect it and the sites you make from now on are published to your own Vercel account. Sites you already published stay where they are.
            </p>
          </div>
        </div>

        {own && (
          <div className="mt-12 rounded-12 border border-[var(--lm-line)] p-12 text-[13px]">
            <div className="flex flex-wrap items-center gap-8">
              <span className="inline-flex items-center h-22 px-8 rounded-full text-[12px] font-medium bg-[var(--lm-ok-bg)] text-[var(--lm-ok-ink)]">Connected</span>
              <span className="font-medium truncate">{own.name || 'Vercel account'}</span>
              {own.hint && <span className="text-[var(--lm-ink-3)]">Token ending in {own.hint.replace(/^•+/, '')}</span>}
            </div>
            {!replacing && (
              <div className="mt-10 flex flex-wrap gap-8">
                <button type="button" className="lm-btn lm-btn-outline !h-32" disabled={busy} onClick={() => setReplacing(true)}>
                  <RefreshCw className="w-14 h-14" /> Replace token
                </button>
                <button type="button" className="lm-btn lm-btn-ghost !h-32 !text-[var(--lm-danger-ink)]" disabled={busy} onClick={disconnect}>
                  {busy ? <Loader2 className="w-14 h-14 animate-spin" /> : <Trash2 className="w-14 h-14" />} Disconnect
                </button>
              </div>
            )}
          </div>
        )}

        {(!own || replacing) && (
          <div className="mt-12">
            <ConnectHostingForm
              scope="own"
              replacing={!!own}
              onCancel={own ? () => setReplacing(false) : undefined}
              onDone={(a) => {
                setReplacing(false);
                toast.success('Your Vercel account is connected', { description: a.name || undefined });
              }}
            />
          </div>
        )}
      </div>

      {cloud.canManage && (
        <Link href="/admin?tab=settings#hosting" className="text-[13px] text-[var(--lm-ink-2)] hover:text-[var(--lm-ink)]">
          Hosting for the whole workspace →
        </Link>
      )}
    </div>
  );
}

/** When asking about hosting failed (offline, or the service is down): say so, and let them ask again */
/** Shown where publishing would be, when the Owner switched it off for this person */
export function PublishingOff({ live }: { live?: boolean }) {
  return (
    <div role="status" className="rounded-14 border border-[var(--lm-line)] bg-[var(--lm-chip)] p-14 text-[13px] text-[var(--lm-ink-2)]">
      <div className="text-[14px] font-semibold text-[var(--lm-ink)]">Publishing is turned off for your account</div>
      <p className="mt-4 leading-[19px]">
        {live ? 'Your site stays online as it is. ' : 'Your app keeps working in the preview. '}Ask the owner of this workspace to turn publishing on.
      </p>
    </div>
  );
}

export function CloudUnreachable() {
  return (
    <div role="alert" className="rounded-14 border border-[var(--lm-line)] bg-[var(--lm-bg)] p-16 text-[13px] text-[var(--lm-ink-2)]">
      <div className="flex items-center gap-8 text-[14px] font-semibold text-[var(--lm-ink)]">
        <AlertTriangle className="w-16 h-16 shrink-0" aria-hidden /> Couldn&apos;t reach Studio Cloud
      </div>
      <p className="mt-4">Check your connection, then try again.</p>
      <button type="button" className="lm-btn lm-btn-outline !h-32 mt-10" onClick={refreshCloudStatus}>
        <RefreshCw className="w-14 h-14" /> Try again
      </button>
    </div>
  );
}
