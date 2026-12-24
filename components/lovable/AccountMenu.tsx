'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { ChevronsUpDown, CreditCard, FolderOpen, LogOut, Rocket, ShieldCheck, UserCog } from 'lucide-react';
import { signOut, useLumenProfile } from '@/lib/auth/browser';
import { ROLE_LABEL } from '@/lib/auth/config';
import { currentVisit } from '@/lib/auth/visit';
import { loadMyPlan } from '@/lib/billing-client';

/**
 * Header controls for the signed-in person: an "Admin" button for admin roles, and an avatar
 * menu with Account & security and Sign out. Renders nothing when sign-in is off.
 */
export default function AccountMenu({ showAdminButton = true, variant = 'avatar' }: { showAdminButton?: boolean; variant?: 'avatar' | 'sidebar' }) {
  const { user, profile } = useLumenProfile();
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [leaving, setLeaving] = useState(false);
  // Plans are on for this person
  const [plans, setPlans] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    void loadMyPlan().then((m) => setPlans(!!m?.plan));
    const close = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', esc);
    };
  }, [open]);

  if (!user) return null;
  const email = profile?.email || user.email || 'Your account';
  const name = profile?.full_name || email;
  const initial = name.trim().charAt(0).toUpperCase();
  const isAdmin = !!profile && profile.role !== 'customer';
  const onAdmin = pathname?.startsWith('/admin');

  return (
    <div className={variant === 'sidebar' ? 'w-full' : 'flex items-center gap-6'}>
      {variant === 'avatar' && showAdminButton && isAdmin && !onAdmin && (
        // On phones this lives only in the account menu ("Admin dashboard"), to keep the header on one line
        <Link href="/admin" className="lm-btn lm-btn-outline sm-max:!hidden" aria-label="Admin dashboard">
          <ShieldCheck className="w-14 h-14" />
          <span className="hidden sm:inline">Admin</span>
        </Link>
      )}
      <div ref={ref} className={variant === 'sidebar' ? 'relative w-full' : 'relative'}>
        {variant === 'sidebar' ? (
          <button
            className="lm-side-account"
            onClick={() => setOpen((v) => !v)}
            aria-label="Account menu"
            aria-haspopup="menu"
            aria-expanded={open}
            title={email}
          >
            <span className="w-26 h-26 shrink-0 rounded-full flex items-center justify-center text-[11px] font-semibold bg-[#2f9e6e] text-white">{initial}</span>
            <span className="min-w-0 flex-1 text-left">
              <span className="block truncate text-[13px] font-semibold text-[var(--lm-ink)]">{name}</span>
              {profile && <span className="block truncate text-[11px] text-[var(--lm-ink-3)]">{ROLE_LABEL[profile.role]}</span>}
            </span>
            <ChevronsUpDown className="w-14 h-14 shrink-0 text-[var(--lm-ink-3)]" />
          </button>
        ) : (
        <button
          className="lm-avatar-btn w-32 h-32 rounded-full flex items-center justify-center text-[13px] font-semibold bg-[var(--lm-ink)] text-[var(--lm-on-ink)]"
          onClick={() => setOpen((v) => !v)}
          aria-label="Account menu"
          aria-haspopup="menu"
          aria-expanded={open}
          title={email}
        >
          {initial}
        </button>
        )}
        {open && (
          <div role="menu" className={`lm-card absolute top-full mt-8 z-50 w-[248px] p-6 !rounded-14 lm-pop-in ${variant === 'sidebar' ? 'left-0' : 'right-0'}`}>
            <div className="px-10 py-8">
              <div className="text-[13px] font-medium text-[var(--lm-ink)] truncate" title={name}>
                {name}
              </div>
              <div className="text-[12px] text-[var(--lm-ink-3)] truncate" title={email}>
                {email}
              </div>
              {profile && (
                <span className="mt-6 inline-flex items-center h-20 px-8 rounded-full bg-[var(--lm-chip)] text-[11px] font-medium text-[var(--lm-ink-2)]">
                  {ROLE_LABEL[profile.role]}
                </span>
              )}
            </div>
            <div className="h-1 bg-[var(--lm-line)] my-4" />
            <Link role="menuitem" href="/account" className="lm-btn lm-btn-ghost w-full !justify-start" onClick={() => setOpen(false)}>
              <UserCog className="w-14 h-14" /> Account & security
            </Link>
            {plans && (
              <Link role="menuitem" href="/billing" className="lm-btn lm-btn-ghost w-full !justify-start" onClick={() => setOpen(false)}>
                <CreditCard className="w-14 h-14" /> Plan & billing
              </Link>
            )}
            <Link role="menuitem" href="/projects" className="lm-btn lm-btn-ghost w-full !justify-start" onClick={() => setOpen(false)}>
              <FolderOpen className="w-14 h-14" /> My projects
            </Link>
            <Link role="menuitem" href="/sites" className="lm-btn lm-btn-ghost w-full !justify-start" onClick={() => setOpen(false)}>
              <Rocket className="w-14 h-14" /> My sites
            </Link>
            {isAdmin && (
              <Link role="menuitem" href="/admin" className="lm-btn lm-btn-ghost w-full !justify-start" onClick={() => setOpen(false)}>
                <ShieldCheck className="w-14 h-14" /> Admin dashboard
              </Link>
            )}
            <button
              role="menuitem"
              className="lm-btn lm-btn-ghost w-full !justify-start"
              onClick={async () => {
                setLeaving(true);
                await signOut();
              }}
              disabled={leaving}
            >
              <LogOut className="w-14 h-14" /> {currentVisit() ? (leaving ? 'Going back…' : 'Back to admin') : leaving ? 'Signing out…' : 'Sign out'}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
