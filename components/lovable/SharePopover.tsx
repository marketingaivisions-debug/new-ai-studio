'use client';

import { useState } from 'react';
import { Check, Eye, Globe, Link2, Share2, UserPlus } from 'lucide-react';
import { useLumenProfile } from '@/lib/auth/browser';
import { hostOf, primaryUrl, useSandboxSite } from '@/lib/cloud/sites-client';
import { usePopover } from './usePopover';

function CopyRow({ icon, title, sub, url, empty }: { icon: React.ReactNode; title: string; sub: string; url: string; empty: string }) {
  const [done, setDone] = useState(false);
  return (
    <div className="flex items-center gap-12">
      <div className="w-36 h-36 rounded-10 bg-[var(--lm-chip)] flex items-center justify-center shrink-0 text-[var(--lm-ink-2)]">{icon}</div>
      <div className="flex-1 min-w-0">
        <div className="text-[13px] text-[var(--lm-ink-3)]">{title}</div>
        <div className="text-[14px] font-medium truncate">{url ? hostOf(url) : empty}</div>
        {url && <div className="text-[12px] text-[var(--lm-ink-3)]">{sub}</div>}
      </div>
      {url && (
        <button
          className="lm-btn lm-btn-outline !h-30 !px-10 !text-[12px] shrink-0"
          onClick={() =>
            navigator.clipboard.writeText(url).then(() => {
              setDone(true);
              setTimeout(() => setDone(false), 1400);
            })
          }
        >
          {done ? <Check className="w-12 h-12 text-[var(--lm-ok)]" /> : <Link2 className="w-12 h-12" />} {done ? 'Copied' : 'Copy'}
        </button>
      )}
    </div>
  );
}

/**
 * The Share button with its panel: the links people can open (the published site, and the live preview
 * while it runs) and who owns the project. Projects belong to one person; inviting others to edit
 * together isn't part of AI Studio yet, so the panel says so instead of showing a form that does nothing.
 */
export default function SharePopover({ sandboxId, previewUrl }: { sandboxId?: string | null; previewUrl?: string | null }) {
  const { open, setOpen, ref, triggerRef } = usePopover();
  const { profile } = useLumenProfile();
  const { site } = useSandboxSite(sandboxId);
  const liveUrl = site ? primaryUrl(site) : '';
  const name = profile?.full_name || profile?.email?.split('@')[0] || 'You';
  const initial = (name.trim()[0] || 'Y').toUpperCase();

  return (
    <div className="relative" ref={ref}>
      <button
        ref={triggerRef}
        className="lm-btn lm-btn-outline"
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="dialog"
        aria-expanded={open}
        title="Share"
        aria-label="Share"
      >
        <Share2 className="w-14 h-14" /> <span className="hidden lg:inline">Share</span>
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Share project"
          // Phones: the button isn't at the edge, so the panel takes the screen's width instead of hanging from it
          className="absolute right-0 top-[calc(100%+10px)] w-[380px] sm-max:fixed sm-max:inset-x-12 sm-max:top-62 sm-max:w-auto sm-max:max-h-[calc(100dvh-74px)] sm-max:overflow-y-auto z-50 lm-card !rounded-20 p-18 shadow-[0_16px_40px_rgba(0,0,0,0.35)] flex flex-col gap-16"
        >
          <h2 className="text-[17px] font-semibold">Share project</h2>

          <CopyRow icon={<Globe className="w-16 h-16" />} title="Live site" sub="Anyone with the link can open it" url={liveUrl} empty="Not published yet" />
          <CopyRow
            icon={<Eye className="w-16 h-16" />}
            title="Preview link"
            sub="Works while this preview is running"
            url={previewUrl || ''}
            empty="Starts when your preview is ready"
          />

          <div className="border-t border-[var(--lm-line)] pt-14 flex items-center gap-12">
            <div className="w-36 h-36 rounded-full bg-[var(--lm-brand)] text-white flex items-center justify-center text-[14px] font-semibold shrink-0">{initial}</div>
            <div className="flex-1 min-w-0">
              <div className="text-[14px] font-medium truncate">
                {name}{name !== 'You' && <span className="text-[var(--lm-ink-3)] font-normal"> (You)</span>}
              </div>
              {profile?.email && <div className="text-[12px] text-[var(--lm-ink-3)] truncate">{profile.email}</div>}
            </div>
            <span className="text-[13px] text-[var(--lm-ink-3)]">Owner</span>
          </div>

          <div className="rounded-14 bg-[var(--lm-chip)] p-12 flex items-start gap-10 text-[12px] text-[var(--lm-ink-2)]">
            <UserPlus className="w-14 h-14 mt-2 shrink-0 text-[var(--lm-ink-3)]" />
            Inviting others to edit this project with you isn&apos;t available yet. Share the live or preview link to show your work.
          </div>
        </div>
      )}
    </div>
  );
}
