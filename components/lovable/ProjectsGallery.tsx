'use client';

import LearnButton from '@/components/lovable/guide/LearnButton';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { ArrowRight, ExternalLink, Loader2, MoreHorizontal, Pencil, Search, Star, StarOff, Trash2, X } from 'lucide-react';
import { timeAgo, useLumenProfile } from '@/lib/auth/browser';
import { deleteProject, loadProjects, projectLiveUrl, renameProject, setPinned, type ProjectSummary } from '@/lib/projects/client';
import { hostOf } from '@/lib/cloud/sites-client';
import { confirmDialog } from '@/lib/ui/confirm';

export type ProjectTab = 'mine' | 'recent' | 'pinned' | 'published';
type Tab = ProjectTab | 'templates';
const TABS: { id: Tab; label: string }[] = [
  { id: 'recent', label: 'Recently viewed' },
  { id: 'mine', label: 'My projects' },
  { id: 'pinned', label: 'Starred' },
  { id: 'published', label: 'Published' },
];
const TEMPLATES_TAB: { id: Tab; label: string } = { id: 'templates', label: 'Templates' };

const EMPTY: Record<ProjectTab, string> = {
  mine: 'Everything you build is saved here by itself, so you can always carry on later. Describe your first idea to begin.',
  recent: 'Projects you open show up here, so you can quickly get back to what you were doing.',
  pinned: 'Keep the projects you use most in one place. Open a project’s ⋯ menu and choose Star.',
  published: 'Projects that people can visit online show here. Open one and press Publish at the top right.',
};

/**
 * The signed-in person's saved projects, with search and tabs. Used on the home page (a few,
 * with "Browse all") and on /projects (all of them).
 *
 * `templates` adds a Templates tab: it gets the search text and returns what to show there.
 * Someone with no projects yet lands on that tab.
 */
export default function ProjectsGallery({
  limit,
  browseAll = true,
  title,
  templates,
  initialTab = 'recent',
}: {
  limit?: number;
  browseAll?: boolean;
  title?: string;
  templates?: (query: string) => React.ReactNode;
  initialTab?: ProjectTab;
}) {
  const router = useRouter();
  const [projects, setProjects] = useState<ProjectSummary[] | null>(null);
  const [error, setError] = useState('');
  const [tab, setTab] = useState<Tab>(initialTab);
  useEffect(() => setTab(initialTab), [initialTab]);
  const { user, profile } = useLumenProfile();
  const owner = (profile?.full_name || profile?.email || user?.email || '').trim();
  const ownerInitials = owner
    .split(/[\s@._-]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w.charAt(0).toUpperCase())
    .join('');
  // Until the person picks a tab themselves, an empty project list opens on Templates
  const pickedTab = useRef(false);
  const [searching, setSearching] = useState(false);
  const [query, setQuery] = useState('');
  const searchRef = useRef<HTMLInputElement>(null);
  const hasTemplates = !!templates;
  const tabs = hasTemplates ? [...TABS, TEMPLATES_TAB] : TABS;
  const onTemplates = hasTemplates && tab === 'templates';

  const reload = useCallback(async () => {
    try {
      setProjects(await loadProjects());
      setError('');
    } catch (e) {
      setError((e as Error).message);
      setProjects((p) => p ?? []);
    }
  }, []);

  useEffect(() => {
    reload();
    const onChange = () => reload();
    const onVisible = () => document.visibilityState === 'visible' && reload();
    window.addEventListener('lumen-projects-change', onChange);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.removeEventListener('lumen-projects-change', onChange);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [reload]);

  // Pictures are taken a few seconds after a save; check again shortly for any that are missing
  useEffect(() => {
    if (!projects?.some((p) => !p.thumbnail_path && Date.now() - new Date(p.updated_at).getTime() < 60_000)) return;
    const t = setTimeout(reload, 8000);
    return () => clearTimeout(t);
  }, [projects, reload]);

  useEffect(() => {
    if (searching) searchRef.current?.focus();
  }, [searching]);

  const noProjects = projects !== null && projects.length === 0 && !error;
  useEffect(() => {
    if (hasTemplates && noProjects && !pickedTab.current) setTab('templates');
  }, [hasTemplates, noProjects]);

  // On a narrow screen the tab bar scrolls sideways: keep the lit tab in view (the page itself stays put)
  const barRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const bar = barRef.current;
    const lit = bar?.querySelector<HTMLElement>('button[aria-pressed="true"]');
    if (!bar || !lit) return;
    const left = lit.offsetLeft; // measured from the bar, which is this button's positioned parent
    if (left < bar.scrollLeft) bar.scrollLeft = left - 8;
    else if (left + lit.offsetWidth > bar.scrollLeft + bar.clientWidth) bar.scrollLeft = left + lit.offsetWidth - bar.clientWidth + 8;
  }, [tab]);

  const shown = useMemo(() => {
    if (tab === 'templates') return [];
    let list = [...(projects ?? [])];
    if (tab === 'recent') list.sort((a, b) => +new Date(b.last_opened_at) - +new Date(a.last_opened_at));
    if (tab === 'pinned') list = list.filter((p) => p.pinned);
    if (tab === 'published') list = list.filter((p) => p.sites?.status === 'live');
    const q = query.trim().toLowerCase();
    if (q) list = list.filter((p) => p.name.toLowerCase().includes(q) || (p.prompt || '').toLowerCase().includes(q));
    return list;
  }, [projects, tab, query]);

  const visible = limit ? shown.slice(0, limit) : shown;

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-12">
        {title && (
          <div className="w-full mb-4">
            <h1 className="text-[24px] font-semibold tracking-[-0.02em]">{title}</h1>
            <p className="mt-4 mb-12 max-w-[640px] text-[13px] leading-[19px] text-[var(--lm-ink-2)]">Every website and app you build is saved here by itself. Open one to carry on where you left off, or use its ⋯ menu to rename, star or delete it.</p>
            <LearnButton guide="projects" />
          </div>
        )}
        <div ref={barRef} className="relative flex items-center gap-4 overflow-x-auto max-w-full">
          {searching ? (
            <div className="flex items-center gap-6 h-34 pl-12 pr-6 rounded-full bg-[var(--lm-tab-on)] border border-[var(--lm-line-2)]">
              <Search className="w-14 h-14 text-[var(--lm-ink-3)] shrink-0" />
              <input
                ref={searchRef}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    setQuery('');
                    setSearching(false);
                  }
                }}
                placeholder={onTemplates ? 'Search templates' : 'Search projects'}
                aria-label={onTemplates ? 'Search templates' : 'Search projects'}
                className="w-[150px] sm:w-[200px] bg-transparent outline-none text-[14px]"
              />
              <button
                className="w-32 h-32 -mr-6 rounded-full flex items-center justify-center text-[var(--lm-ink-3)] hover:bg-[var(--lm-chip)]"
                onClick={() => {
                  setQuery('');
                  setSearching(false);
                }}
                aria-label="Close search"
              >
                <X className="w-12 h-12" />
              </button>
            </div>
          ) : (
            <button className="w-34 h-34 rounded-8 flex items-center justify-center text-[var(--lm-ink-2)] hover:text-[var(--lm-ink)] hover:bg-[var(--lm-chip)] shrink-0" onClick={() => setSearching(true)} aria-label="Search" title="Search">
              <Search className="w-15 h-15" />
            </button>
          )}
          {tabs.map((t) => (
            <button
              key={t.id}
              onClick={() => {
                pickedTab.current = true;
                setTab(t.id);
              }}
              aria-pressed={tab === t.id}
              className={`h-32 px-12 rounded-[var(--lm-r-btn)] text-[13px] whitespace-nowrap transition-colors shrink-0 ${
                tab === t.id ? 'bg-[var(--lm-tab-on)] text-[var(--lm-ink)] font-medium' : 'text-[var(--lm-ink-2)] hover:text-[var(--lm-ink)]'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
        {browseAll && !onTemplates && (
          <Link href="/projects" className="inline-flex items-center gap-6 text-[13px] text-[var(--lm-ink-2)] hover:text-[var(--lm-ink)] hover:gap-8 transition-all">
            Browse all <ArrowRight className="w-15 h-15" />
          </Link>
        )}
      </div>

      {error && <div className="mt-14 text-[13px] text-[var(--lm-danger-ink)]">Your projects could not be loaded. They are safe: reload the page to try again. <span className="text-[var(--lm-ink-3)]">({error})</span></div>}

      {onTemplates && templates?.(query)}

      {!onTemplates && (
        <div className="mt-20 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-20 gap-y-24">
          {projects === null
            ? Array.from({ length: limit ? Math.min(limit, 3) : 6 }).map((_, i) => (
                <div key={i}>
                  <div className="aspect-[16/10] rounded-16 bg-[var(--lm-chip)] animate-pulse" />
                  <div className="mt-10 h-14 w-[60%] rounded-6 bg-[var(--lm-chip)] animate-pulse" />
                </div>
              ))
            : visible.map((p) => <ProjectCard key={p.id} project={p} initials={ownerInitials} onOpen={() => router.push(`/generation?project=${p.id}`)} />)}
        </div>
      )}

      {!onTemplates && tab !== 'templates' && projects !== null && !visible.length && (
        <div className="py-40 text-center">
          <div className="text-[15px] font-medium">{query ? 'No projects match your search' : tab === 'mine' ? 'No projects yet' : `Nothing in ${TABS.find((t) => t.id === tab)!.label} yet`}</div>
          <div className="mt-4 mx-auto max-w-[440px] text-[14px] leading-[21px] text-[var(--lm-ink-2)]">{query ? 'Try another word, or clear the search to see everything.' : EMPTY[tab]}</div>
          {!query && !limit && tab === 'mine' && (
            <Link href="/" className="lm-btn lm-btn-accent mt-16">
              Start building
            </Link>
          )}
        </div>
      )}

      {!onTemplates && limit && shown.length > limit && (
        <div className="mt-24 text-center">
          <Link href="/projects" className="lm-btn lm-btn-outline">
            See all {shown.length} projects <ArrowRight className="w-14 h-14" />
          </Link>
        </div>
      )}
    </div>
  );
}

function ProjectCard({ project: p, initials, onOpen }: { project: ProjectSummary; initials: string; onOpen: () => void }) {
  const [menu, setMenu] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [name, setName] = useState(p.name);
  const [busy, setBusy] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const live = projectLiveUrl(p);
  const status = p.sites?.status;

  useEffect(() => {
    if (!menu) return;
    const close = (e: MouseEvent) => !menuRef.current?.contains(e.target as Node) && setMenu(false);
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setMenu(false);
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', esc);
    };
  }, [menu]);

  const run = async (fn: () => Promise<void>, done?: string) => {
    setBusy(true);
    try {
      await fn();
      if (done) toast.success(done);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const saveName = () => {
    const next = name.trim();
    setRenaming(false);
    if (!next || next === p.name) return setName(p.name);
    run(() => renameProject(p.id, next));
  };

  return (
    <div className={`group relative ${busy ? 'opacity-60 pointer-events-none' : ''}`}>
      <button onClick={onOpen} className="block w-full text-left" aria-label={`Open ${p.name}`}>
        <div className="relative aspect-[16/10] rounded-12 overflow-hidden border border-[var(--lm-line)] bg-[#1e1f23] group-hover:border-[var(--lm-line-2)] transition-all">
          {p.thumbnailUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={p.thumbnailUrl} alt="" className="w-full h-full object-cover object-top group-hover:scale-[1.015] transition-transform duration-300" />
          ) : (
            <div className="lm-thumb-empty w-full h-full flex items-center justify-center">
              <span className="text-[40px] font-semibold text-[var(--lm-ink)]/25">{p.name.charAt(0).toUpperCase()}</span>
            </div>
          )}
          {status && status !== 'new' && (
            <span
              className={`absolute bottom-10 left-10 inline-flex items-center gap-4 h-22 px-10 rounded-full text-[11px] font-medium backdrop-blur bg-[rgba(30,31,35,0.88)] ${
                status === 'live' ? 'text-white' : status === 'building' ? 'text-[var(--lm-warn-ink)]' : 'text-[var(--lm-danger-ink)]'
              }`}
            >
              {status === 'building' && <Loader2 className="w-10 h-10 animate-spin" />}
              {status === 'live' ? 'Published' : status === 'building' ? 'Publishing' : 'Publish failed'}
            </span>
          )}
          {p.pinned && (
            <span className="absolute top-10 right-10 w-22 h-22 rounded-full bg-[rgba(30,31,35,0.88)] text-[#fcd34d] backdrop-blur flex items-center justify-center" title="Starred">
              <Star className="w-11 h-11 fill-current" />
            </span>
          )}
        </div>
      </button>

      <div className="mt-10 flex items-start gap-10">
        <div className="w-26 h-26 shrink-0 rounded-full flex items-center justify-center text-[10px] font-semibold bg-[#2f9e6e] text-white" aria-hidden>
          {initials || p.name.charAt(0).toUpperCase()}
        </div>
        <div className="min-w-0 flex-1">
          {renaming ? (
            <input
              autoFocus
              value={name}
              maxLength={80}
              onChange={(e) => setName(e.target.value)}
              onBlur={saveName}
              onKeyDown={(e) => {
                if (e.key === 'Enter') saveName();
                if (e.key === 'Escape') {
                  setName(p.name);
                  setRenaming(false);
                }
              }}
              aria-label="Project name"
              className="lm-input !h-26 !text-[14px] !px-6"
            />
          ) : (
            <button onClick={onOpen} className="block max-w-full text-left text-[14px] font-medium truncate hover:underline" title={p.name}>
              {p.name}
            </button>
          )}
          <div className="text-[12px] text-[var(--lm-ink-3)] truncate">
            Edited {timeAgo(p.updated_at)}
            {live && (
              <>
                {' · '}
                <a href={live} target="_blank" rel="noopener noreferrer" className="hover:text-[var(--lm-ink)] hover:underline">
                  {hostOf(live)}
                </a>
              </>
            )}
          </div>
        </div>
        <div ref={menuRef} className="relative shrink-0">
          <button
            className="lm-icon-btn rounded-8 text-[var(--lm-ink-2)] hover:bg-[var(--lm-chip)]"
            onClick={() => setMenu((v) => !v)}
            aria-label={`More options for ${p.name}`}
            aria-haspopup="menu"
            aria-expanded={menu}
          >
            <MoreHorizontal className="w-16 h-16" />
          </button>
          {menu && (
            <div role="menu" className="lm-card absolute right-0 bottom-32 z-30 w-[200px] p-6 !rounded-12 lm-pop-in">
              <button role="menuitem" className="lm-btn lm-btn-ghost w-full !justify-start" onClick={() => { setMenu(false); onOpen(); }}>
                <ArrowRight className="w-14 h-14" /> Open in builder
              </button>
              {live && (
                <a role="menuitem" href={live} target="_blank" rel="noopener noreferrer" className="lm-btn lm-btn-ghost w-full !justify-start" onClick={() => setMenu(false)}>
                  <ExternalLink className="w-14 h-14" /> Visit live site
                </a>
              )}
              <button role="menuitem" className="lm-btn lm-btn-ghost w-full !justify-start" onClick={() => { setMenu(false); run(() => setPinned(p.id, !p.pinned)); }}>
                {p.pinned ? <StarOff className="w-14 h-14" /> : <Star className="w-14 h-14" />} {p.pinned ? 'Remove star' : 'Star'}
              </button>
              <button role="menuitem" className="lm-btn lm-btn-ghost w-full !justify-start" onClick={() => { setMenu(false); setRenaming(true); }}>
                <Pencil className="w-14 h-14" /> Rename
              </button>
              <div className="h-1 bg-[var(--lm-line)] my-4" />
              <button
                role="menuitem"
                className="lm-btn lm-btn-ghost w-full !justify-start !text-[var(--lm-danger-ink)]"
                onClick={async () => {
                  setMenu(false);
                  const note = p.site_id ? ' Its published site stays online; delete it from My sites if you want it gone too.' : '';
                  const ok = await confirmDialog({ title: `Delete "${p.name}"?`, message: `Its saved code is removed and this cannot be undone.${note}`, confirmLabel: 'Delete project', danger: true });
                  if (ok) run(() => deleteProject(p), 'Project deleted');
                }}
              >
                <Trash2 className="w-14 h-14" /> Delete
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
