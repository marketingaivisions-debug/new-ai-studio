'use client';

import { brand } from '@/config/brand';
import { createContext, useContext } from 'react';
import { Database, Loader2 } from 'lucide-react';
import type { MoreKey } from '@/lib/cloud/more-client';
import { Loading } from './ui';

/** What the pages of the More area can see and do in the builder around them. */
export interface MoreApi {
  /** Opens a page, or a view inside it (one table, the backups…) */
  go: (page: MoreKey, view?: string) => void;
  /** The view inside the current page; empty for the page itself */
  view: string;
  /** The model AI Studio builds with, for the AI page */
  ai: { model: string; change: (model: string) => void };
  close: () => void;
  /** Puts a request in the chat box, ready to send */
  ask: (text: string) => void;
  publish: () => void;
  download: () => void;
  projectId: string | null;
  projectName: string;
  /** Saves the project now and returns its id (null when nothing could be saved) */
  save: () => Promise<string | null>;
  /** Loads the saved project into the preview again, after its files changed */
  reopen: () => Promise<void>;
  /** The AI is changing the app right now, or the project is still being opened */
  building: boolean;
  /** A saved project is being looked up: whether it has a backend or a site is not known yet */
  finding: boolean;
  /** The site the saved project was published to, known before its preview runs */
  siteId: string | null;
  backendId: string | null;
  backendBusy: boolean;
  enableBackend: () => void;
  /** The app's backend was removed */
  backendRemoved: () => void;
  /** The app keeps its data in the person's own Supabase project */
  ownSupabase: boolean;
  sandbox: {
    id?: string;
    url?: string;
    status: string;
    fileCount: number;
    loading: boolean;
    create: () => void;
    refresh: () => void;
  };
}

const Ctx = createContext<MoreApi | null>(null);
export const MoreProvider = Ctx.Provider;

export function useMore(): MoreApi {
  const value = useContext(Ctx);
  if (!value) throw new Error('useMore is only for pages inside the More area');
  return value;
}

/** Shown on pages that need the app's backend while it is off. */
export function TurnOnCloud({ what }: { what: string }) {
  const { backendBusy, enableBackend, ownSupabase, finding } = useMore();
  if (finding) return <Loading label="Opening your project" />;
  return (
    <div className="lm-card p-20 md:p-28 flex flex-col items-center text-center">
      <div className="w-44 h-44 rounded-14 bg-[var(--lm-chip)] flex items-center justify-center" aria-hidden>
        <Database className="w-20 h-20 text-[var(--lm-ink-2)]" />
      </div>
      <h3 className="mt-14 text-[15px] font-semibold">Turn on Studio Cloud for this app</h3>
      <p className="mt-4 max-w-[460px] text-[13px] leading-[20px] text-[var(--lm-ink-2)]">
        {what}{' '}
        {ownSupabase
          ? 'Your app keeps saving its own data in your Supabase project; Studio Cloud is only used for this part.'
          : `There is nothing to set up. It also turns on by itself the first time you ask ${brand.shortName} to build.`}
      </p>
      <button type="button" className="lm-btn lm-btn-dark !h-36 !px-16 mt-16" onClick={enableBackend} disabled={backendBusy}>
        {backendBusy ? <Loader2 className="w-14 h-14 animate-spin" /> : <Database className="w-14 h-14" />} Turn on Studio Cloud
      </button>
    </div>
  );
}
