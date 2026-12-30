'use client';

import InfoTip from '@/components/lovable/guide/InfoTip';
import { useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { LayoutGrid, List, Lock, Plug, Plus, RefreshCw, Server, Sparkles, Trash2, Unplug } from 'lucide-react';
import { notifyBackendChanged, ownerCall, useBackendInfo, useComposioReady, type Toolkit } from '@/lib/cloud/backend-client';
import { CATEGORY_LABELS, connectorById, CONNECTORS, type ConnectorDef } from '@/lib/cloud/connectors';
import { dateTime, num, prettyName, useOwner, useSettled, type Activity, type McpServer, type RunStatus } from '@/lib/cloud/more-client';
import { confirmDialog } from '@/lib/ui/confirm';
import { openPlanPopup, useMyPlan } from '@/lib/billing-client';
import { connectorIncluded, UPGRADE_CONNECTOR } from '@/lib/plans';
import { ACCESS, AllowDialog, AppsNotice, CONNECTION_STATUS, Logo, useConnections } from './connections';
import { TurnOnCloud, useMore } from './context';
import ServiceDialog, { CATEGORY_ICON } from './ServiceDialog';
import { useAppSite } from './site';
import { Card, Empty, ErrorNote, Field, Loading, Modal, Note, Page, Pager, Pill, RefreshButton, SearchBox, Select, Spinner, Table, TD, TH } from './ui';

/** Whether the person's plan includes a connector. Until their plan is known everything looks open; the server decides. */
function useIncluded() {
  const { mine } = useMyPlan();
  return (name: string, categories?: string[]) => connectorIncluded(mine?.plan, { names: mine?.free_connectors ?? [], categories: mine?.free_categories ?? [] }, name, categories);
}

/** More › Connectors: the services this app can use, what it may do with them, and what it did */
export default function ConnectorsPage() {
  const included = useIncluded();
  const { go, view, backendId } = useMore();
  const [adding, setAdding] = useState(false);
  const servers = useOwner<{ servers: McpServer[] }>('mcp_servers', backendId ? { appId: backendId } : null);
  const activity = view === 'activity';
  return (
    <Page
      title="Connectors"
      guide="connectors"
      sub="Connect services you already use, such as Gmail, Slack or Google Sheets, so your app can send, save and look things up in them. You sign in on their own page, and your app can do only what you allow."
      actions={
        <button type="button" className="lm-btn lm-btn-outline" onClick={() => (included('mcp') ? setAdding(true) : openPlanPopup('upgrade'))}>
          <Plus className="w-14 h-14" /> Add MCP server
        </button>
      }
    >
      <div className="flex gap-18 border-b border-[var(--lm-line)]">
        {[
          { label: 'Connections', on: !activity, to: '' },
          { label: 'Activity', on: activity, to: 'activity' },
        ].map((t) => (
          <button key={t.label} type="button" aria-current={t.on ? 'page' : undefined} onClick={() => go('connectors', t.to)} className={`h-34 -mb-px border-b-2 text-[13px] font-medium ${t.on ? 'border-[var(--lm-ink)] text-[var(--lm-ink)]' : 'border-transparent text-[var(--lm-ink-2)] hover:text-[var(--lm-ink)]'}`}>
            {t.label}
          </button>
        ))}
      </div>
      {activity ? <ActivityTab servers={servers.data?.servers ?? []} /> : <Connections servers={servers} />}
      {adding && (
        <AddServer
          onClose={() => setAdding(false)}
          onAdded={() => {
            setAdding(false);
            servers.reload();
            go('connectors', 'connected');
          }}
        />
      )}
    </Page>
  );
}

// ---------------------------------------------------------------- connections

type Show = 'apps' | 'keys' | 'connected';
type CatalogPage = { toolkits: Toolkit[]; next_cursor?: string | null; total?: number | null };

/** The catalog of apps to sign in to: searched as the person types, a page at a time */
function useCatalog(on: boolean, search: string, sort: string) {
  const [state, setState] = useState<{ list: Toolkit[] | null; next: string | null; total: number | null; error: string }>({ list: null, next: null, total: null, error: '' });
  const [loading, setLoading] = useState(false);
  const [known, setKnown] = useState<Record<string, Toolkit>>({});
  const seq = useRef(0);
  const learn = (list: Toolkit[]) => setKnown((k) => ({ ...k, ...Object.fromEntries(list.map((t) => [t.slug, t])) }));

  useEffect(() => {
    if (!on) return;
    const mine = ++seq.current;
    setLoading(true);
    ownerCall<CatalogPage>('toolkits', { search, sort })
      .then((p) => {
        if (mine !== seq.current) return;
        setState({ list: p.toolkits, next: p.next_cursor ?? null, total: p.total ?? null, error: '' });
        learn(p.toolkits);
      })
      .catch((e) => mine === seq.current && setState((s) => ({ ...s, list: s.list ?? [], error: (e as Error).message })))
      .finally(() => mine === seq.current && setLoading(false));
  }, [on, search, sort]);

  const more = async () => {
    const mine = seq.current;
    setLoading(true);
    try {
      const p = await ownerCall<CatalogPage>('toolkits', { search, sort, cursor: state.next });
      if (mine !== seq.current) return; // the search changed meanwhile
      setState((s) => {
        const have = new Set((s.list ?? []).map((t) => t.slug));
        return { ...s, list: [...(s.list ?? []), ...p.toolkits.filter((t) => !have.has(t.slug))], next: p.next_cursor ?? null };
      });
      learn(p.toolkits);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      if (mine === seq.current) setLoading(false);
    }
  };
  return { ...state, loading, known, learn, more };
}

const LAYOUT = 'lumen.connectors.layout';

function Connections({ servers }: { servers: ReturnType<typeof useOwner<{ servers: McpServer[] }>> }) {
  const { backendId, view, go, ask } = useMore();
  const ready = useComposioReady();
  const { info } = useBackendInfo(backendId);
  const site = useAppSite();
  const { connections, connecting, load, connect, disconnect } = useConnections(ready === true);
  const show: Show = view === 'keys' || view === 'connected' ? view : 'apps';
  const [search, setSearch] = useState('');
  const asked = useSettled(search.trim());
  const [sort, setSort] = useState('usage');
  const [list, setList] = useState(false);
  const catalog = useCatalog(ready === true, asked, sort);
  const [allow, setAllow] = useState<{ toolkit: string; name: string; tools?: McpServer['tools'] } | null>(null);
  const [service, setService] = useState<ConnectorDef | null>(null);
  const [busy, setBusy] = useState('');
  // A Connect button in the chat opens that service's form here (view "connect:<id>")
  useEffect(() => {
    if (!view?.startsWith('connect:')) return;
    const def = connectorById(view.slice('connect:'.length));
    go('connectors', '');
    if (def) setService(def);
  }, [view, go]);
  const { known, learn } = catalog;
  const included = useIncluded();
  const upgrade = (
    <button type="button" className={SMALL} onClick={() => openPlanPopup('upgrade')}>
      <Lock className="w-12 h-12" /> Upgrade
    </button>
  );

  useEffect(() => {
    try {
      setList(localStorage.getItem(LAYOUT) === 'list');
    } catch {}
  }, []);
  const layout = (asList: boolean) => {
    setList(asList);
    try {
      localStorage.setItem(LAYOUT, asList ? 'list' : 'grid');
    } catch {}
  };

  // Names and logos of connected apps that aren't on the first page of the catalog
  const missing = (connections ?? []).filter((c) => !known[c.toolkit]).map((c) => c.toolkit).join(',');
  const sought = useRef(new Set<string>());
  useEffect(() => {
    if (!missing || !catalog.list) return;
    for (const slug of missing.split(',').slice(0, 12)) {
      if (sought.current.has(slug)) continue;
      sought.current.add(slug);
      ownerCall<CatalogPage>('toolkits', { search: slug.replace(/_/g, ' ') })
        .then((p) => learn(p.toolkits.filter((t) => t.slug === slug)))
        .catch(() => {});
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [missing, catalog.list]);

  const q = search.trim().toLowerCase();
  const matches = (...words: string[]) => !q || words.some((w) => w.toLowerCase().includes(q));
  const nameOf = (slug: string) => known[slug]?.name || prettyName(slug);
  const rows = useMemo(() => new Map((site.site?.site_connectors ?? []).map((c) => [c.connector, c])), [site.site]);
  const byToolkit = useMemo(() => new Map((connections ?? []).map((c) => [c.toolkit, c])), [connections]);

  const services = CONNECTORS.filter((c) => matches(c.name, c.description, CATEGORY_LABELS[c.category]));
  if (sort === 'name') services.sort((a, b) => a.name.localeCompare(b.name));
  const mine = {
    apps: (connections ?? []).filter((c) => matches(c.toolkit, nameOf(c.toolkit))),
    servers: (servers.data?.servers ?? []).filter((s) => matches(s.name, s.url)),
    services: CONNECTORS.filter((c) => rows.has(c.id) && matches(c.name, c.description)),
  };
  const connected = (connections?.length ?? 0) + (servers.data?.servers.length ?? 0) + CONNECTORS.filter((c) => rows.has(c.id)).length;
  const actions = info?.actions ?? [];

  const act = async (id: string, action: string, payload: Record<string, unknown>) => {
    setBusy(id);
    try {
      await ownerCall(action, { appId: backendId, ...payload });
      notifyBackendChanged();
      servers.reload();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy('');
    }
  };
  const takeBack = async (tool: string) => {
    if (await confirmDialog({ title: `Stop allowing ${tool}?`, message: 'Your app can’t run it any more, starting now. The parts of your app that use it will show an error until you allow it again.', confirmLabel: 'Stop allowing', danger: true })) act(tool, 'remove_action', { tool });
  };
  const refreshServer = async (s: McpServer) => {
    setBusy(s.id);
    try {
      const r = await ownerCall<{ server: McpServer }>('mcp_refresh', { appId: backendId, id: s.id });
      if (r.server.status === 'ok') toast.success(`${s.name}: ${num(r.server.tools.length)} tools`);
      else toast.error(r.server.error || `${s.name} didn’t answer.`);
      servers.reload();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy('');
    }
  };
  const removeServer = async (s: McpServer) => {
    if (await confirmDialog({ title: `Remove ${s.name}?`, message: 'Your app can’t use its tools any more, and its access token is deleted.', confirmLabel: 'Remove', danger: true })) act(s.id, 'mcp_remove', { id: s.id });
  };

  // ---- one card for each kind of thing
  const appCard = (t: Toolkit) => {
    const c = byToolkit.get(t.slug);
    const state = c && CONNECTION_STATUS[c.status];
    const active = c?.status === 'ACTIVE';
    const open = included(t.slug, t.categories);
    return (
      <Item
        key={t.slug}
        list={list}
        logo={<Logo toolkit={t} slug={t.slug} />}
        name={t.name}
        text={open ? t.description : UPGRADE_CONNECTOR}
        status={state ? <Pill tone={state.tone}>{state.label}</Pill> : t.ready ? 'Not connected' : 'Needs its own setup'}
      >
        {!open ? (
          upgrade
        ) : active ? (
          <button type="button" className={SMALL} onClick={() => setAllow({ toolkit: t.slug, name: t.name })}>
            <Plus className="w-12 h-12" /> Allow an action
          </button>
        ) : (
          <button type="button" className={SMALL} onClick={() => connect(t.slug)} disabled={!!connecting || !t.ready} title={t.ready ? undefined : 'This app needs its own developer account in Composio first'}>
            {connecting === t.slug ? <Spinner className="w-12 h-12" /> : <Plus className="w-12 h-12" />} {c ? 'Reconnect' : 'Connect'}
          </button>
        )}
        {c && (
          <button type="button" className={ICON} onClick={() => disconnect(t.slug, t.name)} aria-label={`Disconnect ${t.name}`} title="Disconnect">
            <Unplug className="w-13 h-13" />
          </button>
        )}
      </Item>
    );
  };
  const serverCard = (s: McpServer) => (
    <Item key={s.id} list={list} logo={<Square icon={Server} />} name={s.name} text={s.status === 'error' ? s.error || 'The server didn’t answer.' : s.url} status={s.status === 'ok' ? <Pill tone="ok">{num(s.tools.length)} tools</Pill> : <Pill tone="bad">Not answering</Pill>}>
      <button type="button" className={SMALL} onClick={() => setAllow({ toolkit: s.toolkit, name: s.name, tools: s.tools })} disabled={!s.tools.length}>
        <Plus className="w-12 h-12" /> Allow a tool
      </button>
      <button type="button" className={ICON} onClick={() => refreshServer(s)} disabled={busy === s.id} aria-label={`Look for new tools on ${s.name}`} title="Look for new tools">
        <RefreshCw className={`w-13 h-13 ${busy === s.id ? 'animate-spin' : ''}`} />
      </button>
      <button type="button" className={ICON} onClick={() => removeServer(s)} disabled={busy === s.id} aria-label={`Remove ${s.name}`} title="Remove">
        <Trash2 className="w-13 h-13" />
      </button>
    </Item>
  );
  const serviceCard = (c: ConnectorDef) => (
    <Item key={c.id} list={list} logo={<Square icon={CATEGORY_ICON[c.category]} />} name={c.name} text={included(c.id) ? c.description : UPGRADE_CONNECTOR} status={rows.has(c.id) ? <Pill tone="ok">Connected</Pill> : 'Not connected'}>
      {!included(c.id) && !rows.has(c.id) ? upgrade : <button type="button" className={SMALL} onClick={() => setService(c)}>
        {rows.has(c.id) ? (
          'Manage'
        ) : (
          <>
            <Plus className="w-12 h-12" /> Connect
          </>
        )}
      </button>}
    </Item>
  );
  const grid = list ? 'lm-card divide-y divide-[var(--lm-line)] px-14' : 'grid sm:grid-cols-2 xl:grid-cols-3 gap-12';
  const nothing = (
    <Card>
      <p className="text-[13px] text-[var(--lm-ink-2)]">Nothing matches “{search.trim()}”.</p>
    </Card>
  );

  return (
    <>
      {actions.length > 0 && (
        <Card title="What this app may do" sub="Your app can run these actions, and nothing else.">
          <ul className="mt-8 divide-y divide-[var(--lm-line)] -mb-8">
            {actions.map((a) => {
              const fixed = Object.keys(a.fixed_args || {});
              return (
                <li key={a.tool_slug} className="flex items-center gap-10 py-10">
                  <div className="min-w-0 flex-1">
                    <div className="font-mono text-[12px] font-medium truncate">{a.tool_slug}</div>
                    <div className="mt-2 text-[12px] text-[var(--lm-ink-3)]">
                      {ACCESS.find((x) => x.value === a.access)?.label} · up to {num(a.hourly_limit)} an hour
                      {fixed.length ? ` · fixed: ${fixed.join(', ')}` : ''}
                    </div>
                  </div>
                  <button type="button" className={SMALL} onClick={() => ask(`Use the connected action ${a.tool_slug} in the app: `)}>
                    <Sparkles className="w-12 h-12" /> Use
                  </button>
                  <button type="button" className={ICON} disabled={busy === a.tool_slug} onClick={() => takeBack(a.tool_slug)} aria-label={`Stop allowing ${a.tool_slug}`} title="Stop allowing">
                    <Trash2 className="w-13 h-13" />
                  </button>
                </li>
              );
            })}
          </ul>
        </Card>
      )}

      <div className="lm-seg self-start max-w-full overflow-x-auto" role="group" aria-label="Show">
        {(
          [
            ['apps', 'Apps', catalog.total],
            ['keys', 'With your own key', services.length],
            ['connected', 'Connected', connected],
          ] as const
        ).map(([id, label, count]) => (
          <button key={id} type="button" data-active={show === id} aria-pressed={show === id} onClick={() => go('connectors', id === 'apps' ? '' : id)}>
            {label} {count !== null && <span className="ml-4 tabular-nums opacity-60">{num(count)}</span>}
          </button>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-8">
        <SearchBox className="flex-1 min-w-[180px]" placeholder={show === 'apps' && catalog.total ? `Search ${num(catalog.total)} apps` : 'Search'} value={search} onChange={setSearch} />
        {show !== 'connected' && (
          <Select
            label="Sort"
            value={sort}
            onChange={setSort}
            options={[
              { value: 'usage', label: 'Most used' },
              { value: 'name', label: 'Name' },
            ]}
          />
        )}
        <div className="lm-seg" role="group" aria-label="Layout">
          <button type="button" data-active={!list} aria-pressed={!list} aria-label="As cards" title="As cards" onClick={() => layout(false)}>
            <LayoutGrid className="w-13 h-13" />
          </button>
          <button type="button" data-active={list} aria-pressed={list} aria-label="As a list" title="As a list" onClick={() => layout(true)}>
            <List className="w-13 h-13" />
          </button>
        </div>
      </div>

      {show === 'apps' &&
        (ready === undefined ? (
          <Card>
            <Loading label="Loading apps" />
          </Card>
        ) : !ready ? (
          <AppsNotice />
        ) : (
          <>
            {catalog.error && <ErrorNote text={catalog.error} />}
            {!catalog.list ? (
              <Card>
                <Loading label="Loading apps" />
              </Card>
            ) : !catalog.list.length ? (
              !catalog.error && nothing
            ) : (
              <div className={`${grid} transition-opacity ${catalog.loading ? 'opacity-70' : ''}`}>{catalog.list.map(appCard)}</div>
            )}
            {catalog.next && !!catalog.list?.length && (
              <div className="flex flex-col items-center gap-6">
                <button type="button" className="lm-btn lm-btn-outline" onClick={catalog.more} disabled={catalog.loading}>
                  {catalog.loading ? <Spinner /> : <Plus className="w-14 h-14" />} Show more apps
                </button>
                {catalog.total !== null && (
                  <span className="text-[12px] text-[var(--lm-ink-3)]">
                    {num(catalog.list.length)} of {num(catalog.total)}
                  </span>
                )}
              </div>
            )}
            <Note>You sign in to each app once, and every app you build can use it. They never see your password, and run only the actions you allow. The sign-in runs through Composio.</Note>
          </>
        ))}

      {show === 'keys' && (
        <>
          {services.length ? <div className={grid}>{services.map(serviceCard)}</div> : nothing}
          <Note>
            For these you paste a key from the service. Keys stay on your site’s server, so they work once you publish. Is yours not here? Add its key under{' '}
            <button type="button" className="underline underline-offset-2 hover:text-[var(--lm-ink)]" onClick={() => go('secrets')}>
              Secrets
            </button>
            .
          </Note>
        </>
      )}

      {show === 'connected' && (
        <>
          {servers.error && <ErrorNote text={servers.error} onRetry={servers.reload} />}
          {(ready && !connections) || (servers.loading && !servers.data) || (site.loading && !site.site) ? (
            <Card>
              <Loading label="Loading connections" />
            </Card>
          ) : mine.apps.length + mine.servers.length + mine.services.length ? (
            <>
              <div className={grid}>
                {mine.apps.map((c) => appCard(known[c.toolkit] ?? { slug: c.toolkit, name: nameOf(c.toolkit), logo: null, description: '', tools: null, ready: true }))}
                {mine.servers.map(serverCard)}
                {mine.services.map(serviceCard)}
              </div>
              {!!connections?.length && (
                <button type="button" className="lm-btn lm-btn-ghost self-center" onClick={() => load(true)}>
                  <RefreshCw className="w-13 h-13" /> Check again
                </button>
              )}
            </>
          ) : q ? (
            nothing
          ) : (
            <Card>
              <Empty
                icon={<Plug className="w-20 h-20" />}
                title="Nothing connected yet"
                action={
                  <button type="button" className="lm-btn lm-btn-dark" onClick={() => go('connectors')}>
                    Look through the apps
                  </button>
                }
              >
                Connect Gmail, Slack, Google Sheets or another app, and choose what this app may do with it.
              </Empty>
            </Card>
          )}
        </>
      )}

      {allow && <AllowDialog toolkit={allow.toolkit} name={allow.name} list={allow.tools} allowed={new Set(actions.map((a) => a.tool_slug))} onClose={() => setAllow(null)} />}
      {service && <ServiceDialog def={service} row={rows.get(service.id) ?? null} ready={site.ready} ensure={site.ensure} onClose={() => setService(null)} onSaved={() => site.reload()} />}
    </>
  );
}

const SMALL = 'lm-btn lm-btn-outline !h-28 !px-10 !text-[12px] shrink-0';
const ICON = 'lm-btn lm-btn-ghost !h-28 !w-28 !px-0 shrink-0';

function Square({ icon: Icon }: { icon: React.ComponentType<{ className?: string }> }) {
  return (
    <span className="w-34 h-34 rounded-8 bg-[var(--lm-chip)] border border-[var(--lm-line)] flex items-center justify-center shrink-0" aria-hidden>
      <Icon className="w-15 h-15" />
    </span>
  );
}

function Item({ list, logo, name, text, status, children }: { list: boolean; logo: React.ReactNode; name: string; text: string; status: React.ReactNode; children: React.ReactNode }) {
  if (list) {
    return (
      <div className="flex items-center gap-12 py-10">
        {logo}
        <div className="min-w-0 flex-1">
          <div className="text-[13px] font-medium truncate">{name}</div>
          <div className="text-[12px] text-[var(--lm-ink-3)] truncate">{text}</div>
        </div>
        <span className="sm-max:hidden text-[12px] text-[var(--lm-ink-3)] shrink-0">{status}</span>
        <span className="flex items-center gap-4 shrink-0">{children}</span>
      </div>
    );
  }
  return (
    <div className="lm-card flex flex-col min-w-0">
      <div className="p-14 flex items-start gap-12 flex-1">
        {logo}
        <div className="min-w-0">
          <div className="text-[13px] font-semibold truncate">{name}</div>
          <div className="mt-2 text-[12px] leading-[17px] text-[var(--lm-ink-2)] line-clamp-2 break-words">{text}</div>
        </div>
      </div>
      <div className="flex items-center justify-between gap-8 px-14 py-8 border-t border-[var(--lm-line)]">
        <span className="min-w-0 text-[12px] text-[var(--lm-ink-3)] truncate">{status}</span>
        <span className="flex items-center gap-2 shrink-0">{children}</span>
      </div>
    </div>
  );
}

function AddServer({ onClose, onAdded }: { onClose: () => void; onAdded: () => void }) {
  const { backendId } = useMore();
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const { server } = await ownerCall<{ server: McpServer }>('mcp_add', { appId: backendId, name: name.trim(), url: url.trim(), token: token.trim() });
      toast.success(`${server.name} added`, { description: `${num(server.tools.length)} ${server.tools.length === 1 ? 'tool' : 'tools'} found. Allow the ones your app may use.` });
      onAdded();
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };
  return (
    <Modal open onClose={onClose} title="Add MCP server" guide="connectors" sub="An MCP server offers a set of tools to AI and apps. Many services have one; your own works too. You choose which of its tools this app may run.">
      {!backendId ? (
        <TurnOnCloud what="Tools run through this app’s Studio Cloud, so the server’s access token stays out of its code." />
      ) : (
        <form onSubmit={save} className="flex flex-col gap-14">
          <Field label="Name" hint="Any name that helps you recognise it. Only you see it.">
            <input className="lm-input" placeholder="My tools" maxLength={60} required value={name} onChange={(e) => setName(e.target.value)} autoFocus />
          </Field>
          <Field label="Address" hint="The server’s full address, starting with https://" tip="Look for “MCP” in the help pages of the service. The address often ends in /mcp or /sse.">
            <input className="lm-input font-mono !text-[13px]" inputMode="url" placeholder="https://example.com/mcp" maxLength={500} required spellCheck={false} value={url} onChange={(e) => setUrl(e.target.value)} />
          </Field>
          <Field label="Access token" optional hint="Only if the server asks for one. It is stored encrypted and never put in your app." tip="A token is like a password for apps. You usually make one in the settings of the service, under API or Developer.">
            <input className="lm-input font-mono !text-[13px]" type="password" autoComplete="new-password" maxLength={2000} value={token} onChange={(e) => setToken(e.target.value)} />
          </Field>
          {error && (
            <p role="alert" className="text-[13px] text-[var(--lm-danger-ink)]">
              {error}
            </p>
          )}
          <div className="flex justify-end gap-8">
            <button type="button" className="lm-btn lm-btn-outline" onClick={onClose}>
              Cancel
            </button>
            <button className="lm-btn lm-btn-dark" disabled={busy || !name.trim() || !url.trim()}>
              {busy && <Spinner />} Add server
            </button>
          </div>
        </form>
      )}
    </Modal>
  );
}

// ---------------------------------------------------------------- activity

const PERIODS = [
  { value: '24', label: 'Last 24 hours' },
  { value: '168', label: 'Last 7 days' },
  { value: '720', label: 'Last 30 days' },
  { value: '4320', label: 'Last 180 days' },
];
const RUN: Record<RunStatus, { label: string; tone: 'ok' | 'warn' | 'bad' | 'off' }> = {
  succeeded: { label: 'Succeeded', tone: 'ok' },
  not_completed: { label: 'Not completed', tone: 'warn' },
  failed: { label: 'Failed', tone: 'bad' },
  blocked: { label: 'Blocked', tone: 'off' },
};
const took = (ms: number | null) => (ms === null ? '—' : ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`);

function ActivityTab({ servers }: { servers: McpServer[] }) {
  const { backendId } = useMore();
  const [hours, setHours] = useState('24');
  const [toolkit, setToolkit] = useState('');
  const [status, setStatus] = useState<RunStatus | ''>('');
  const [search, setSearch] = useState('');
  const asked = useSettled(search.trim());
  const [page, setPage] = useState(1);
  const { data, error, loading, reload } = useOwner<Activity>('activity', backendId ? { appId: backendId, hours: Number(hours), toolkit, status, search: asked, page, size: 25 } : null);
  if (!backendId) return <TurnOnCloud what="Calls your app makes to other services are listed here." />;

  const change = <T,>(set: (v: T) => void) => (v: T) => {
    set(v);
    setPage(1);
  };
  const nameOf = (t: string | null) => (t ? servers.find((s) => s.toolkit === t)?.name ?? prettyName(t) : 'Not allowed');
  const counts = data?.counts;
  const ran = counts ? counts.succeeded + counts.not_completed + counts.failed : 0;
  const all = counts ? ran + counts.blocked : 0;

  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-10">
        <div>
          <h3 className="text-[14px] font-semibold">Connector activity</h3>
          <p className="mt-2 max-w-[600px] text-[13px] leading-[19px] text-[var(--lm-ink-2)]">Every call your app made to a connected service, and whether it worked. Look here first when an email, message or row didn’t arrive.</p>
        </div>
        <div className="flex flex-wrap items-center gap-8">
          <Select label="Connector" value={toolkit} onChange={change(setToolkit)} options={[{ value: '', label: 'All connectors' }, ...(data?.connections ?? []).map((c) => ({ value: c, label: nameOf(c) }))]} />
          <Select label="Period" value={hours} onChange={change(setHours)} options={PERIODS} />
          <RefreshButton loading={loading} onClick={reload} />
        </div>
      </div>
      {error && <ErrorNote text={error} onRetry={reload} />}
      <div className="grid grid-cols-3 gap-12">
        {[
          { label: 'Requests', value: data ? num(data.total) : '…', title: 'How often your app asked a connected service to do something' },
          { label: 'Success rate', value: data ? (ran ? `${Math.round((counts!.succeeded / ran) * 100)}%` : '—') : '…', title: 'How many of the calls that ran also worked. Blocked ones aren’t counted' },
          { label: 'Median time', value: data ? took(data.medianMs) : '…', title: 'How long a usual call takes: half are quicker, half are slower' },
        ].map((t) => (
          <div key={t.label} className="lm-card px-14 py-12">
            <div className="text-[12px] text-[var(--lm-ink-2)]">
              {t.label} <InfoTip about={t.label}>{`${t.title}.`}</InfoTip>
            </div>
            <div className="mt-4 text-[20px] font-semibold tabular-nums">{t.value}</div>
          </div>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-8">
        <SearchBox className="flex-1 min-w-[180px] max-w-[300px]" placeholder="Search connectors and tools" value={search} onChange={change(setSearch)} />
        <div className="flex flex-wrap gap-6 sm:ml-auto" role="group" aria-label="Filter by status">
          {(['', 'succeeded', 'not_completed', 'failed', 'blocked'] as const).map((s) => (
            <button
              key={s || 'all'}
              type="button"
              aria-pressed={status === s}
              onClick={() => change(setStatus)(s)}
              className={`inline-flex items-center gap-6 h-28 px-10 rounded-full text-[12px] font-medium border ${status === s ? 'bg-[var(--lm-ink)] text-[var(--lm-bg)] border-[var(--lm-ink)]' : 'text-[var(--lm-ink-2)] border-[var(--lm-line)] hover:border-[var(--lm-line-2)]'}`}
            >
              {s ? RUN[s].label : 'All'} <span className="tabular-nums opacity-70">{counts ? num(s ? counts[s] : all) : 0}</span>
            </button>
          ))}
        </div>
      </div>
      <Card className="!p-0 overflow-hidden">
        {!data ? (
          <div className="p-18">{!error && <Loading label="Loading activity" />}</div>
        ) : !data.items.length ? (
          <Empty icon={<Plug className="w-20 h-20" />} title={data.total ? 'No calls match' : 'No calls in this period'}>
            {data.total ? 'Try another search or status.' : 'A call appears here a moment after your app makes it.'}
          </Empty>
        ) : (
          <div className={`transition-opacity ${loading ? 'opacity-60' : ''}`}>
            <Table label="Calls" minWidth={640}>
              <thead>
                <tr>
                  {['Connection', 'Status', 'Tool', 'Time', 'Duration'].map((h) => (
                    <th key={h} scope="col" className={TH}>
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {data.items.map((r) => (
                  <tr key={r.id}>
                    <td className={`${TD} whitespace-nowrap`}>{nameOf(r.toolkit)}</td>
                    <td className={TD}>
                      <Pill tone={RUN[r.status].tone}>{RUN[r.status].label}</Pill>
                    </td>
                    <td className={`${TD} max-w-[240px] truncate font-mono text-[12px]`} title={r.tool_slug}>
                      {r.tool_slug}
                    </td>
                    <td className={`${TD} whitespace-nowrap text-[var(--lm-ink-2)]`}>{dateTime(r.created_at)}</td>
                    <td className={`${TD} whitespace-nowrap tabular-nums text-[var(--lm-ink-2)]`}>{took(r.duration_ms)}</td>
                  </tr>
                ))}
              </tbody>
            </Table>
            <div className="px-14 pb-12">
              <Pager page={page} size={25} total={data.matching} onPage={setPage} noun={data.matching === 1 ? 'call' : 'calls'} />
            </div>
          </div>
        )}
      </Card>
      <Note>What was sent and what came back is never kept. Calls are listed for 180 days. A blocked call didn’t run: the action wasn’t allowed, or its limit was reached.</Note>
    </>
  );
}
