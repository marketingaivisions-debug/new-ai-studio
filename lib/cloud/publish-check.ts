'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { getSupabaseConnection, supabaseHeaders } from './client-supabase';
import { publishedStamp } from './publish-run';
import type { SecurityFinding } from './security-scan';
import type { SiteSeo } from './seo';
import { siteChoices, type Site } from './sites-client';

interface Answer {
  /** Names the app as it is now, and as it is online (null when the site can't say) */
  stamp: string;
  live: string | null;
  findings: SecurityFinding[];
  /** What the app's start page says about itself */
  details: SiteSeo;
  /** The person's own database couldn't be looked at */
  databaseUnchecked: boolean;
}

/** Tables of the person's own Supabase project that everyone can read and change */
async function openTables(): Promise<{ findings: SecurityFinding[]; unchecked: boolean }> {
  const conn = getSupabaseConnection();
  if (!conn) return { findings: [], unchecked: false };
  // Without the access token the tables can't be listed
  if (!conn.accessToken) return { findings: [], unchecked: true };
  try {
    const res = await fetch('/api/cloud/supabase/status', { method: 'POST', headers: supabaseHeaders(conn), signal: AbortSignal.timeout(20_000) });
    const { tables } = await res.json();
    if (!res.ok || !Array.isArray(tables)) return { findings: [], unchecked: true };
    return {
      unchecked: false,
      findings: tables
        .filter((t: { rls: boolean }) => !t.rls)
        .map((t: { name: string }) => ({
          id: `table-${t.name}`,
          level: 'high' as const,
          title: `Anyone can read and change the table “${t.name}”`,
          detail: 'Row level security is off for it in your Supabase project, so every visitor can open and edit all of its rows.',
          fix: `The table "${t.name}" has row level security turned off. Write a migration that turns it on and adds policies, so people can only read and change what they should.`,
        })),
    };
  } catch {
    return { findings: [], unchecked: true };
  }
}

const last = new Map<string, Answer>();

/**
 * Looks at the app in the preview while the Publish panel is open: did it change since the last publish,
 * and what does the security check find? Asked again when the site or its settings change.
 */
export function usePublishCheck({
  on,
  sandboxId,
  site,
  name,
  backendId,
  seo,
}: {
  on: boolean;
  sandboxId?: string | null;
  site: Site | null;
  name: string;
  backendId?: string | null;
  /** Chosen before there is a site */
  seo: SiteSeo;
}) {
  const payload = on && sandboxId ? JSON.stringify({ sandboxId, siteId: site?.id, name: site?.name || name, ...(site ? siteChoices(site, backendId) : { seo, backendId }) }) : '';
  // A new publish is a reason to look again, though nothing the server needs has changed
  const key = payload && `${payload}|${site?.production_url}|${site?.last_deployed_at}`;
  const [state, setState] = useState<{ key: string; answer: Answer | null; error: string }>({ key: '', answer: null, error: '' });
  const [asked, setAsked] = useState(0);
  const run = useRef(0);

  const again = useCallback(() => {
    setState({ key: '', answer: null, error: '' });
    setAsked((n) => n + 1);
  }, []);

  useEffect(() => {
    const runs = run;
    const mine = ++runs.current;
    if (!key || !sandboxId) {
      // The app may change while the panel is closed, so an earlier answer doesn't count when it opens
      setState({ key: '', answer: null, error: '' });
      return;
    }
    (async () => {
      try {
        const [res, tables] = await Promise.all([fetch('/api/cloud/publish-check', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: payload }), openTables()]);
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data?.error || `The check answered with ${res.status}`);
        const answer: Answer = { ...data, findings: [...tables.findings, ...data.findings], databaseUnchecked: tables.unchecked };
        last.set(sandboxId, answer);
        if (mine === runs.current) setState({ key, answer, error: '' });
      } catch (e) {
        if (mine === runs.current) setState({ key, answer: null, error: (e as Error).message });
      }
    })();
    return () => {
      runs.current++;
    };
    // `key` holds everything that is sent
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, asked]);

  const current = !!key && state.key === key;
  const answer = current ? state.answer : null;
  // While it looks again, the findings of the last look stay on screen. Whether something changed is never taken from before.
  const shown = answer ?? (current ? null : (sandboxId && last.get(sandboxId)) || null);
  const online = answer ? [answer.live, publishedStamp(site?.id)].filter(Boolean) : [];
  return {
    checking: !!key && !current,
    error: current ? state.error : '',
    /** Null while it isn't known */
    changed: answer && online.length ? !online.includes(answer.stamp) : null,
    findings: shown?.findings ?? null,
    databaseUnchecked: !!shown?.databaseUnchecked,
    details: shown?.details ?? null,
    again,
  };
}
