'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { CreditCard, FolderOpen, Globe, Home, Menu, Settings, Star, X } from 'lucide-react';
import Logo from '@/components/lovable/Logo';
import AccountMenu from '@/components/lovable/AccountMenu';
import { useLumenUser } from '@/lib/auth/browser';
import { useMyPlan } from '@/lib/billing-client';
import { loadProjects, type ProjectSummary } from '@/lib/projects/client';

export type SidebarPage = 'home' | 'all' | 'starred';

const RECENTS = 8;

/**
 * The left column on the home and projects pages: the account at the top, Home, the project lists,
 * the projects opened last, and Settings at the bottom. On phones it is a drawer behind a menu button.
 */
export default function AppSidebar({ page, onOpenSettings }: { page: SidebarPage; onOpenSettings?: () => void }) {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('keydown', esc);
    return () => document.removeEventListener('keydown', esc);
  }, [open]);

  return (
    <>
      {/* Phones and small tablets: a slim bar with the menu button */}
      <div className="lm-side-bar md:hidden sticky top-0 z-40 h-52 flex items-center justify-between px-12">
        <button className="lm-btn lm-btn-ghost lm-icon-btn" onClick={() => setOpen(true)} aria-label="Open menu" aria-expanded={open}>
          <Menu className="w-18 h-18" />
        </button>
        <Logo />
        <span className="w-32" aria-hidden />
      </div>

      <aside aria-label="Main menu" className="lm-side hidden md:flex sticky top-0 h-screen w-[232px] shrink-0">
        <SidebarBody page={page} onOpenSettings={onOpenSettings} />
      </aside>

      {open && (
        <div className="md:hidden fixed inset-0 z-50" role="dialog" aria-modal="true" aria-label="Main menu">
          <button className="absolute inset-0 bg-[var(--lm-scrim)]" onClick={() => setOpen(false)} aria-label="Close menu" />
          <aside className="lm-side relative flex h-full w-[264px] max-w-[85vw] lm-pop-in">
            <button className="absolute top-10 right-8 lm-btn lm-btn-ghost lm-icon-btn" onClick={() => setOpen(false)} aria-label="Close menu">
              <X className="w-16 h-16" />
            </button>
            <SidebarBody
              page={page}
              onOpenSettings={
                onOpenSettings &&
                (() => {
                  setOpen(false);
                  onOpenSettings();
                })
              }
              onNavigate={() => setOpen(false)}
            />
          </aside>
        </div>
      )}
    </>
  );
}

function SidebarBody({ page, onOpenSettings, onNavigate }: { page: SidebarPage; onOpenSettings?: () => void; onNavigate?: () => void }) {
  const user = useLumenUser();
  const [recents, setRecents] = useState<ProjectSummary[] | null>(null);

  const reload = useCallback(async () => {
    try {
      const all = await loadProjects();
      setRecents([...all].sort((a, b) => +new Date(b.last_opened_at) - +new Date(a.last_opened_at)).slice(0, RECENTS));
    } catch {
      setRecents([]);
    }
  }, []);

  useEffect(() => {
    if (!user) return;
    reload();
    const onChange = () => reload();
    window.addEventListener('lumen-projects-change', onChange);
    return () => window.removeEventListener('lumen-projects-change', onChange);
  }, [user, reload]);

  return (
    <div className="flex flex-col w-full h-full min-h-0 py-12">
      <div className="px-14 h-36 flex items-center">
        <Logo />
      </div>
      {user && (
        <div className="px-8 mt-10">
          <AccountMenu variant="sidebar" />
        </div>
      )}

      <nav className="mt-12 px-8 flex flex-col gap-2" aria-label="Pages">
        <SideLink href="/" icon={Home} label="Home" active={page === 'home'} onNavigate={onNavigate} />
        {user && <PlanLink onNavigate={onNavigate} />}
      </nav>

      {user && (
        <>
          <div className="lm-side-heading">Projects</div>
          <nav className="px-8 flex flex-col gap-2" aria-label="Projects">
            <SideLink href="/projects" icon={FolderOpen} label="All projects" active={page === 'all'} onNavigate={onNavigate} />
            <SideLink href="/projects?tab=starred" icon={Star} label="Starred" active={page === 'starred'} onNavigate={onNavigate} />
          </nav>

          <div className="lm-side-heading">Recents</div>
          <nav className="px-8 flex-1 flex flex-col gap-2 min-h-0 overflow-y-auto lm-scroll" aria-label="Recent projects">
            {recents === null ? (
              Array.from({ length: 3 }).map((_, i) => <div key={i} className="h-30 mx-6 my-2 rounded-8 bg-[var(--lm-chip)] animate-pulse" />)
            ) : recents.length ? (
              recents.map((p) => (
                <SideLink key={p.id} href={`/generation?project=${p.id}`} icon={Globe} label={p.name} onNavigate={onNavigate} />
              ))
            ) : (
              <div className="px-10 py-6 text-[12px] text-[var(--lm-ink-3)]">Projects you open show up here.</div>
            )}
          </nav>
        </>
      )}

      <div className="mt-auto pt-12 px-8">
        {onOpenSettings && (
          <button className="lm-side-link w-full" onClick={onOpenSettings}>
            <Settings className="w-15 h-15 shrink-0" />
            <span className="truncate">Settings</span>
          </button>
        )}
      </div>
    </div>
  );
}

/** Only for people who follow a plan: not for admins, and not while plans are off */
function PlanLink({ onNavigate }: { onNavigate?: () => void }) {
  const { mine } = useMyPlan();
  return mine?.plan ? <SideLink href="/billing" icon={CreditCard} label="Plan & billing" onNavigate={onNavigate} /> : null;
}

function SideLink({
  href,
  icon: Icon,
  label,
  active,
  onNavigate,
}: {
  href: string;
  icon: typeof Home;
  label: string;
  active?: boolean;
  onNavigate?: () => void;
}) {
  return (
    <Link href={href} className="lm-side-link" data-active={active || undefined} aria-current={active ? 'page' : undefined} onClick={onNavigate} title={label}>
      <Icon className="w-15 h-15 shrink-0" />
      <span className="truncate">{label}</span>
    </Link>
  );
}
