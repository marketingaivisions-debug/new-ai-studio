'use client';

import { brand } from '@/config/brand';
import { useState } from 'react';
import { toast } from 'sonner';
import { AlertCircle, BarChart3, Bot, CheckCircle2, CreditCard, Database, ExternalLink, Info, KeyRound, Mail, MapPin, MessageSquare, PlugZap, Sparkles, Trash2, Workflow } from 'lucide-react';
import type { ConnectorDef, ConnectorField } from '@/lib/cloud/connectors';
import { cloudCall, syncPreviewEnv, type Site, type SiteConnector } from '@/lib/cloud/sites-client';
import { confirmDialog } from '@/lib/ui/confirm';
import { useMore } from './context';
import { Modal, Pill, Spinner } from './ui';

/** A service the owner connects with keys of their own. The keys are kept with the app's site. */

export const CATEGORY_ICON: Record<string, React.ComponentType<{ className?: string }>> = {
  Payments: CreditCard,
  Email: Mail,
  AI: Bot,
  Messaging: MessageSquare,
  Data: Database,
  Analytics: BarChart3,
  Maps: MapPin,
  Automation: Workflow,
  Custom: KeyRound,
};

const KIND: Record<ConnectorField['kind'], [string, string]> = {
  public: ['Public', 'Used in the browser. Safe to show.'],
  config: ['Server', 'Used by server functions. Not secret.'],
  secret: ['Secret', `Stored encrypted with your site. ${brand.shortName} keeps only the last 4 characters.`],
};

const askFor = (def: ConnectorDef) => `Use ${def.name} in my app: ${def.description.replace(/\.$/, '').toLowerCase()}.`;

export default function ServiceDialog({ def, row, ready, ensure, onClose, onSaved }: { def: ConnectorDef; row: SiteConnector | null; /** Hosting is set up, so keys can be saved */ ready: boolean; ensure: () => Promise<Site>; onClose: () => void; onSaved: () => void }) {
  const { ask, go } = useMore();
  const [values, setValues] = useState<Record<string, string>>(() => ({ ...(row?.public_values ?? {}) }));
  const [busy, setBusy] = useState<'' | 'save' | 'remove' | 'test'>('');
  const [error, setError] = useState('');
  const [test, setTest] = useState<{ status: 'ok' | 'failed' | 'unchecked'; message: string } | null>(null);
  const Icon = CATEGORY_ICON[def.category];

  const check = async () => {
    setBusy('test');
    setTest(null);
    try {
      const res = await fetch('/api/connectors/test', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ connector: def.id, values }) });
      const body = await res.json().catch(() => null);
      if (!res.ok || !body?.status) throw new Error(body?.error || `The test could not run (${res.status}).`);
      setTest(body);
    } catch (e) {
      setTest({ status: 'failed', message: (e as Error).message });
    } finally {
      setBusy('');
    }
  };
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ready) return;
    setBusy('save');
    setError('');
    try {
      const site = await ensure();
      const res = await cloudCall<{ public_values: Record<string, string>; needsRepublish: boolean }>('set_connector', {
        siteId: site.id,
        connector: def.id,
        values: Object.fromEntries(def.fields.map((f) => [f.key, values[f.key] ?? '']).filter(([, v]) => v !== '')),
      });
      const open = Object.fromEntries(Object.entries(res.public_values).filter(([k]) => k.startsWith('VITE_')));
      if (Object.keys(open).length) void syncPreviewEnv(open); // the preview follows on its own
      toast.success(`${def.name} connected`, { description: res.needsRepublish ? 'Publish again to use it on your live site.' : 'It will be used when you publish.', action: { label: 'Use it', onClick: () => ask(askFor(def)) } });
      onSaved();
      onClose();
    } catch (err) {
      setError((err as Error).message);
      setBusy('');
    }
  };
  const remove = async () => {
    if (!(await confirmDialog({ title: `Disconnect ${def.name}?`, message: 'Its keys are removed from your site. Code that uses it stops working after your next publish.', confirmLabel: 'Disconnect', danger: true }))) return;
    setBusy('remove');
    try {
      await cloudCall('remove_connector', { siteId: row!.site_id, connector: def.id });
      const open = Object.keys(row!.public_values ?? {}).filter((k) => k.startsWith('VITE_'));
      if (open.length) void syncPreviewEnv({}, open);
      toast.success(`${def.name} disconnected`);
      onSaved();
      onClose();
    } catch (e) {
      toast.error((e as Error).message);
      setBusy('');
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      width={520}
      title={def.name}
      sub={
        <span className="flex items-start gap-10">
          <span className="w-30 h-30 rounded-8 bg-[var(--lm-chip)] inline-flex items-center justify-center shrink-0" aria-hidden>
            <Icon className="w-14 h-14" />
          </span>
          <span>
            {def.description}{' '}
            <a href={def.docsUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-3 text-[var(--lm-accent-2)] hover:underline">
              Where do I find the keys? <ExternalLink className="w-11 h-11" />
            </a>
          </span>
        </span>
      }
    >
      <form onSubmit={save} className="flex flex-col gap-14">
        {def.fields.map((f) => {
          const hint = row?.secret_hints?.[f.key];
          const [kind, help] = KIND[f.kind];
          return (
            <label key={f.key} className="block">
              <span className="flex items-center gap-6 text-[13px] font-medium">
                {f.label} {!f.required && <span className="font-normal text-[var(--lm-ink-3)]">(optional)</span>}
                <span className="ml-auto">
                  <Pill title={help} tone={f.kind === 'secret' ? 'bad' : 'off'}>
                    {kind}
                  </Pill>
                </span>
              </span>
              <input
                className="lm-input mt-6 font-mono !text-[13px]"
                type={f.kind === 'secret' ? 'password' : 'text'}
                autoComplete={f.kind === 'secret' ? 'new-password' : 'off'}
                spellCheck={false}
                placeholder={hint ? `Saved ${hint} · leave empty to keep` : f.placeholder}
                value={values[f.key] ?? ''}
                onChange={(e) => {
                  setValues((v) => ({ ...v, [f.key]: e.target.value }));
                  setTest(null);
                }}
              />
              <span className="block mt-4 text-[11px] leading-[16px] text-[var(--lm-ink-3)]">
                <span className="font-mono">{f.key}</span> {f.help && <> · {f.help}</>}
              </span>
            </label>
          );
        })}

        {test && (
          <div role="status" className={`flex items-start gap-8 p-10 rounded-10 text-[12px] leading-[17px] ${test.status === 'ok' ? 'bg-[var(--lm-ok-bg)] text-[var(--lm-ok)]' : test.status === 'failed' ? 'bg-[var(--lm-danger-bg)] text-[var(--lm-danger-ink)]' : 'bg-[var(--lm-chip)] text-[var(--lm-ink-2)]'}`}>
            {test.status === 'ok' ? <CheckCircle2 className="w-14 h-14 shrink-0 mt-1" aria-hidden /> : test.status === 'failed' ? <AlertCircle className="w-14 h-14 shrink-0 mt-1" aria-hidden /> : <Info className="w-14 h-14 shrink-0 mt-1" aria-hidden />}
            <span>{test.message}</span>
          </div>
        )}
        {error && (
          <p role="alert" className="text-[13px] text-[var(--lm-danger-ink)]">
            {error}
          </p>
        )}
        {!ready && (
          <div className="flex items-start gap-8 p-10 rounded-10 text-[12px] leading-[17px] bg-[var(--lm-chip)] text-[var(--lm-ink-2)]">
            <Info className="w-14 h-14 shrink-0 mt-1" aria-hidden />
            <span>Keys are kept with your app’s site, and hosting isn’t set up yet. You can test them already.</span>
          </div>
        )}
        {def.category === 'Payments' && (
          <p className="text-[12px] leading-[18px] text-[var(--lm-ink-3)]">
            Selling products at fixed prices?{' '}
            <button type="button" className="underline underline-offset-2 hover:text-[var(--lm-ink)]" onClick={() => go('payments')}>
              Payments
            </button>{' '}
            does that without server code. This one is for everything else, such as subscriptions.
          </p>
        )}
        <div className="flex flex-wrap items-center gap-8">
          {row && (
            <button type="button" className="lm-btn lm-btn-ghost !text-[var(--lm-danger-ink)]" onClick={remove} disabled={!!busy}>
              {busy === 'remove' ? <Spinner /> : <Trash2 className="w-14 h-14" />} Disconnect
            </button>
          )}
          <span className="ml-auto" />
          {row && (
            <button type="button" className="lm-btn lm-btn-outline" onClick={() => ask(askFor(def))}>
              <Sparkles className="w-14 h-14" /> Ask AI to use it
            </button>
          )}
          <button type="button" className="lm-btn lm-btn-outline" onClick={check} disabled={!!busy}>
            {busy === 'test' ? <Spinner /> : <PlugZap className="w-14 h-14" />} Test
          </button>
          <button className="lm-btn lm-btn-dark" disabled={!!busy || !ready}>
            {busy === 'save' && <Spinner />} {row ? 'Save' : 'Connect'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
