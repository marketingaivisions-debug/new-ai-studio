'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { ShieldCheck } from 'lucide-react';
import { notifyBackendChanged, ownerCall, type Connection, type ToolInfo, type Toolkit } from '@/lib/cloud/backend-client';
import { useSettled } from '@/lib/cloud/more-client';
import { useLumenProfile } from '@/lib/auth/browser';
import { confirmDialog } from '@/lib/ui/confirm';
import { TurnOnCloud, useMore } from './context';
import { ErrorNote, Field, Loading, Modal, Pill, SearchBox, Spinner } from './ui';

/** What Connectors and Git share: the person's signed-in accounts, and the window that allows an action. */

export const ACCESS: { value: 'anyone' | 'signed_in' | 'admins'; label: string; hint: string }[] = [
  { value: 'signed_in', label: 'Signed-in visitors', hint: 'People who signed up to your app.' },
  { value: 'admins', label: 'App admins only', hint: 'People you made admin under Cloud, Users.' },
  { value: 'anyone', label: 'Anyone', hint: 'Every visitor, even without an account. Fix the recipient or channel below.' },
];

export const CONNECTION_STATUS: Record<string, { label: string; tone: 'ok' | 'warn' | 'bad' | 'off' }> = {
  ACTIVE: { label: 'Connected', tone: 'ok' },
  INITIATED: { label: 'Waiting for sign-in', tone: 'warn' },
  EXPIRED: { label: 'Expired, reconnect', tone: 'bad' },
  FAILED: { label: 'Failed, reconnect', tone: 'bad' },
  INACTIVE: { label: 'Turned off', tone: 'off' },
};

/** The person's own accounts (Gmail, Slack, GitHub…), and the sign-in window that adds one */
export function useConnections(on: boolean) {
  const [connections, setConnections] = useState<Connection[] | null>(null);
  const [connecting, setConnecting] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);

  const load = useCallback(async (refresh = false) => {
    try {
      const { connections } = await ownerCall<{ connections: Connection[] }>('connections', { refresh });
      setConnections(connections);
    } catch (e) {
      toast.error((e as Error).message);
      setConnections((c) => c ?? []);
    }
  }, []);

  useEffect(() => {
    if (on) load(true);
  }, [on, load]);

  // The sign-in window tells us when it is done
  useEffect(() => {
    const heard = (e: MessageEvent) => {
      if (e.origin !== window.location.origin || e.data?.type !== 'lumen-integration') return;
      setConnecting(null);
      load(true).then(() => e.data.status === 'success' && toast.success('Connected'));
    };
    window.addEventListener('message', heard);
    return () => {
      window.removeEventListener('message', heard);
      if (timer.current) clearInterval(timer.current);
    };
  }, [load]);

  const connect = async (toolkit: string) => {
    // Open the window now, while the click still counts, then send it to the sign-in page
    const popup = window.open('about:blank', 'lumen-connect', 'width=560,height=760');
    setConnecting(toolkit);
    try {
      const { redirectUrl } = await ownerCall<{ redirectUrl: string }>('connect', { toolkit, callbackUrl: `${window.location.origin}/integrations/callback` });
      if (!/^https:\/\//.test(redirectUrl)) throw new Error('The sign-in service returned an unexpected address.');
      if (!popup || popup.closed) {
        setConnecting(null);
        toast('Allow pop-ups to connect', {
          description: 'Your browser blocked the sign-in window.',
          action: { label: 'Open sign-in', onClick: () => window.open(redirectUrl, '_blank', 'noopener') },
        });
        load();
        return;
      }
      popup.location.href = redirectUrl;
      load();
      if (timer.current) clearInterval(timer.current);
      timer.current = setInterval(() => {
        if (!popup.closed) return;
        if (timer.current) clearInterval(timer.current);
        setConnecting(null);
        load(true);
      }, 800);
    } catch (e) {
      popup?.close();
      setConnecting(null);
      toast.error((e as Error).message);
    }
  };

  const disconnect = async (toolkit: string, name: string) => {
    if (!(await confirmDialog({ title: `Disconnect ${name}?`, message: 'Every app you built stops using it, and the actions you allowed for it are removed.', confirmLabel: 'Disconnect', danger: true }))) return;
    try {
      await ownerCall('disconnect', { toolkit });
      await load();
      notifyBackendChanged();
      toast.success(`${name} disconnected`);
    } catch (e) {
      toast.error((e as Error).message);
    }
  };

  return { connections, connecting, load, connect, disconnect };
}

/** Shown where signing in to other apps isn't set up on this AI Studio */
export function AppsNotice() {
  const { profile } = useLumenProfile();
  return (
    <div className="lm-card p-18">
      <h3 className="text-[14px] font-semibold">Signing in to other apps isn’t set up yet</h3>
      <p className="mt-4 text-[13px] leading-[20px] text-[var(--lm-ink-2)]">
        {profile && profile.role !== 'customer'
          ? 'Add your Composio API key in Supabase: Edge Functions, Secrets, COMPOSIO_API_KEY. You find it in the Composio dashboard under Settings, API keys.'
          : 'It will be available once your administrator has finished setting it up.'}
      </p>
    </div>
  );
}

export function Logo({ toolkit, slug }: { toolkit?: Toolkit; slug: string }) {
  const [broken, setBroken] = useState(false);
  const shown = !!toolkit?.logo && !broken;
  return (
    // Logos are drawn for a white background, so their tile stays white in the dark look
    <span className={`w-34 h-34 rounded-8 ${shown ? 'bg-white' : 'bg-[var(--lm-chip)]'} border border-[var(--lm-line)] flex items-center justify-center shrink-0 overflow-hidden`} aria-hidden>
      {shown ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={toolkit!.logo!} alt="" className="w-22 h-22 object-contain" loading="lazy" referrerPolicy="no-referrer" onError={() => setBroken(true)} />
      ) : (
        <span className="text-[13px] font-semibold text-[var(--lm-ink-2)] uppercase">{(toolkit?.name || slug).slice(0, 1)}</span>
      )}
    </span>
  );
}

// ---------------------------------------------------------------- allowing an action

/** What goes in a box when the action itself doesn't say */
const BOX: Record<string, string> = { string: 'Text', integer: 'A number', number: 'A number', boolean: 'true or false', array: 'Values with commas between them', object: 'JSON' };

/** A value typed in a text box, as the kind of value the action wants */
function coerce(value: string, type: unknown) {
  const v = value.trim();
  if (type === 'integer' || type === 'number') {
    const n = Number(v);
    if (!Number.isFinite(n)) throw new Error(`“${v}” is not a number.`);
    return n;
  }
  if (type === 'boolean') return v === 'true' || v === 'yes' || v === '1';
  if (type === 'array' || type === 'object') {
    try {
      return JSON.parse(v);
    } catch {
      if (type === 'array') return v.split(',').map((x) => x.trim()).filter(Boolean);
      throw new Error(`“${v}” must be JSON.`);
    }
  }
  return v;
}

/**
 * Allows the app one action of a connected account (or one tool of an MCP server): who may run it,
 * how often, and which values are fixed.
 */
export function AllowDialog({ toolkit, name, list, allowed, onClose }: { toolkit: string; name: string; /** The tools, when they are known already (MCP servers) */ list?: ToolInfo[]; allowed: Set<string>; onClose: () => void }) {
  const { backendId } = useMore();
  const [query, setQuery] = useState('');
  const asked = useSettled(query.trim(), 400);
  const [found, setFound] = useState<ToolInfo[] | null>(null);
  const [error, setError] = useState('');
  const [picked, setPicked] = useState<ToolInfo | null>(null);
  const [access, setAccess] = useState<(typeof ACCESS)[number]['value']>('signed_in');
  const [limit, setLimit] = useState('30');
  const [fixed, setFixed] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (list || !backendId) return;
    let stop = false;
    setFound(null);
    setError('');
    ownerCall<{ tools: ToolInfo[] }>('tools', { toolkit, query: asked })
      .then((r) => !stop && setFound(r.tools))
      .catch((e) => !stop && setError((e as Error).message));
    return () => {
      stop = true;
    };
  }, [toolkit, asked, list, backendId]);

  const q = query.trim().toLowerCase();
  const tools = list ? list.filter((t) => !q || `${t.name} ${t.description}`.toLowerCase().includes(q)) : found;
  const props: [string, any][] = picked?.inputs?.properties ? Object.entries(picked.inputs.properties).slice(0, 20) : [];
  const required: string[] = Array.isArray(picked?.inputs?.required) ? picked!.inputs.required : [];
  const n = Number(limit);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError('');
    try {
      const fixedArgs: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(fixed)) if (v.trim()) fixedArgs[k] = coerce(v, picked!.inputs?.properties?.[k]?.type);
      await ownerCall('set_action', { appId: backendId, tool: picked!.slug, access, hourlyLimit: n, fixedArgs });
      notifyBackendChanged();
      toast.success('Action allowed', { description: 'Ask the AI to use it in your app.' });
      onClose();
    } catch (err) {
      setError((err as Error).message);
      setSaving(false);
    }
  };

  return (
    <Modal open onClose={onClose} width={560} title={picked ? picked.name : `Allow an action in ${name}`} sub={picked ? picked.description.slice(0, 280) : 'Choose what this app may do with it. You can take it back at any time.'}>
      {!backendId ? (
        <TurnOnCloud what="Actions run through this app’s Studio Cloud, so your account stays out of its code." />
      ) : !picked ? (
        <>
          <SearchBox placeholder="Search actions (send, create, list…)" value={query} onChange={setQuery} />
          <div className="mt-10 max-h-[380px] overflow-y-auto lm-scroll">
            {error ? (
              <ErrorNote text={error} />
            ) : !tools ? (
              <Loading label="Loading actions" />
            ) : !tools.length ? (
              <p className="py-10 text-[13px] text-[var(--lm-ink-3)]">No actions found.</p>
            ) : (
              <ul className="flex flex-col gap-6">
                {tools.map((t) => (
                  <li key={t.slug}>
                    <button
                      type="button"
                      className="w-full text-left rounded-12 border border-[var(--lm-line)] px-12 py-10 hover:border-[var(--lm-line-2)] hover:bg-[var(--lm-chip)]"
                      onClick={() => {
                        setPicked(t);
                        setFixed({});
                        setError('');
                      }}
                    >
                      <span className="flex items-center justify-between gap-8">
                        <span className="text-[13px] font-medium">{t.name}</span>
                        {allowed.has(t.slug) && <Pill tone="ok">Allowed</Pill>}
                      </span>
                      <span className="block mt-2 text-[12px] leading-[17px] text-[var(--lm-ink-2)] line-clamp-2">{t.description}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </>
      ) : (
        <form onSubmit={save} className="flex flex-col gap-16">
          <fieldset>
            <legend className="text-[13px] font-medium">Who can run it</legend>
            <div className="mt-8 flex flex-col gap-6">
              {ACCESS.map((a) => (
                <label key={a.value} className={`flex items-start gap-10 rounded-10 border px-12 py-8 cursor-pointer ${access === a.value ? 'border-[var(--brand-main)]' : 'border-[var(--lm-line)]'}`}>
                  <input type="radio" name="access" className="mt-3 accent-[var(--brand-main)]" checked={access === a.value} onChange={() => setAccess(a.value)} />
                  <span>
                    <span className="text-[13px] font-medium">{a.label}</span>
                    <span className="block text-[12px] text-[var(--lm-ink-3)]">{a.hint}</span>
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
          <Field label="Most runs an hour" hint="From 1 to 1000. Extra runs are blocked until the next hour." tip="A safety limit. If someone presses a button again and again, or a mistake makes your app repeat itself, it stops here instead of sending thousands of messages.">
            <input type="number" min={1} max={1000} className="lm-input !w-[120px]" value={limit} onChange={(e) => setLimit(e.target.value)} />
          </Field>
          {props.length > 0 && (
            <div>
              <div className="flex items-center gap-6 text-[13px] font-medium">
                <ShieldCheck className="w-14 h-14" aria-hidden /> Fixed values <span className="font-normal text-[var(--lm-ink-3)]">(optional)</span>
              </div>
              <p className="mt-2 text-[12px] leading-[18px] text-[var(--lm-ink-3)]">What you fill in here is always used, whatever the app sends. Leave it empty to let the app decide. Fix the recipient, channel or sheet when anyone can run it.</p>
              <div className="mt-8 flex flex-col gap-10">
                {props.map(([key, schema]) => (
                  <label key={key} className="block">
                    <span className="font-mono text-[12px]">{key}</span>
                    {required.includes(key) && <span className="text-[12px] text-[var(--lm-ink-3)]"> · needed</span>}
                    <input
                      className="lm-input mt-4 !h-34 !text-[13px]"
                      placeholder={typeof schema?.description === 'string' ? schema.description.slice(0, 90) : BOX[String(schema?.type)] ?? ''}
                      value={fixed[key] ?? ''}
                      onChange={(e) => setFixed((f) => ({ ...f, [key]: e.target.value }))}
                    />
                  </label>
                ))}
              </div>
            </div>
          )}
          {error && (
            <p role="alert" className="text-[13px] text-[var(--lm-danger-ink)]">
              {error}
            </p>
          )}
          <div className="flex items-center justify-between gap-8">
            <button type="button" className="lm-btn lm-btn-ghost" onClick={() => setPicked(null)}>
              Back
            </button>
            <button className="lm-btn lm-btn-dark" disabled={saving || !Number.isInteger(n) || n < 1 || n > 1000}>
              {saving && <Spinner />} Allow in this app
            </button>
          </div>
        </form>
      )}
    </Modal>
  );
}
