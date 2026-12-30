'use client';

import LearnButton from '@/components/lovable/guide/LearnButton';
import InfoTip from '@/components/lovable/guide/InfoTip';
import { brand } from '@/config/brand';
import { useState } from 'react';
import { toast } from 'sonner';
import { Box, Database, Download, ExternalLink, Globe, Plus, RefreshCw, Server, Zap } from 'lucide-react';
import { formatBytes, notifyBackendChanged, ownerCall, useBackendInfo } from '@/lib/cloud/backend-client';
import { dateTime, num, useOwner, type Usage } from '@/lib/cloud/more-client';
import { confirmDialog } from '@/lib/ui/confirm';
import SupabaseCloud from '../SupabaseCloud';
import { useAiConfig } from '../useAiConfig';
import { useMore } from './context';
import { Card, ErrorNote, Field, Loading, Modal, Page, Pill, Spinner } from './ui';

/** More › Cloud › Advanced settings: sizes, pausing and removing, the preview server, your own Supabase */
export default function AdvancedPage() {
  const { go, backendId, ownSupabase, sandbox } = useMore();
  return (
    <Page title="Advanced settings" guide="advanced" sub="See how much room your app uses, restart the preview when it is stuck, or pause and remove its cloud. Most people never need to change anything here, so look around without worry: every risky step asks first." back={{ label: 'Cloud overview', onClick: () => go('overview') }}>
      {backendId && !ownSupabase && <Backend />}
      <Preview />
      <Services />
      <div>
        <h3 className="text-[14px] font-semibold">Use your own Supabase project instead</h3>
        <p className="mt-2 mb-10 max-w-[600px] text-[13px] leading-[19px] text-[var(--lm-ink-2)]">Supabase is a database service of its own. Connect it only if you already use it, or want your app’s data in your own account. Otherwise your app’s cloud does the same with nothing to set up.</p>
        <LearnButton guide="own-supabase" className="-mt-2 mb-12" />
        <SupabaseCloud sandboxUrl={sandbox.url} />
      </div>
    </Page>
  );
}

// ---------------------------------------------------------------- the app's backend

function Size({ title, used, most, text }: { title: string; used: number; most: number; text: string }) {
  const part = most ? Math.min(1, used / most) : 0;
  return (
    <div className="py-12">
      <div className="flex flex-wrap items-baseline justify-between gap-x-12">
        <span className="text-[14px] font-medium">{title}</span>
        <span className="text-[12px] text-[var(--lm-ink-2)] tabular-nums">{text}</span>
      </div>
      <div className="mt-8 h-4 rounded-full bg-[var(--lm-chip)] overflow-hidden" role="meter" aria-label={title} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(part * 100)}>
        <div className={`h-full rounded-full ${part > 0.9 ? 'bg-[var(--lm-danger)]' : part > 0.75 ? 'bg-[var(--lm-warn)]' : 'bg-[var(--brand-main)]'}`} style={{ width: `${part > 0 ? Math.max(1, part * 100) : 0}%` }} />
      </div>
    </div>
  );
}

function Backend() {
  const { backendId, backendRemoved } = useMore();
  const { data: u, error, reload, setData } = useOwner<Usage>('usage', { appId: backendId });
  const { info } = useBackendInfo(backendId);
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState(false);
  const name = info?.backend.name ?? '';

  const pause = async () => {
    const paused = !u!.paused;
    if (paused && !(await confirmDialog({ title: 'Pause Studio Cloud?', message: 'Your app can’t load or save anything until you turn it on again, also on your live site. Nothing is deleted.', confirmLabel: 'Pause', danger: true }))) return;
    setBusy(true);
    try {
      const r = await ownerCall<{ paused: boolean }>('pause', { appId: backendId, paused });
      setData((d) => ({ ...d, paused: r.paused }));
      toast.success(r.paused ? 'Studio Cloud is paused' : 'Studio Cloud is on again');
      notifyBackendChanged();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  if (!u) return <Card>{error ? <ErrorNote text={error} onRetry={reload} /> : <Loading label="Loading sizes" />}</Card>;
  return (
    <>
      <Card className="!py-6 divide-y divide-[var(--lm-line)]">
        <Size title="Database size" used={u.records} most={u.recordLimit} text={`${num(u.records)} of ${num(u.recordLimit)} rows, ${formatBytes(u.recordBytes)}`} />
        <Size title="File storage" used={u.fileBytes} most={u.fileLimit} text={`${formatBytes(u.fileBytes)} of ${formatBytes(u.fileLimit)}, ${num(u.files)} ${u.files === 1 ? 'file' : 'files'}`} />
        <Size title="Accounts" used={u.users} most={u.userLimit} text={`${num(u.users)} of ${num(u.userLimit)}`} />
        <div className="py-12">
          <div className="text-[14px] font-medium">
            Database location <InfoTip about="Database location">Where in the world your app’s data is kept. It is chosen when the cloud is made and can’t be changed later. PostgreSQL is the kind of database.</InfoTip>
          </div>
          <div className="mt-2 text-[12px] text-[var(--lm-ink-2)]">
            {u.region} · PostgreSQL {u.version} · Made on {dateTime(u.created_at)}
          </div>
        </div>
      </Card>

      <Card className="!py-6 divide-y divide-[var(--lm-line)]">
        <div className="py-12 flex flex-wrap items-center justify-between gap-12">
          <div className="min-w-0 flex-1 basis-[240px]">
            <div className="flex items-center gap-8 text-[14px] font-medium">
              {u.paused ? 'Cloud is paused' : 'Pause Cloud'} {u.paused && <Pill tone="warn">Paused</Pill>}
            </div>
            <div className="mt-2 text-[12px] leading-[18px] text-[var(--lm-ink-3)]">{u.paused ? 'Your app can’t load or save anything right now. All data is still here.' : 'Stops your app from loading and saving data until you turn it on again. Nothing is deleted.'}</div>
          </div>
          <button type="button" className={`lm-btn ${u.paused ? 'lm-btn-dark' : 'lm-btn-danger'}`} onClick={pause} disabled={busy}>
            {busy && <Spinner />} {u.paused ? 'Turn on again' : 'Pause'}
          </button>
        </div>
        <div className="py-12 flex flex-wrap items-center justify-between gap-12">
          <div className="min-w-0 flex-1 basis-[240px]">
            <div className="text-[14px] font-medium">Remove Cloud</div>
            <div className="mt-2 text-[12px] leading-[18px] text-[var(--lm-ink-3)]">Deletes this app’s data, accounts, files, backups, chats and payment settings for good.</div>
          </div>
          <button type="button" className="lm-btn lm-btn-danger" onClick={() => setRemoving(true)} disabled={!name}>
            Remove
          </button>
        </div>
      </Card>
      {removing && (
        <RemoveCloud
          name={name}
          onClose={() => setRemoving(false)}
          onDone={() => {
            setRemoving(false);
            toast.success('Studio Cloud was removed from this app');
            backendRemoved();
          }}
        />
      )}
    </>
  );
}

function RemoveCloud({ name, onClose, onDone }: { name: string; onClose: () => void; onDone: () => void }) {
  const { backendId } = useMore();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  return (
    <Modal open onClose={onClose} title="Remove Studio Cloud?" sub="All data, accounts, files, backups, chats and orders of this app are deleted, and its live site stops saving and loading. This can’t be undone.">
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setError('');
          try {
            await ownerCall('remove_backend', { appId: backendId, confirm: text });
            onDone();
          } catch (err) {
            setError((err as Error).message);
            setBusy(false);
          }
        }}
      >
        <Field label={`Type “${name}” to confirm`} error={error || undefined}>
          <input className="lm-input" autoComplete="off" spellCheck={false} value={text} onChange={(e) => setText(e.target.value)} />
        </Field>
        <div className="mt-18 flex justify-end gap-8">
          <button type="button" className="lm-btn lm-btn-outline" onClick={onClose}>
            Cancel
          </button>
          <button className="lm-btn lm-btn-danger" disabled={busy || text.trim() !== name.trim()}>
            {busy && <Spinner />} Remove for good
          </button>
        </div>
      </form>
    </Modal>
  );
}

// ---------------------------------------------------------------- the preview and what it runs on

function Row({ icon, title, sub, right }: { icon: React.ReactNode; title: string; sub?: React.ReactNode; right?: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-12 py-12">
      <div className="flex items-center gap-12 min-w-0">
        <div className="w-32 h-32 rounded-10 bg-[var(--lm-chip)] flex items-center justify-center shrink-0" aria-hidden>
          {icon}
        </div>
        <div className="min-w-0">
          <div className="text-[14px] font-medium">{title}</div>
          {sub && <div className="text-[12px] text-[var(--lm-ink-3)] truncate">{sub}</div>}
        </div>
      </div>
      {right}
    </div>
  );
}

function Preview() {
  const { sandbox, download } = useMore();
  const { config } = useAiConfig();
  const kind = config?.cloud.sandboxProvider;
  const provider = kind === 'studio' ? `Built into ${brand.shortName}` : kind === 'local' ? 'This computer' : kind ? 'Vercel Sandbox' : '';
  return (
    <Card
      title="Preview server"
      sub={`Runs your app while you build it.${provider ? ` ${provider}${kind !== 'local' && kind !== 'studio' ? `, sleeps after ${config!.cloud.sandboxTimeoutMinutes} minutes without use` : ''}.` : ''}`}
      right={<Pill tone={sandbox.id ? 'ok' : 'off'}>{sandbox.id ? 'Running' : sandbox.loading ? 'Starting…' : 'Stopped'}</Pill>}
    >
      <div className="mt-6 divide-y divide-[var(--lm-line)]">
        <Row icon={<Box className="w-15 h-15" />} title="Sandbox ID" sub={<span className="font-mono">{sandbox.id || '—'}</span>} />
        <Row
          icon={<Globe className="w-15 h-15" />}
          title="Preview address"
          sub={sandbox.url || 'Available once the preview is running'}
          right={
            sandbox.url ? (
              <a href={sandbox.url} target="_blank" rel="noopener noreferrer" className="lm-btn lm-btn-outline">
                Open <ExternalLink className="w-12 h-12" />
              </a>
            ) : null
          }
        />
        <Row icon={<Zap className="w-15 h-15" />} title="Status" sub={sandbox.status} />
      </div>
      <div className="mt-10 flex flex-wrap gap-8">
        <button type="button" className="lm-btn lm-btn-outline" onClick={sandbox.create} disabled={sandbox.loading}>
          <Plus className="w-14 h-14" /> New sandbox
        </button>
        <button type="button" className="lm-btn lm-btn-outline" onClick={sandbox.refresh} disabled={!sandbox.id}>
          <RefreshCw className="w-14 h-14" /> Sync files ({sandbox.fileCount})
        </button>
        <button type="button" className="lm-btn lm-btn-outline" onClick={download} disabled={!sandbox.id}>
          <Download className="w-14 h-14" /> Export code (.zip)
        </button>
      </div>
    </Card>
  );
}

function Services() {
  const { backendId, ownSupabase } = useMore();
  const { config } = useAiConfig();
  const kind = config?.cloud.sandboxProvider;
  const on = !!config?.cloud.sandboxConfigured;
  const scraping = !!config?.cloud.webScraping;
  return (
    <Card title="Services" sub={`What this ${brand.shortName} can use.`}>
      <div className="mt-6 -mb-8 divide-y divide-[var(--lm-line)]">
        <Row icon={<Server className="w-15 h-15" />} title="Preview servers" sub={kind === 'local' ? 'Run on this computer, no account needed' : kind === 'studio' ? `Built into ${brand.shortName}, nothing to set up` : 'Vercel Sandbox'} right={<Pill tone={on ? 'ok' : 'off'}>{on ? 'Ready' : 'Not set up'}</Pill>} />
        <Row icon={<Globe className="w-15 h-15" />} title="Copying a website’s design" sub="Firecrawl" right={<Pill tone={scraping ? 'ok' : 'off'}>{scraping ? 'Ready' : 'Not set up'}</Pill>} />
        <Row icon={<Database className="w-15 h-15" />} title="Database, sign-in and files" sub={ownSupabase ? 'Your own Supabase project' : 'Studio Cloud'} right={<Pill tone={ownSupabase || backendId ? 'ok' : 'off'}>{ownSupabase || backendId ? 'On' : 'Off'}</Pill>} />
      </div>
    </Card>
  );
}
