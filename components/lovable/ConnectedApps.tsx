'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { AppWindow, Check, Link2, Loader2, Plus, RefreshCw, Search, ShieldCheck, Sparkles, Trash2, Unplug, X } from 'lucide-react';
import { useLumenProfile } from '@/lib/auth/browser';
import {
  notifyBackendChanged,
  ownerCall,
  useBackendInfo,
  useComposioReady,
  type Connection,
  type ToolInfo,
  type Toolkit,
} from '@/lib/cloud/backend-client';
import { useDialogFocus } from '@/lib/a11y/useDialogFocus';
import { confirmDialog } from '@/lib/ui/confirm';

/** One page of Composio's app catalog. next_cursor and total are missing from an older lumen-app function. */
type ToolkitPage = { toolkits: Toolkit[]; next_cursor?: string | null; total?: number | null };

const ACCESS:{ value: 'anyone' | 'signed_in' | 'admins'; label: string; hint: string }[] = [
  { value: 'signed_in', label: 'Signed-in visitors', hint: 'People who signed up to your app' },
  { value: 'admins', label: 'App admins only', hint: 'Visitors you marked as admin in the Cloud tab' },
  { value: 'anyone', label: 'Anyone', hint: 'Every visitor, even without an account. Fix the recipient or channel below.' },
];

const STATUS: Record<string, [string, string]> = {
  ACTIVE: ['Connected', 'bg-[var(--lm-ok-bg)] text-[var(--lm-ok)]'],
  INITIATED: ['Waiting for sign-in', 'bg-[var(--lm-warn-bg)] text-[var(--lm-warn-ink)]'],
  EXPIRED: ['Expired, reconnect', 'bg-[var(--lm-danger-bg)] text-[var(--lm-danger-ink)]'],
  FAILED: ['Failed, reconnect', 'bg-[var(--lm-danger-bg)] text-[var(--lm-danger-ink)]'],
  INACTIVE: ['Turned off', 'bg-[var(--lm-chip)] text-[var(--lm-ink-3)]'],
};

/**
 * Connected apps through Composio: the owner signs in to their own Gmail, Slack, Sheets… once, then
 * allows this app specific actions (who may run them, fixed values, an hourly limit).
 */
export default function ConnectedApps({
  backendId,
  backendBusy,
  onEnableBackend,
  onAskClaude,
}: {
  backendId: string | null;
  backendBusy: boolean;
  onEnableBackend: () => void;
  onAskClaude?: (prompt: string) => void;
}) {
  const ready = useComposioReady();
  const { profile } = useLumenProfile();
  const { info } = useBackendInfo(backendId);
  const [connections, setConnections] = useState<Connection[] | null>(null);
  const [toolkits, setToolkits] = useState<Toolkit[] | null>(null);
  const [known, setKnown] = useState<Record<string, Toolkit>>({});
  const [search, setSearch] = useState('');
  // Composio's catalog comes a page at a time: where the next page starts, and how many apps there are
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [total, setTotal] = useState<number | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [connecting, setConnecting] = useState<string | null>(null);
  const [allowFor, setAllowFor] = useState<string | null>(null);
  const popupTimer = useRef<ReturnType<typeof setInterval> | null>(null);

  const loadConnections = useCallback(async (refresh = false) => {
    try {
      const { connections } = await ownerCall<{ connections: Connection[] }>('connections', { refresh });
      setConnections(connections);
    } catch (e) {
      toast.error((e as Error).message);
      setConnections([]);
    }
  }, []);

  useEffect(() => {
    if (ready) loadConnections(true);
  }, [ready, loadConnections]);

  // The toolkit list, searched as the owner types
  useEffect(() => {
    if (!ready) return;
    let stop = false;
    const t = setTimeout(async () => {
      try {
        const page = await ownerCall<ToolkitPage>('toolkits', { search: search.trim() });
        if (stop) return;
        setToolkits(page.toolkits);
        setNextCursor(page.next_cursor ?? null);
        setTotal(page.total ?? null);
        setKnown((k) => ({ ...k, ...Object.fromEntries(page.toolkits.map((x) => [x.slug, x])) }));
      } catch (e) {
        if (!stop) {
          toast.error((e as Error).message);
          setToolkits([]);
          setNextCursor(null);
        }
      }
    }, search ? 350 : 0);
    return () => {
      stop = true;
      clearTimeout(t);
    };
  }, [ready, search]);

  const loadMore = async () => {
    if (!nextCursor || loadingMore) return;
    setLoadingMore(true);
    const asked = search.trim();
    try {
      const page = await ownerCall<ToolkitPage>('toolkits', { search: asked, cursor: nextCursor });
      if (asked !== search.trim()) return; // the search changed meanwhile
      setToolkits((prev) => {
        const seen = new Set((prev ?? []).map((t) => t.slug));
        return [...(prev ?? []), ...page.toolkits.filter((t) => !seen.has(t.slug))];
      });
      setNextCursor(page.next_cursor ?? null);
      setKnown((k) => ({ ...k, ...Object.fromEntries(page.toolkits.map((x) => [x.slug, x])) }));
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setLoadingMore(false);
    }
  };

  // The sign-in window tells us when it's done
  useEffect(() => {
    const on = (e: MessageEvent) => {
      if (e.origin !== window.location.origin || e.data?.type !== 'lumen-integration') return;
      setConnecting(null);
      loadConnections(true).then(() => {
        if (e.data.status === 'success') toast.success('Connected');
      });
    };
    window.addEventListener('message', on);
    return () => {
      window.removeEventListener('message', on);
      if (popupTimer.current) clearInterval(popupTimer.current);
    };
  }, [loadConnections]);

  const byToolkit = useMemo(() => new Map((connections ?? []).map((c) => [c.toolkit, c])), [connections]);

  async function connect(slug: string) {
    // Open the window now, while the click still counts, then send it to the sign-in page
    const popup = window.open('about:blank', 'lumen-connect', 'width=560,height=760');
    setConnecting(slug);
    try {
      const { redirectUrl } = await ownerCall<{ redirectUrl: string }>('connect', {
        toolkit: slug,
        callbackUrl: `${window.location.origin}/integrations/callback`,
      });
      if (!/^https:\/\//.test(redirectUrl)) throw new Error('Composio returned an unexpected sign-in address.');
      if (!popup || popup.closed) {
        setConnecting(null);
        toast('Allow pop-ups to connect', {
          description: 'Your browser blocked the sign-in window.',
          action: { label: 'Open sign-in', onClick: () => window.open(redirectUrl, '_blank', 'noopener') },
        });
        loadConnections();
        return;
      }
      popup.location.href = redirectUrl;
      loadConnections();
      if (popupTimer.current) clearInterval(popupTimer.current);
      popupTimer.current = setInterval(() => {
        if (popup.closed) {
          if (popupTimer.current) clearInterval(popupTimer.current);
          setConnecting(null);
          loadConnections(true);
        }
      }, 800);
    } catch (e) {
      popup?.close();
      setConnecting(null);
      toast.error((e as Error).message);
    }
  }

  async function disconnect(slug: string) {
    const name = known[slug]?.name || slug;
    if (!(await confirmDialog({ title: `Disconnect ${name}?`, message: 'Every app you built stops using it, and the actions you allowed for it are removed.', confirmLabel: 'Disconnect', danger: true }))) return;
    try {
      await ownerCall('disconnect', { toolkit: slug });
      await loadConnections();
      notifyBackendChanged();
      toast.success(`${name} disconnected`);
    } catch (e) {
      toast.error((e as Error).message);
    }
  }

  async function removeAction(tool: string) {
    if (!backendId) return;
    try {
      await ownerCall('remove_action', { appId: backendId, tool });
      notifyBackendChanged();
    } catch (e) {
      toast.error((e as Error).message);
    }
  }

  return (
    <div className="flex flex-col gap-12">
      <div>
        <div className="flex items-center gap-8 text-[15px] font-semibold">
          <AppWindow className="w-16 h-16" /> Connected apps
        </div>
        <p className="text-[13px] text-[var(--lm-ink-2)] mt-2">
          Sign in to your own Gmail, Slack, Google Sheets, Notion and 250+ more. Your app can then act as you, but only in the ways you allow below.
          Nothing to paste: no keys, no setup.
        </p>
      </div>

      {ready === undefined ? (
        <div className="flex items-center gap-8 text-[13px] text-[var(--lm-ink-3)]">
          <Loader2 className="w-14 h-14 animate-spin" /> Checking…
        </div>
      ) : !ready ? (
        <div className="lm-card p-20 text-[13px] text-[var(--lm-ink-2)]">
          <div className="text-[15px] font-semibold text-[var(--lm-ink)]">Connected apps aren&apos;t set up yet</div>
          <p className="mt-4">
            {profile && profile.role !== 'customer'
              ? 'Add your Composio API key in Supabase: Edge Functions → Secrets → COMPOSIO_API_KEY. Get it from your Composio dashboard (Settings → API keys).'
              : 'They will be available once your administrator finishes setting them up.'}
          </p>
        </div>
      ) : (
        <>
          {/* Your accounts */}
          {connections && connections.length > 0 && (
            <div className="lm-card p-16">
              <div className="flex items-center justify-between gap-8">
                <div className="text-[13px] font-semibold">Your accounts</div>
                <button className="lm-btn lm-btn-ghost !h-28 !px-8 !text-[12px]" onClick={() => loadConnections(true)}>
                  <RefreshCw className="w-12 h-12" /> Refresh
                </button>
              </div>
              <div className="mt-6 divide-y divide-[var(--lm-line)]">
                {connections.map((c) => {
                  const tk = known[c.toolkit];
                  const [label, cls] = STATUS[c.status] ?? [c.status, 'bg-[var(--lm-chip)] text-[var(--lm-ink-3)]'];
                  const active = c.status === 'ACTIVE';
                  return (
                    <div key={c.toolkit} className="flex items-center justify-between gap-10 py-10">
                      <div className="flex items-center gap-10 min-w-0">
                        <Logo toolkit={tk} slug={c.toolkit} />
                        <div className="min-w-0">
                          <div className="text-[14px] font-medium truncate">{tk?.name || c.toolkit}</div>
                          <span className={`inline-flex items-center h-20 px-6 rounded-full text-[11px] font-medium ${cls}`}>{label}</span>
                        </div>
                      </div>
                      <div className="flex items-center gap-6 shrink-0">
                        {active ? (
                          <button className="lm-btn lm-btn-outline !h-30 !text-[12px]" onClick={() => setAllowFor(c.toolkit)}>
                            <Plus className="w-12 h-12" /> Allow an action
                          </button>
                        ) : (
                          <button className="lm-btn lm-btn-outline !h-30 !text-[12px]" onClick={() => connect(c.toolkit)} disabled={!!connecting}>
                            {connecting === c.toolkit ? <Loader2 className="w-12 h-12 animate-spin" /> : <Link2 className="w-12 h-12" />} Reconnect
                          </button>
                        )}
                        <button
                          className="lm-icon-btn rounded-8 text-[var(--lm-ink-3)] hover:text-[var(--lm-danger-ink)] hover:bg-[var(--lm-chip)]"
                          title="Disconnect"
                          aria-label={`Disconnect ${tk?.name || c.toolkit}`}
                          onClick={() => disconnect(c.toolkit)}
                        >
                          <Unplug className="w-14 h-14" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* What this app may do */}
          <div className="lm-card p-16">
            <div className="text-[13px] font-semibold">What this app may do</div>
            {!backendId ? (
              <div className="mt-6 flex flex-col sm:flex-row sm:items-center justify-between gap-10">
                <p className="text-[13px] text-[var(--lm-ink-2)]">Actions run through this app&apos;s Studio Cloud backend. Turn it on to allow actions.</p>
                <button className="lm-btn lm-btn-dark !h-32 shrink-0" onClick={onEnableBackend} disabled={backendBusy}>
                  {backendBusy && <Loader2 className="w-14 h-14 animate-spin" />} Turn on Studio Cloud
                </button>
              </div>
            ) : !info?.actions.length ? (
              <p className="mt-6 text-[13px] text-[var(--lm-ink-2)]">
                Nothing yet. Connect an account, then use <b>Allow an action</b> (for example &quot;send an email&quot; or &quot;post a Slack message&quot;).
              </p>
            ) : (
              <div className="mt-6 divide-y divide-[var(--lm-line)]">
                {info.actions.map((a) => {
                  const fixed = Object.keys(a.fixed_args || {});
                  return (
                    <div key={a.tool_slug} className="flex items-start justify-between gap-10 py-10">
                      <div className="min-w-0">
                        <div className="text-[13px] font-mono font-medium truncate">{a.tool_slug}</div>
                        <div className="text-[12px] text-[var(--lm-ink-3)]">
                          {ACCESS.find((x) => x.value === a.access)?.label} · up to {a.hourly_limit} an hour
                          {fixed.length ? ` · fixed: ${fixed.join(', ')}` : ''}
                        </div>
                      </div>
                      <div className="flex items-center gap-4 shrink-0">
                        {onAskClaude && (
                          <button
                            className="lm-btn lm-btn-ghost !h-28 !px-8 !text-[12px]"
                            onClick={() => onAskClaude(`Use the connected action ${a.tool_slug} in the app: `)}
                            title="Ask AI Studio to use it"
                          >
                            <Sparkles className="w-12 h-12" /> Use
                          </button>
                        )}
                        <button
                          className="lm-icon-btn rounded-8 text-[var(--lm-ink-3)] hover:text-[var(--lm-danger-ink)] hover:bg-[var(--lm-chip)]"
                          aria-label={`Stop allowing ${a.tool_slug}`}
                          title="Stop allowing"
                          onClick={() => removeAction(a.tool_slug)}
                        >
                          <Trash2 className="w-13 h-13" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Catalog */}
          <div className="relative">
            <Search className="w-14 h-14 absolute left-12 top-1/2 -translate-y-1/2 text-[var(--lm-ink-3)]" />
            <input
              className="lm-input !pl-34"
              placeholder={`Search ${total ? `${total.toLocaleString()} ` : 'all '}apps (Gmail, Slack, Google Sheets, Notion, HubSpot…)`}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              aria-label="Search apps to connect"
            />
          </div>
          {toolkits === null ? (
            <div className="flex items-center gap-8 text-[13px] text-[var(--lm-ink-3)]">
              <Loader2 className="w-14 h-14 animate-spin" /> Loading apps…
            </div>
          ) : !toolkits.length ? (
            <div className="text-[13px] text-[var(--lm-ink-3)]">No apps match &quot;{search}&quot;.</div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-10">
              {toolkits.map((t) => {
                const c = byToolkit.get(t.slug);
                return (
                  <div key={t.slug} className="lm-card p-14 flex flex-col gap-10">
                    <div className="flex items-start gap-10">
                      <Logo toolkit={t} slug={t.slug} />
                      <div className="min-w-0 flex-1">
                        <div className="text-[14px] font-semibold truncate">{t.name}</div>
                        <div className="text-[12px] text-[var(--lm-ink-2)] line-clamp-2">{t.description}</div>
                      </div>
                    </div>
                    {c?.status === 'ACTIVE' ? (
                      <button className="lm-btn lm-btn-outline !h-30 !text-[12px] w-full" onClick={() => setAllowFor(t.slug)}>
                        <Check className="w-12 h-12 text-[var(--lm-ok)]" /> Connected · allow an action
                      </button>
                    ) : (
                      <button
                        className="lm-btn lm-btn-outline !h-30 !text-[12px] w-full"
                        onClick={() => connect(t.slug)}
                        disabled={!!connecting || !t.ready}
                        title={t.ready ? undefined : 'This app needs its own developer credentials in Composio first'}
                      >
                        {connecting === t.slug ? <Loader2 className="w-12 h-12 animate-spin" /> : <Link2 className="w-12 h-12" />}
                        {t.ready ? 'Connect' : 'Needs setup in Composio'}
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
          {!!toolkits?.length && nextCursor && (
            <div className="flex flex-col items-center gap-6">
              <button className="lm-btn lm-btn-outline !h-32 !text-[13px]" onClick={loadMore} disabled={loadingMore}>
                {loadingMore ? <Loader2 className="w-14 h-14 animate-spin" /> : <Plus className="w-14 h-14" />}
                Show more apps
              </button>
              {total ? (
                <span className="text-[12px] text-[var(--lm-ink-3)]">
                  Showing {toolkits.length.toLocaleString()} of {total.toLocaleString()}
                </span>
              ) : null}
            </div>
          )}
          <p className="text-[12px] text-[var(--lm-ink-3)]">
            Connections run through Composio and belong to your AI Studio account, so every app you build can use them. Apps never see your password or
            tokens, and can only run the actions you allow here.
          </p>
        </>
      )}

      {allowFor && (
        <AllowDialog
          toolkit={allowFor}
          name={known[allowFor]?.name || allowFor}
          backendId={backendId}
          backendBusy={backendBusy}
          onEnableBackend={onEnableBackend}
          allowed={new Set((info?.actions ?? []).map((a) => a.tool_slug))}
          onClose={() => setAllowFor(null)}
        />
      )}
    </div>
  );
}

function Logo({ toolkit, slug }: { toolkit?: Toolkit; slug: string }) {
  const [broken, setBroken] = useState(false);
  const showLogo = Boolean(toolkit?.logo) && !broken;
  return (
    // Logos are drawn for a white background, so their tile stays white in the dark look
    <div className={`w-32 h-32 rounded-8 ${showLogo ? 'bg-white' : 'bg-[var(--lm-chip)]'} border border-[var(--lm-line)] flex items-center justify-center shrink-0 overflow-hidden`}>
      {showLogo && toolkit?.logo ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={toolkit.logo} alt="" className="w-20 h-20 object-contain" referrerPolicy="no-referrer" onError={() => setBroken(true)} />
      ) : (
        <span className="text-[13px] font-semibold text-[var(--lm-ink-2)] uppercase">{slug.slice(0, 1)}</span>
      )}
    </div>
  );
}

function coerce(value: string, type: unknown) {
  const v = value.trim();
  if (type === 'integer' || type === 'number') {
    const n = Number(v);
    if (!Number.isFinite(n)) throw new Error(`"${v}" is not a number`);
    return n;
  }
  if (type === 'boolean') return v === 'true' || v === 'yes' || v === '1';
  if (type === 'array' || type === 'object') {
    try {
      return JSON.parse(v);
    } catch {
      if (type === 'array') return v.split(',').map((x) => x.trim()).filter(Boolean);
      throw new Error(`"${v}" must be JSON`);
    }
  }
  return v;
}

function AllowDialog({
  toolkit,
  name,
  backendId,
  backendBusy,
  onEnableBackend,
  allowed,
  onClose,
}: {
  toolkit: string;
  name: string;
  backendId: string | null;
  backendBusy: boolean;
  onEnableBackend: () => void;
  allowed: Set<string>;
  onClose: () => void;
}) {
  const [query, setQuery] = useState('');
  const [tools, setTools] = useState<ToolInfo[] | null>(null);
  const [picked, setPicked] = useState<ToolInfo | null>(null);
  const [access, setAccess] = useState<'anyone' | 'signed_in' | 'admins'>('signed_in');
  const [limit, setLimit] = useState(30);
  const [fixed, setFixed] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let stop = false;
    setTools(null);
    const t = setTimeout(async () => {
      try {
        const { tools } = await ownerCall<{ tools: ToolInfo[] }>('tools', { toolkit, query: query.trim() });
        if (!stop) setTools(tools);
      } catch (e) {
        if (!stop) {
          toast.error((e as Error).message);
          setTools([]);
        }
      }
    }, query ? 400 : 0);
    return () => {
      stop = true;
      clearTimeout(t);
    };
  }, [toolkit, query]);

  const dialogRef = useDialogFocus(true, onClose);

  const props: [string, any][] = picked?.inputs?.properties ? Object.entries(picked.inputs.properties).slice(0, 20) : [];
  const required: string[] = Array.isArray(picked?.inputs?.required) ? picked!.inputs.required : [];

  async function save() {
    if (!picked || !backendId) return;
    setSaving(true);
    try {
      const fixedArgs: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(fixed)) if (v.trim()) fixedArgs[k] = coerce(v, picked.inputs?.properties?.[k]?.type);
      await ownerCall('set_action', { appId: backendId, tool: picked.slug, access, hourlyLimit: limit, fixedArgs });
      notifyBackendChanged();
      toast.success('Action allowed', { description: 'Ask AI Studio to use it in your app.' });
      onClose();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-16">
      <div className="absolute inset-0 bg-[var(--lm-scrim)]" onClick={onClose} aria-hidden />
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="lm-allow-title"
        className="relative w-full max-w-[560px] max-h-[calc(100vh-32px)] overflow-y-auto lm-scroll lm-card !rounded-20 p-24 lm-pop-in"
      >
        <button className="absolute right-14 top-14 lm-icon-btn rounded-8 inline-flex items-center justify-center hover:bg-[var(--lm-chip)]" onClick={onClose} aria-label="Close">
          <X className="w-16 h-16" />
        </button>
        <h2 id="lm-allow-title" className="text-[18px] font-semibold pr-40">{picked ? picked.name : `Allow a ${name} action`}</h2>
        <p className="text-[13px] text-[var(--lm-ink-2)] mt-2">
          {picked ? picked.description.slice(0, 280) : 'Pick what this app may do with your account. You can remove it any time.'}
        </p>

        {!backendId ? (
          <div className="mt-16 flex items-center justify-between gap-10 rounded-12 border border-[var(--lm-line)] p-12">
            <span className="text-[13px] text-[var(--lm-ink-2)]">Turn on Studio Cloud for this app first.</span>
            <button className="lm-btn lm-btn-dark !h-32" onClick={onEnableBackend} disabled={backendBusy}>
              {backendBusy && <Loader2 className="w-14 h-14 animate-spin" />} Turn on
            </button>
          </div>
        ) : !picked ? (
          <>
            <div className="relative mt-16">
              <Search className="w-14 h-14 absolute left-12 top-1/2 -translate-y-1/2 text-[var(--lm-ink-3)]" />
              <input className="lm-input !pl-34" placeholder="Search actions (send, create, list…)" value={query} onChange={(e) => setQuery(e.target.value)} autoFocus />
            </div>
            <div className="mt-10 flex flex-col gap-6 max-h-[380px] overflow-y-auto lm-scroll">
              {tools === null ? (
                <div className="flex items-center gap-8 text-[13px] text-[var(--lm-ink-3)] py-8">
                  <Loader2 className="w-14 h-14 animate-spin" /> Loading actions…
                </div>
              ) : !tools.length ? (
                <div className="text-[13px] text-[var(--lm-ink-3)] py-8">No actions found.</div>
              ) : (
                tools.map((t) => (
                  <button
                    key={t.slug}
                    className="text-left rounded-12 border border-[var(--lm-line)] px-12 py-10 hover:border-[var(--lm-line-2)] hover:bg-[var(--lm-chip)]"
                    onClick={() => {
                      setPicked(t);
                      setFixed({});
                    }}
                  >
                    <div className="flex items-center justify-between gap-8">
                      <span className="text-[14px] font-medium">{t.name}</span>
                      {allowed.has(t.slug) && <span className="text-[11px] text-[var(--lm-ok)] shrink-0">Allowed</span>}
                    </div>
                    <div className="text-[12px] text-[var(--lm-ink-2)] line-clamp-2">{t.description}</div>
                  </button>
                ))
              )}
            </div>
          </>
        ) : (
          <div className="mt-16 flex flex-col gap-16">
            <div>
              <div className="text-[13px] font-semibold">Who can run it</div>
              <div className="mt-6 flex flex-col gap-6">
                {ACCESS.map((a) => (
                  <label key={a.value} className="flex items-start gap-8 rounded-10 border border-[var(--lm-line)] px-10 py-8 cursor-pointer has-[:checked]:border-[var(--lm-ink)]">
                    <input type="radio" name="access" className="mt-3" checked={access === a.value} onChange={() => setAccess(a.value)} />
                    <span>
                      <span className="text-[13px] font-medium">{a.label}</span>
                      <span className="block text-[12px] text-[var(--lm-ink-3)]">{a.hint}</span>
                    </span>
                  </label>
                ))}
              </div>
            </div>

            <label className="block">
              <span className="text-[13px] font-semibold">Most runs per hour</span>
              <input
                type="number"
                min={1}
                max={1000}
                className="lm-input mt-6 !w-[120px]"
                value={limit}
                onChange={(e) => setLimit(Math.min(1000, Math.max(1, Number(e.target.value) || 1)))}
              />
            </label>

            {props.length > 0 && (
              <div>
                <div className="text-[13px] font-semibold flex items-center gap-6">
                  <ShieldCheck className="w-14 h-14" /> Fixed values (optional)
                </div>
                <p className="text-[12px] text-[var(--lm-ink-3)] mt-2">
                  Anything you fill in here is always used, whatever the app sends. Leave blank to let the app supply it. Fix the recipient, channel or
                  sheet if anyone can run it.
                </p>
                <div className="mt-8 flex flex-col gap-8">
                  {props.map(([key, schema]) => (
                    <label key={key} className="block">
                      <span className="text-[12px] font-medium font-mono">
                        {key}
                        {required.includes(key) && <span className="text-[var(--lm-ink-3)] font-sans"> · required</span>}
                      </span>
                      <input
                        className="lm-input mt-4 !h-34 !text-[13px]"
                        placeholder={typeof schema?.description === 'string' ? schema.description.slice(0, 90) : String(schema?.type ?? '')}
                        value={fixed[key] ?? ''}
                        onChange={(e) => setFixed((f) => ({ ...f, [key]: e.target.value }))}
                      />
                    </label>
                  ))}
                </div>
              </div>
            )}

            <div className="flex items-center justify-between gap-8">
              <button className="lm-btn lm-btn-ghost" onClick={() => setPicked(null)}>
                Back
              </button>
              <button className="lm-btn lm-btn-dark" onClick={save} disabled={saving}>
                {saving && <Loader2 className="w-14 h-14 animate-spin" />} Allow in this app
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
