'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Eye, Loader2, LogOut } from 'lucide-react';
import { currentGuestVisit, endGuestVisit, GUEST_EVENT, type GuestVisit } from '@/lib/auth/guest';
import { useLumenProfile } from '@/lib/auth/browser';
import { clockOffset } from '@/lib/trials';

/** The admin's open guest visit. Undefined while loading, null when there is none (or it ended meanwhile). */
export function useGuestVisit() {
  const { profile } = useLumenProfile();
  const allowed = profile === undefined ? undefined : profile?.role === 'super_admin';
  const [visit, setVisit] = useState<GuestVisit | null | undefined>(undefined);
  const [leftMs, setLeftMs] = useState(0);
  const offset = useRef(0);

  const load = useCallback(async () => {
    const at = Date.now();
    try {
      const v = await currentGuestVisit();
      if (v) {
        offset.current = clockOffset(v.server_now, at);
        setLeftMs(Date.parse(v.expires_at) - Date.now() - offset.current);
      }
      // The same visit keeps the same object, so pages showing it don't load again
      setVisit((old) => (old && v && old.id === v.id ? old : v));
    } catch {
      // A passing connection problem isn't the end of a visit: every read is checked by the database anyway
      setVisit((old) => old ?? null);
    }
  }, []);

  useEffect(() => {
    if (allowed === undefined) return;
    if (!allowed) return setVisit(null);
    void load();
    const again = () => void load();
    const seen = () => document.visibilityState === 'visible' && again();
    const every = setInterval(seen, 30_000);
    window.addEventListener(GUEST_EVENT, again);
    document.addEventListener('visibilitychange', seen);
    return () => {
      clearInterval(every);
      window.removeEventListener(GUEST_EVENT, again);
      document.removeEventListener('visibilitychange', seen);
    };
  }, [allowed, load]);

  useEffect(() => {
    if (!visit) return;
    const t = setInterval(() => {
      const left = Date.parse(visit.expires_at) - Date.now() - offset.current;
      setLeftMs(left);
      if (left <= 0) setVisit(null);
    }, 1000);
    return () => clearInterval(t);
  }, [visit]);

  return { visit, minutesLeft: Math.max(1, Math.ceil(leftMs / 60_000)) };
}

/** Says whose account is open as a guest, how long is left, and lets the admin leave. Shows nothing without a visit. */
export default function GuestBar({ state }: { state?: ReturnType<typeof useGuestVisit> }) {
  return state ? <Bar {...state} /> : <OwnBar />;
}

function OwnBar() {
  return <Bar {...useGuestVisit()} />;
}

function Bar({ visit, minutesLeft }: ReturnType<typeof useGuestVisit>) {
  const router = useRouter();
  const inside = usePathname() === '/guest';
  const [leaving, setLeaving] = useState(false);
  if (!visit) return null;

  const leave = async () => {
    setLeaving(true);
    try {
      await endGuestVisit(visit.id);
      toast.success(`You left ${visit.email}. The visit is in the audit log.`);
      if (inside) router.push('/admin?tab=users');
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setLeaving(false);
    }
  };

  return (
    <div role="region" aria-label="Guest visit" className={`${inside ? 'sticky top-0' : 'relative'} z-40 border-b border-[var(--lm-warn-line)] bg-[var(--lm-bg)] [background-image:linear-gradient(var(--lm-warn-bg),var(--lm-warn-bg))] text-[var(--lm-warn-ink)]`}>
      <div className="px-16 sm:px-20 py-8 flex flex-wrap items-center gap-x-12 gap-y-6 text-[13px]">
        <Eye className="w-16 h-16 shrink-0" aria-hidden />
        <p className="flex-1 min-w-[200px] break-words">
          {inside ? 'You are viewing' : 'You still have a guest visit open in'} <strong className="font-semibold">{visit.full_name ? `${visit.full_name} (${visit.email})` : visit.email}</strong>
          {inside ? ' as a guest. You can look, but not change anything.' : '.'} {minutesLeft} min left.
        </p>
        <div className="flex gap-8">
          {!inside && (
            <button className="lm-btn lm-btn-outline !h-30" onClick={() => router.push('/guest')}>
              Go back in
            </button>
          )}
          <button className="lm-btn lm-btn-dark !h-30" onClick={leave} disabled={leaving}>
            {leaving ? <Loader2 className="w-14 h-14 animate-spin" /> : <LogOut className="w-14 h-14" />} Leave account
          </button>
        </div>
      </div>
    </div>
  );
}
