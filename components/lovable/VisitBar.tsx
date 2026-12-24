'use client';

import { useEffect, useState } from 'react';
import { usePathname } from 'next/navigation';
import { toast } from 'sonner';
import { ArrowLeft, Clock, Loader2, UserCog } from 'lucide-react';
import { addVisitTime, currentVisit, leaveVisit, type Visit } from '@/lib/auth/visit';

/**
 * On every page while a Super Admin is inside a customer's account ("Switch to account"): whose account it is,
 * how long is left, more time, and the way back. Without a visit it shows nothing. styles/lumen.css makes room for it.
 */
export default function VisitBar() {
  const pathname = usePathname();
  const [visit, setVisit] = useState<Visit | null>(null);
  const [left, setLeft] = useState(0);
  const [busy, setBusy] = useState<'time' | 'leave' | null>(null);

  useEffect(() => {
    const look = () => {
      const v = currentVisit();
      setVisit((old) => (old?.id === v?.id && old?.until === v?.until ? old : v));
      if (v) setLeft(Math.max(0, Math.ceil((Date.parse(v.until) - Date.now()) / 60_000)));
    };
    look();
    const t = setInterval(look, 5000);
    return () => clearInterval(t);
  }, [pathname]);

  useEffect(() => {
    if (!visit) return;
    document.documentElement.dataset.visit = '1';
    return () => {
      delete document.documentElement.dataset.visit;
    };
  }, [visit]);

  if (!visit) return null;
  const who = visit.name || visit.email;

  const more = async () => {
    setBusy('time');
    try {
      const { until } = await addVisitTime();
      setVisit({ ...visit, until });
      setLeft(Math.ceil((Date.parse(until) - Date.now()) / 60_000));
      toast.success('Time added.');
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div role="region" aria-label="Customer account" className="lm-visit lm-night">
      <UserCog className="w-16 h-16 shrink-0" aria-hidden />
      <p className="min-w-0 flex-1 truncate" title={`${who} (${visit.email}). What you change is saved in their account and recorded under your name. AI builds use your own AI.`}>
        <span className="sm-max:hidden">You are in the account of </span>
        <strong className="font-semibold">{who}</strong>
        <span className="hidden lg:inline">. Changes are saved for them and recorded under your name. AI builds use your own AI.</span>
      </p>
      <span className={`shrink-0 whitespace-nowrap ${left <= 10 ? 'font-semibold' : ''}`}>{left} min left</span>
      <button className="lm-btn lm-btn-outline !h-28 shrink-0" onClick={more} disabled={!!busy} aria-label="Add time">
        {busy === 'time' ? <Loader2 className="w-14 h-14 animate-spin" /> : <Clock className="w-14 h-14" />}
        <span className="hidden sm:inline">Add time</span>
      </button>
      <button
        className="lm-btn lm-btn-dark !h-28 shrink-0"
        disabled={!!busy}
        onClick={() => {
          setBusy('leave');
          leaveVisit();
        }}
      >
        {busy === 'leave' ? <Loader2 className="w-14 h-14 animate-spin" /> : <ArrowLeft className="w-14 h-14" />} Back to admin
      </button>
    </div>
  );
}
