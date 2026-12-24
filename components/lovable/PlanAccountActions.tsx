'use client';

import { brand } from '@/config/brand';
import { useState } from 'react';
import { toast } from 'sonner';
import { Loader2, LogOut, RefreshCw } from 'lucide-react';
import { DEFAULT_STUDIO_MODEL } from '@/config/app.config';
import { aiConnectionChanged, askToSwitchPlan, type PlanKind } from './aiConnection';

/** The AI account behind a model, when the model builds with someone's own sign-in */
export function planKindOf(model: string): PlanKind | null {
  if (model.startsWith('claude-code/')) return 'plan';
  if (model.startsWith('codex/')) return 'chatgpt';
  if (model.startsWith('antigravity/')) return 'google';
  return null;
}

const PLAN: Record<PlanKind, { url: string; name: string; account: string }> = {
  plan: { url: '/api/ai-plan', name: 'your AI plan', account: 'account' },
  chatgpt: { url: '/api/codex-plan', name: 'Codex', account: 'ChatGPT account' },
  google: { url: '/api/antigravity-plan', name: 'Antigravity', account: 'Google account' },
};

/**
 * Switch account and Sign out for the AI account in use, on the "Currently using" box. Sign out works even when the
 * account's own card can't check the sign-in; Switch opens the account's own card at its sign-in.
 */
export default function PlanAccountActions({ kind, model, onModelChange }: { kind: PlanKind; model: string; onModelChange: (m: string) => void }) {
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const p = PLAN[kind];

  const signOut = async () => {
    setBusy(true);
    try {
      const res = await fetch(p.url, {
        method: 'POST',
        cache: 'no-store',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'disconnect' }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success) {
        toast.error(String(data?.error || 'Could not sign out. Try again.'));
        return;
      }
      setConfirm(false);
      if (planKindOf(model) === kind) onModelChange(`claude-code/${DEFAULT_STUDIO_MODEL}`);
      toast.success(`Signed out of ${p.name}. Connect any account again whenever you like.`);
      aiConnectionChanged();
    } catch {
      toast.error(`Couldn't reach ${brand.shortName}. Check your connection and try again.`);
    } finally {
      setBusy(false);
    }
  };

  if (confirm) {
    return (
      <div className="mt-14 flex flex-wrap items-center gap-8">
        <span className="text-[13px] text-[var(--lm-ink-2)]">Sign out of {p.name} in {brand.shortName}?</span>
        <button type="button" className="lm-btn lm-btn-dark !h-32 !px-12" disabled={busy} onClick={signOut}>
          {busy ? <Loader2 className="w-14 h-14 animate-spin" aria-hidden /> : <LogOut className="w-14 h-14" aria-hidden />} Yes, sign out
        </button>
        <button type="button" className="lm-btn lm-btn-outline !h-32 !px-12" disabled={busy} onClick={() => setConfirm(false)}>
          Keep it
        </button>
      </div>
    );
  }
  return (
    <div className="mt-14 flex flex-wrap items-center gap-8">
      <button type="button" className="lm-btn lm-btn-outline !h-32 !px-12" onClick={() => askToSwitchPlan(kind, true)}>
        <RefreshCw className="w-14 h-14" aria-hidden /> Switch {p.account}
      </button>
      <button type="button" className="lm-btn lm-btn-outline !h-32 !px-12" onClick={() => setConfirm(true)}>
        <LogOut className="w-14 h-14" aria-hidden /> Sign out
      </button>
    </div>
  );
}
