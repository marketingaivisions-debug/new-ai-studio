'use client';

import { useMemo, useState } from 'react';
import { toast } from 'sonner';
import {
  BarChart3,
  Bot,
  CreditCard,
  Database,
  ExternalLink,
  KeyRound,
  Loader2,
  Mail,
  MapPin,
  MessageSquare,
  Plug,
  Plus,
  Sparkles,
  Trash2,
  Workflow,
  X,
} from 'lucide-react';
import { CONNECTORS, CUSTOM_CONNECTOR, KEY_NAME, RESERVED_KEYS, type ConnectorDef, type ConnectorField } from '@/lib/cloud/connectors';
import { cloudCall, rememberSiteForSandbox, syncPreviewEnv, useCloudStatus, useSandboxSite, type Site, type SiteConnector } from '@/lib/cloud/sites-client';
import { useLumenProfile } from '@/lib/auth/browser';
import ConnectedApps from './ConnectedApps';
import { useDialogFocus } from '@/lib/a11y/useDialogFocus';
import { confirmDialog } from '@/lib/ui/confirm';

const ICONS: Record<string, React.ReactNode> = {
  Payments: <CreditCard className="w-18 h-18" />,
  Email: <Mail className="w-18 h-18" />,
  AI: <Bot className="w-18 h-18" />,
  Messaging: <MessageSquare className="w-18 h-18" />,
  Data: <Database className="w-18 h-18" />,
  Analytics: <BarChart3 className="w-18 h-18" />,
  Maps: <MapPin className="w-18 h-18" />,
  Automation: <Workflow className="w-18 h-18" />,
  Custom: <KeyRound className="w-18 h-18" />,
};

const KIND_LABEL: Record<ConnectorField['kind'], [string, string]> = {
  public: ['Public', 'Used in the browser. Safe to show.'],
  config: ['Server', 'Used by server functions. Not secret.'],
  secret: ['Secret', 'Stored encrypted with your live site. AI Studio keeps only the last 4 characters.'],
};

interface Props {
  sandboxId?: string | null;
  defaultName: string;
  /** Puts a request in the chat box so Claude wires the service into the app */
  onAskClaude?: (prompt: string) => void;
  /** Lumen Cloud backend for this app, used by connected-app actions */
  backendId?: string | null;
  backendBusy?: boolean;
  onEnableBackend?: () => void;
}

export default function ConnectorsPanel({ sandboxId, defaultName, onAskClaude, backendId = null, backendBusy = false, onEnableBackend }: Props) {
  const cloud = useCloudStatus();
  const { profile } = useLumenProfile();
  const { site, reload, setSite } = useSandboxSite(sandboxId);
  const [open, setOpen] = useState<ConnectorDef | typeof CUSTOM_CONNECTOR | null>(null);
  const [creating, setCreating] = useState(false);
  const connected = useMemo(() => new Map((site?.site_connectors ?? []).map((c) => [c.connector, c])), [site]);

  async function createSite() {
    setCreating(true);
    try {
      const created = await cloudCall<Site>('create_site', { name: defaultName });
      rememberSiteForSandbox(sandboxId, created.id);
      setSite({ ...created, site_domains: [], site_connectors: [] });
      toast.success('Site created', { description: 'Now connect the services your app needs.' });
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setCreating(false);
    }
  }

  const catalog: (ConnectorDef | typeof CUSTOM_CONNECTOR)[] = [...CONNECTORS, CUSTOM_CONNECTOR];

  return (
    <div className="absolute inset-0 overflow-y-auto lm-scroll bg-[var(--lm-bg)]">
      <div className="max-w-[860px] mx-auto px-12 py-16 md:px-24 md:py-32 flex flex-col gap-16 md:gap-20">
        <div>
          <div className="flex items-center gap-8 text-[13px] text-[var(--lm-ink-3)] font-medium uppercase tracking-wide">
            <Plug className="w-14 h-14" /> Connectors
          </div>
          <h2 className="text-[26px] font-semibold tracking-tight mt-4">Connect your app to other services</h2>
          <p className="text-[14px] text-[var(--lm-ink-2)] mt-4">
            Take payments, send emails, add AI and more. Keys are stored with your published site, secret keys stay on the server, and AI Studio
            writes the code that uses them.
          </p>
        </div>

        <ConnectedApps backendId={backendId} backendBusy={backendBusy} onEnableBackend={() => onEnableBackend?.()} onAskClaude={onAskClaude} />

        <div className="pt-8 border-t border-[var(--lm-line)]">
          <div className="flex items-center gap-8 text-[15px] font-semibold">
            <KeyRound className="w-16 h-16" /> Services with your own keys
          </div>
          <p className="text-[13px] text-[var(--lm-ink-2)] mt-2">Stripe, Resend, OpenAI and others, using API keys you paste. They run on your published site.</p>
        </div>

        {cloud === undefined ? (
          <div className="flex items-center gap-8 text-[13px] text-[var(--lm-ink-3)]">
            <Loader2 className="w-14 h-14 animate-spin" /> Checking Studio Cloud…
          </div>
        ) : !cloud?.configured ? (
          <div className="lm-card p-20 text-[13px] text-[var(--lm-ink-2)]">
            <div className="text-[15px] font-semibold text-[var(--lm-ink)]">Studio Cloud isn&apos;t set up yet</div>
            <p className="mt-4">
              {profile && profile.role !== 'customer'
                ? 'Add the hosting token in Supabase (Edge Functions → Secrets: VERCEL_TOKEN and VERCEL_TEAM_ID). Connectors need it because keys are stored with each published site.'
                : 'Connectors will be available once your administrator finishes setting up hosting.'}
            </p>
          </div>
        ) : !site ? (
          <div className="lm-card p-20 flex flex-col sm:flex-row sm:items-center justify-between gap-12">
            <div>
              <div className="text-[15px] font-semibold">Create the site for this app first</div>
              <div className="text-[13px] text-[var(--lm-ink-2)] mt-2">Connectors are saved with your site, so they work as soon as you publish.</div>
            </div>
            <button className="lm-btn lm-btn-dark !h-36 !px-16 shrink-0" onClick={createSite} disabled={creating || !sandboxId}>
              {creating ? <Loader2 className="w-14 h-14 animate-spin" /> : <Plus className="w-14 h-14" />} Create site
            </button>
          </div>
        ) : null}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-12">
          {catalog.map((c) => {
            const row = connected.get(c.id);
            const disabled = !cloud?.configured || !site;
            return (
              <button
                key={c.id}
                className="lm-card p-16 text-left flex gap-12 items-start hover:border-[var(--lm-line-2)] transition-colors disabled:opacity-60 disabled:cursor-not-allowed"
                onClick={() => setOpen(c)}
                disabled={disabled}
              >
                <div className="w-36 h-36 rounded-10 bg-[var(--lm-chip)] flex items-center justify-center shrink-0">{ICONS[c.category]}</div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-8">
                    <span className="text-[14px] font-semibold truncate">{c.name}</span>
                    {row ? (
                      <span className="inline-flex items-center h-22 px-8 rounded-full text-[11px] font-medium bg-[var(--lm-ok-bg)] text-[var(--lm-ok)] shrink-0">Connected</span>
                    ) : (
                      <span className="text-[11px] text-[var(--lm-ink-3)] shrink-0">{c.category}</span>
                    )}
                  </div>
                  <div className="text-[12px] text-[var(--lm-ink-2)] mt-2">{c.description}</div>
                </div>
              </button>
            );
          })}
        </div>

        <p className="text-[12px] text-[var(--lm-ink-3)]">
          Server features (payments, email, AI) run as functions on your published site, so they work after you publish. The preview shows the
          rest of the app.
        </p>
      </div>

      {open && site && (
        <ConnectorDialog
          def={open}
          site={site}
          row={connected.get(open.id) ?? null}
          onClose={() => setOpen(null)}
          onSaved={reload}
          onAskClaude={onAskClaude}
        />
      )}
    </div>
  );
}

function ConnectorDialog({
  def,
  site,
  row,
  onClose,
  onSaved,
  onAskClaude,
}: {
  def: ConnectorDef | typeof CUSTOM_CONNECTOR;
  site: Site;
  row: SiteConnector | null;
  onClose: () => void;
  onSaved: () => Promise<Site | null> | void;
  onAskClaude?: (prompt: string) => void;
}) {
  const isCustom = def.id === 'custom';
  const fields: ConnectorField[] = 'fields' in def ? def.fields : [];
  const [values, setValues] = useState<Record<string, string>>(() => ({ ...(row?.public_values ?? {}) }));
  const [custom, setCustom] = useState<{ key: string; value: string }[]>(() => {
    const keys = [...Object.keys(row?.public_values ?? {}), ...Object.keys(row?.secret_hints ?? {})];
    return keys.length ? keys.map((key) => ({ key, value: row?.public_values?.[key] ?? '' })) : [{ key: '', value: '' }];
  });
  const [saving, setSaving] = useState(false);
  const [removing, setRemoving] = useState(false);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    let payload: Record<string, string>;
    if (isCustom) {
      payload = {};
      for (const { key, value } of custom) {
        const k = key.trim().toUpperCase();
        if (!k) continue;
        if (!KEY_NAME.test(k) || RESERVED_KEYS.test(k)) {
          toast.error(`"${key}" isn't a valid name. Use capital letters, numbers and _ (for example MY_API_KEY).`);
          return;
        }
        payload[k] = value;
      }
    } else {
      payload = Object.fromEntries(fields.map((f) => [f.key, values[f.key] ?? '']).filter(([, v]) => v !== ''));
    }
    setSaving(true);
    try {
      const res = await cloudCall<{ public_values: Record<string, string>; needsRepublish: boolean }>('set_connector', {
        siteId: site.id,
        connector: def.id,
        values: payload,
      });
      const browserSafe = Object.fromEntries(Object.entries(res.public_values).filter(([k]) => k.startsWith('VITE_')));
      if (Object.keys(browserSafe).length) await syncPreviewEnv(browserSafe);
      toast.success(`${def.name} connected`, {
        description: res.needsRepublish ? 'Publish again to use it on your live site.' : 'It will be used when you publish.',
      });
      await onSaved();
      onClose();
      if (onAskClaude && !row) {
        onAskClaude(
          isCustom
            ? `Use my custom API keys (${Object.keys(payload).join(', ')}) in the app.`
            : `Use ${def.name} in my app: ${def.description.replace(/\.$/, '').toLowerCase()}.`
        );
      }
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  async function remove() {
    if (!(await confirmDialog({ title: `Disconnect ${def.name}?`, message: 'Its keys are removed from your site. Code that uses it will stop working after your next publish.', confirmLabel: 'Disconnect', danger: true }))) return;
    setRemoving(true);
    try {
      await cloudCall('remove_connector', { siteId: site.id, connector: def.id });
      const viteKeys = Object.keys(row?.public_values ?? {}).filter((k) => k.startsWith('VITE_'));
      if (viteKeys.length) await syncPreviewEnv({}, viteKeys);
      toast.success(`${def.name} disconnected`);
      await onSaved();
      onClose();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setRemoving(false);
    }
  }

  const dialogRef = useDialogFocus<HTMLFormElement>(true, onClose);

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center p-16">
      <div className="absolute inset-0 bg-[var(--lm-scrim)] backdrop-blur-[2px]" onClick={onClose} aria-hidden />
      <form
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="lm-connector-title"
        aria-describedby="lm-connector-desc"
        onSubmit={save}
        className="relative w-full max-w-[520px] max-h-[calc(100vh-32px)] overflow-y-auto lm-scroll lm-card !rounded-20 p-24 lm-pop-in"
      >
        <div className="flex items-start justify-between gap-12">
          <div className="flex items-center gap-12 min-w-0">
            <div className="w-40 h-40 rounded-12 bg-[var(--lm-chip)] flex items-center justify-center shrink-0" aria-hidden>{ICONS[def.category]}</div>
            <div className="min-w-0">
              <h2 id="lm-connector-title" className="text-[18px] font-semibold tracking-tight">{def.name}</h2>
              <p id="lm-connector-desc" className="text-[13px] text-[var(--lm-ink-2)]">{def.description}</p>
            </div>
          </div>
          <button type="button" className="lm-btn lm-btn-ghost lm-icon-btn" onClick={onClose} aria-label={`Close ${def.name}`}>
            <X className="w-16 h-16" />
          </button>
        </div>

        {'docsUrl' in def && (
          <a href={def.docsUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-4 text-[12px] text-[var(--lm-accent-2)] mt-12 hover:underline">
            Where do I find these? <ExternalLink className="w-12 h-12" />
          </a>
        )}

        <div className="flex flex-col gap-12 mt-14">
          {isCustom ? (
            <>
              <p className="text-[12px] text-[var(--lm-ink-3)]">
                Names starting with <span className="font-mono">VITE_</span> are public and usable in the browser. Everything else is secret and only
                available to server functions.
              </p>
              {custom.map((r, i) => {
                const hint = row?.secret_hints?.[r.key.trim().toUpperCase()];
                return (
                  <div key={i} className="flex gap-6">
                    <input
                      className="lm-input font-mono !text-[13px] w-[42%]"
                      placeholder="MY_API_KEY"
                      value={r.key}
                      onChange={(e) => setCustom((rows) => rows.map((x, j) => (j === i ? { ...x, key: e.target.value.toUpperCase() } : x)))}
                    />
                    <input
                      className="lm-input font-mono !text-[13px]"
                      type={r.key.startsWith('VITE_') ? 'text' : 'password'}
                      autoComplete="off"
                      placeholder={hint ? `Saved ${hint} · leave empty to keep` : 'Value'}
                      value={r.value}
                      onChange={(e) => setCustom((rows) => rows.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)))}
                    />
                    <button
                      type="button"
                      className="lm-btn lm-btn-ghost !w-38 !h-38 !px-0 shrink-0"
                      onClick={() => setCustom((rows) => (rows.length > 1 ? rows.filter((_, j) => j !== i) : [{ key: '', value: '' }]))}
                      aria-label="Remove row"
                    >
                      <X className="w-14 h-14" />
                    </button>
                  </div>
                );
              })}
              <button type="button" className="lm-btn lm-btn-outline self-start" onClick={() => setCustom((rows) => [...rows, { key: '', value: '' }])}>
                <Plus className="w-14 h-14" /> Add key
              </button>
            </>
          ) : (
            fields.map((f) => {
              const hint = row?.secret_hints?.[f.key];
              const [kind, kindHelp] = KIND_LABEL[f.kind];
              return (
                <label key={f.key} className="block">
                  <span className="flex items-center gap-6 text-[13px] font-medium">
                    {f.label}
                    {!f.required && <span className="text-[var(--lm-ink-3)] font-normal">(optional)</span>}
                    <span
                      title={kindHelp}
                      className={`ml-auto inline-flex items-center h-20 px-6 rounded-6 text-[11px] font-medium ${
                        f.kind === 'secret' ? 'bg-[var(--lm-danger-bg)] text-[var(--lm-danger-ink)]' : 'bg-[var(--lm-chip)] text-[var(--lm-ink-2)]'
                      }`}
                    >
                      {kind}
                    </span>
                  </span>
                  <input
                    className="lm-input mt-6 font-mono !text-[13px]"
                    type={f.kind === 'secret' ? 'password' : 'text'}
                    autoComplete="off"
                    spellCheck={false}
                    placeholder={hint ? `Saved ${hint} · leave empty to keep` : f.placeholder}
                    value={values[f.key] ?? ''}
                    onChange={(e) => setValues((v) => ({ ...v, [f.key]: e.target.value }))}
                  />
                  <span className="text-[11px] text-[var(--lm-ink-3)] font-mono">{f.key}</span>
                  {f.help && <span className="block text-[11px] text-[var(--lm-ink-3)]">{f.help}</span>}
                </label>
              );
            })
          )}
        </div>

        <div className="flex items-center justify-between gap-8 mt-20">
          {row ? (
            <button type="button" className="lm-btn lm-btn-ghost text-[var(--lm-danger-ink)]" onClick={remove} disabled={removing || saving}>
              {removing ? <Loader2 className="w-14 h-14 animate-spin" /> : <Trash2 className="w-14 h-14" />} Disconnect
            </button>
          ) : (
            <span />
          )}
          <div className="flex items-center gap-8">
            {row && onAskClaude && !isCustom && (
              <button
                type="button"
                className="lm-btn lm-btn-outline"
                onClick={() => {
                  onAskClaude(`Use ${def.name} in my app: ${def.description.replace(/\.$/, '').toLowerCase()}.`);
                  onClose();
                }}
              >
                <Sparkles className="w-14 h-14" /> Ask AI Studio to use it
              </button>
            )}
            <button className="lm-btn lm-btn-dark !h-36 !px-16" disabled={saving || removing}>
              {saving && <Loader2 className="w-14 h-14 animate-spin" />} {row ? 'Save' : 'Connect'}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
