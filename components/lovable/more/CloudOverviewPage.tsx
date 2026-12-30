'use client';

import { ChevronRight, KeyRound, Table2, UserCog } from 'lucide-react';
import { formatBytes, useBackendInfo } from '@/lib/cloud/backend-client';
import { num, useOwner, type Bucket, type Usage } from '@/lib/cloud/more-client';
import { useCloudGate } from './cloud';
import { useMore } from './context';
import { ErrorNote, LinkCard, Loading, Page, RefreshButton } from './ui';

const plural = (n: number, one: string, many = `${one}s`) => `${num(n)} ${n === 1 ? one : many}`;
const ROW = 'w-full flex items-center justify-between gap-12 h-34 px-12 rounded-8 border border-[var(--lm-line)] text-[13px] text-left hover:bg-[var(--lm-chip)] transition-colors';

/** More › Cloud › Overview */
export default function CloudOverviewPage() {
  const { backendId, ownSupabase, go } = useMore();
  const on = ownSupabase ? null : backendId;
  const gate = useCloudGate('Studio Cloud is a database, visitor sign-in and file storage for this app.');
  const { info, error, loading, reload } = useBackendInfo(on);
  const usage = useOwner<Usage>('usage', on ? { appId: on } : null);
  const files = useOwner<{ buckets: Bucket[] }>('buckets', on ? { appId: on } : null);
  const refresh = () => {
    reload();
    usage.reload();
    files.reload();
  };
  const tables = [...(info?.collections ?? [])].sort((a, b) => a.collection.localeCompare(b.collection));
  const u = usage.data;

  return (
    <Page title="Cloud" guide="cloud" sub="The part of your app that visitors don’t see. It remembers what people enter, lets them sign in and keeps their files. The AI sets it up when your app needs it, and you can look inside here." actions={on && <RefreshButton loading={loading || usage.loading} onClick={refresh} />}>
      {gate ?? (
        <>
          {(error || usage.error) && <ErrorNote text={error || usage.error} onRetry={refresh} />}
          <p className="flex flex-wrap items-center gap-x-10 gap-y-4 text-[13px] text-[var(--lm-ink-2)]">
            <span className="inline-flex items-center gap-6 font-medium text-[var(--lm-ink)]">
              <span className={`w-7 h-7 rounded-full ${u?.paused ? 'bg-[var(--lm-warn)]' : 'bg-[var(--lm-ok)]'}`} aria-hidden /> {u?.paused ? 'Paused' : 'Connected'}
            </span>
            {u && (
              <>
                <span aria-hidden>·</span>
                <span>
                  {num(u.records)} of {plural(u.recordLimit, 'row')}
                </span>
                <span aria-hidden>·</span>
                <span>
                  {formatBytes(u.fileBytes)} of {formatBytes(u.fileLimit)} files
                </span>
              </>
            )}
          </p>

          <LinkCard title="Database" sub="View tables and edit data" right={info ? plural(tables.length, 'table') : ''} onClick={() => go('database')}>
            {!info ? (
              !error && <Loading label="Loading tables" rows={2} />
            ) : tables.length ? (
              <>
                <ul className="mt-12 flex flex-col gap-8">
                  {tables.slice(0, 5).map((t) => (
                    <li key={t.collection}>
                      <button type="button" className={ROW} onClick={() => go('database', `t:${t.collection}`)}>
                        <span className="inline-flex items-center gap-8 min-w-0">
                          <Table2 className="w-13 h-13 shrink-0 text-[var(--lm-ink-3)]" aria-hidden />
                          <span className="font-mono text-[12px] truncate">{t.collection}</span>
                        </span>
                        <span className="text-[12px] text-[var(--lm-ink-2)] shrink-0">{plural(Number(t.records), 'row')}</span>
                      </button>
                    </li>
                  ))}
                </ul>
                <div className="mt-12 flex justify-center">
                  <button type="button" className="lm-btn lm-btn-outline" onClick={() => go('database')}>
                    View all
                  </button>
                </div>
              </>
            ) : (
              <p className="mt-10 text-[13px] text-[var(--lm-ink-3)]">No tables yet. The first one appears when your app saves something.</p>
            )}
          </LinkCard>

          <LinkCard title="Users" sub="View visitors’ accounts and choose how people sign up" right={info ? plural(info.users, 'account') : ''} onClick={() => go('users')}>
            <button type="button" className={`${ROW} mt-12`} onClick={() => go('users', 'settings')}>
              <span className="inline-flex items-center gap-8">
                <UserCog className="w-13 h-13 text-[var(--lm-ink-3)]" aria-hidden /> Auth settings
              </span>
              <ChevronRight className="w-13 h-13 text-[var(--lm-ink-3)]" aria-hidden />
            </button>
          </LinkCard>

          <LinkCard title="Storage" sub="View and manage files, images and documents" right={files.data ? plural(files.data.buckets.length, 'bucket') : ''} onClick={() => go('storage')} />
          <LinkCard title="Secrets" sub="Keep keys for your app’s server functions" right={<KeyRound className="w-14 h-14" aria-hidden />} onClick={() => go('secrets')} />
        </>
      )}
      <div className="sm:w-1/2">
        <LinkCard title="Advanced settings" sub="Sizes and limits, the preview server, pausing or removing the cloud" onClick={() => go('advanced')} />
      </div>
    </Page>
  );
}
