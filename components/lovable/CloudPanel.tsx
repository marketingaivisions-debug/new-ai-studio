'use client';

import { Box, Cloud, Database, Download, ExternalLink, Globe, Lock, Plus, RefreshCw, Server, Zap } from 'lucide-react';
import { useAiConfig } from './useAiConfig';
import SupabaseCloud from './SupabaseCloud';
import LumenBackendCard from './LumenBackendCard';
import { useSupabaseConnection } from '@/lib/cloud/client-supabase';

interface Props {
  sandboxId?: string;
  sandboxUrl?: string;
  sandboxStatus: string;
  fileCount: number;
  loading: boolean;
  onNewSandbox: () => void;
  onRefreshFiles: () => void;
  onDownload: () => void;
  /** Lumen Cloud backend for this app (null until it is turned on) */
  backendId?: string | null;
  backendBusy?: boolean;
  onEnableBackend?: () => void;
}

function Row({ icon, title, sub, right }: { icon: React.ReactNode; title: string; sub?: React.ReactNode; right?: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-12 py-12">
      <div className="flex items-center gap-12 min-w-0">
        <div className="w-32 h-32 rounded-10 bg-[var(--lm-chip)] flex items-center justify-center shrink-0">{icon}</div>
        <div className="min-w-0">
          <div className="text-[14px] font-medium">{title}</div>
          {sub && <div className="text-[12px] text-[var(--lm-ink-3)] truncate">{sub}</div>}
        </div>
      </div>
      {right}
    </div>
  );
}

function Pill({ tone, children }: { tone: 'ok' | 'off' | 'soon'; children: React.ReactNode }) {
  const cls =
    tone === 'ok'
      ? 'bg-[var(--lm-ok-bg)] text-[var(--lm-ok)]'
      : tone === 'soon'
        ? 'lm-badge'
        : 'bg-[var(--lm-chip)] text-[var(--lm-ink-3)]';
  return <span className={`inline-flex items-center h-24 px-10 rounded-full text-[12px] font-medium shrink-0 ${cls}`}>{children}</span>;
}

export default function CloudPanel(props: Props) {
  const { config } = useAiConfig();
  const supabase = useSupabaseConnection();
  const kind = config?.cloud.sandboxProvider;
  const provider = kind === 'e2b' ? 'E2B' : kind === 'local' ? 'Local sandbox (this computer)' : 'Vercel Sandbox';

  return (
    <div className="absolute inset-0 overflow-y-auto lm-scroll bg-[var(--lm-bg)]">
      <div className="max-w-[760px] mx-auto px-12 py-16 md:px-24 md:py-32 flex flex-col gap-16 md:gap-20">
        <div>
          <div className="flex items-center gap-8 text-[13px] text-[var(--lm-ink-3)] font-medium uppercase tracking-wide">
            <Cloud className="w-14 h-14" /> Cloud
          </div>
          <h2 className="text-[24px] font-semibold tracking-tight mt-4">Backend</h2>
          <p className="text-[14px] text-[var(--lm-ink-2)] mt-4">The data your app saves, the people who sign up to it, and the files they upload.</p>
        </div>

        <LumenBackendCard
          backendId={props.backendId ?? null}
          ownSupabase={!!supabase}
          busy={!!props.backendBusy}
          onEnable={() => props.onEnableBackend?.()}
        />

        {/* Technical details most people never need: collapsed by default */}
        <details className="group">
          <summary className="list-none cursor-pointer select-none flex items-center justify-between gap-12 h-44 px-16 rounded-12 border border-[var(--lm-line)] bg-[var(--lm-surface)] hover:bg-[var(--lm-chip)] [&::-webkit-details-marker]:hidden">
            <span className="text-[14px] font-medium">Advanced</span>
            <span className="text-[12px] text-[var(--lm-ink-3)]">Preview server, services and your own Supabase</span>
          </summary>
          <div className="mt-12 flex flex-col gap-16">
        {/* Sandbox */}
        <div className="lm-card p-20">
          <div className="flex items-center justify-between gap-12">
            <div className="flex items-center gap-12">
              <div className="w-36 h-36 rounded-10 bg-[var(--lm-chip)] flex items-center justify-center">
                <Server className="w-18 h-18" />
              </div>
              <div>
                <div className="text-[15px] font-semibold">Preview server</div>
                <div className="text-[13px] text-[var(--lm-ink-2)]">
                  {provider}
                  {config && kind !== 'local' ? ` · auto-sleeps after ${config.cloud.sandboxTimeoutMinutes} min` : ''}
                </div>
              </div>
            </div>
            <Pill tone={props.sandboxId ? 'ok' : 'off'}>{props.sandboxId ? 'Running' : props.loading ? 'Starting…' : 'Stopped'}</Pill>
          </div>

          <div className="mt-12 divide-y divide-[var(--lm-line)]">
            <Row icon={<Box className="w-16 h-16" />} title="Sandbox ID" sub={<span className="font-mono">{props.sandboxId || '—'}</span>} />
            <Row
              icon={<Globe className="w-16 h-16" />}
              title="Preview URL"
              sub={props.sandboxUrl || 'Available once the sandbox is running'}
              right={
                props.sandboxUrl ? (
                  <a href={props.sandboxUrl} target="_blank" rel="noopener noreferrer" className="lm-btn lm-btn-outline">
                    Open <ExternalLink className="w-12 h-12" />
                  </a>
                ) : null
              }
            />
            <Row icon={<Zap className="w-16 h-16" />} title="Status" sub={props.sandboxStatus} />
          </div>

          <div className="mt-12 flex flex-wrap gap-8">
            <button className="lm-btn lm-btn-outline" onClick={props.onNewSandbox} disabled={props.loading}>
              <Plus className="w-14 h-14" /> New sandbox
            </button>
            <button className="lm-btn lm-btn-outline" onClick={props.onRefreshFiles} disabled={!props.sandboxId}>
              <RefreshCw className="w-14 h-14" /> Sync files ({props.fileCount})
            </button>
            <button className="lm-btn lm-btn-outline" onClick={props.onDownload} disabled={!props.sandboxId}>
              <Download className="w-14 h-14" /> Export code (.zip)
            </button>
          </div>
        </div>

        {/* Connected services */}
        <div className="lm-card p-20">
          <div className="text-[15px] font-semibold">Services</div>
          <div className="text-[13px] text-[var(--lm-ink-2)] mb-4">What this backend provides today</div>
          <div className="divide-y divide-[var(--lm-line)]">
            <Row
              icon={<Server className="w-16 h-16" />}
              title="Cloud sandbox"
              sub={kind === 'e2b' ? 'E2B_API_KEY' : kind === 'local' ? 'Runs on this computer, no account needed' : 'VERCEL_OIDC_TOKEN or VERCEL_TOKEN'}
              right={
                <Pill tone={config?.cloud.sandboxConfigured ? 'ok' : 'off'}>
                  {config?.cloud.sandboxConfigured ? (kind === 'local' ? 'Ready' : 'Connected') : 'Not set'}
                </Pill>
              }
            />
            <Row
              icon={<Globe className="w-16 h-16" />}
              title="Web scraping (clone a site)"
              sub="FIRECRAWL_API_KEY"
              right={<Pill tone={config?.cloud.webScraping ? 'ok' : 'off'}>{config?.cloud.webScraping ? 'Connected' : 'Not set'}</Pill>}
            />
            <Row
              icon={<Database className="w-16 h-16" />}
              title="Database, sign-in and files"
              sub={supabase ? 'Your own Supabase project' : 'Studio Cloud backend, above'}
              right={
                <Pill tone={supabase || props.backendId ? 'ok' : 'off'}>{supabase ? 'Own Supabase' : props.backendId ? 'Studio Cloud' : 'Off'}</Pill>
              }
            />
          </div>
        </div>

        <div>
          <div className="text-[13px] font-medium text-[var(--lm-ink-2)] mb-8">Use your own Supabase project instead</div>
          <SupabaseCloud sandboxUrl={props.sandboxUrl} />
        </div>
          </div>
        </details>
      </div>
    </div>
  );
}
