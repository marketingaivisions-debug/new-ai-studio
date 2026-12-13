'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Check, ChevronDown, Sparkles } from 'lucide-react';
import { appConfig, DEFAULT_STUDIO_MODEL, OTHER_MODELS, STUDIO_MODELS, studioModel } from '@/config/app.config';
import { useStoredAnthropicKey } from './ApiKeySettings';
import { buildsWithWorkspaceKey, claudeCodeOnly, modelAllowed, useAiAccess, workspaceAiReady, workspaceBuildsLeft, workspaceUsageText } from './useAiConfig';

/** How the model is paid for: the person's own plan, an API key, or another provider */
type Tab = 'claude-code' | 'anthropic' | 'other';

const TABS: { key: Tab; label: string; note: string }[] = [
  { key: 'claude-code', label: 'Your plan', note: 'Uses your own AI plan, signed in on this computer.' },
  { key: 'anthropic', label: 'API key', note: 'Billed to the API key in Settings.' },
  { key: 'other', label: 'Other', note: 'Other providers, billed to their own key or plan.' },
];

const tabOf = (id: string): Tab => (id.startsWith('claude-code/') ? 'claude-code' : id.startsWith('anthropic/') ? 'anthropic' : 'other');

export default function ModelPicker({
  value,
  onChange,
  align = 'left',
  direction = 'up',
}: {
  value: string;
  onChange: (model: string) => void;
  align?: 'left' | 'right';
  direction?: 'up' | 'down';
}) {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<Tab>(tabOf(value));
  const [showEarlier, setShowEarlier] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const { access, reload } = useAiAccess();
  useStoredAnthropicKey(); // re-render when this browser's own key is saved or removed
  // Customers who must build with their own plan only see those models, and the workspace AI key's
  // models when an admin lets them use it
  const ownPlanOnly = claudeCodeOnly(access);
  const workspace = buildsWithWorkspaceKey(access);
  const tabs = TABS.filter((t) => !ownPlanOnly || t.key === 'claude-code' || (t.key === 'anthropic' && workspaceAiReady(access))).map((t) =>
    t.key === 'anthropic' && workspace
      ? {
          ...t,
          label: 'Workspace key',
          note:
            workspaceBuildsLeft(access) === 0
              ? "Uses the AI key your admin connected. You've used all your builds with it this month."
              : `Uses the AI key your admin connected. ${workspaceUsageText(access)}`,
        }
      : t
  );
  const showTabs = tabs.length > 1;
  const activeTab: Tab = tabs.some((t) => t.key === tab) ? tab : 'claude-code';
  const activeInfo = tabs.find((t) => t.key === activeTab);
  // Where the menu opens, how tall its list may be, and how far it slides sideways, so it always fits on screen
  const [place, setPlace] = useState<{ dir: 'up' | 'down'; listMax: number; shift: number }>({ dir: direction, listMax: 400, shift: 0 });

  useLayoutEffect(() => {
    if (!open) return;
    const measure = () => {
      const r = triggerRef.current?.getBoundingClientRect();
      if (!r) return;
      const above = r.top - 12;
      const below = window.innerHeight - r.bottom - 12;
      const preferred = direction === 'up' ? above : below;
      const other = direction === 'up' ? below : above;
      const dir = preferred >= 360 || preferred >= other ? direction : direction === 'up' ? 'down' : 'up';
      const space = dir === 'up' ? above : below;
      // Room left for the list after the tabs, the note and the padding
      const chrome = showTabs ? 96 : 56;
      // On a phone the menu (300px, or the screen minus a margin) can be wider than the room beside
      // its button: slide it back by however much would run past the edge
      const screen = document.documentElement.clientWidth;
      const width = Math.min(300, screen - 24);
      const past = align === 'right' ? 12 - (r.right - width) : r.left + width - (screen - 12);
      setPlace({ dir, listMax: Math.max(140, Math.min(400, space - chrome)), shift: Math.max(0, Math.round(past)) });
    };
    measure();
    window.addEventListener('resize', measure);
    window.addEventListener('scroll', measure, true);
    return () => {
      window.removeEventListener('resize', measure);
      window.removeEventListener('scroll', measure, true);
    };
  }, [open, direction, showTabs, align]);

  // Each time it opens: start on the current model's tab, with its version in view
  useEffect(() => {
    if (!open) return;
    const t = tabOf(value);
    const m = studioModel(value);
    setTab(t);
    setShowEarlier(t !== 'other' && !!m && !m.latest);
  }, [open, value]);

  // Each time it opens: the latest rules and builds left this month
  useEffect(() => {
    if (open) reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const fullName = appConfig.ai.modelDisplayNames[value] || value;
  const label = studioModel(value)?.name || fullName;

  // Only the models this person's role may use (admins turn models off per role)
  const others = OTHER_MODELS.filter((m) => modelAllowed(access, m.id));
  const studio = activeTab === 'other' ? [] : STUDIO_MODELS.filter((m) => modelAllowed(access, `${activeTab}/${m.id}`));
  const hasLatest = studio.some((m) => m.latest);
  const earlierCount = studio.filter((m) => !m.latest).length;
  // With every latest model turned off, the earlier versions are all there is: show them
  const showAll = showEarlier || !hasLatest;
  const someTurnedOff = activeTab === 'other' ? others.length < OTHER_MODELS.length : studio.length < STUDIO_MODELS.length;
  const noneHere = activeTab === 'other' ? others.length === 0 : studio.length === 0;

  const pick = (id: string) => {
    onChange(id);
    setOpen(false);
  };

  const row = (id: string, name: string, note: string, recommended = false) => {
    const active = id === value;
    return (
      <button
        key={id}
        type="button"
        onClick={() => pick(id)}
        aria-pressed={active}
        className={`w-full flex items-center justify-between gap-8 px-10 py-7 rounded-10 text-left text-[13px] hover:bg-[var(--lm-chip)] ${
          active ? 'bg-[var(--lm-chip)]' : ''
        }`}
      >
        <span className="flex flex-col min-w-0">
          <span className="font-medium text-[var(--lm-ink)] flex items-center gap-6">
            {name}
            {recommended && <span className="text-[11px] font-medium text-[var(--lm-brand)]">Recommended</span>}
          </span>
          <span className="text-[12px] text-[var(--lm-ink-3)] truncate">{note}</span>
        </span>
        {active && <Check className="w-14 h-14 shrink-0" aria-hidden />}
      </button>
    );
  };

  return (
    <div ref={ref} className="relative">
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="lm-btn lm-btn-ghost !h-30 !px-10 !text-[13px]"
        title={`AI model: ${fullName}`}
        aria-haspopup="dialog"
        aria-expanded={open}
      >
        <Sparkles className="w-14 h-14" />
        <span className="max-w-[140px] truncate">{label}</span>
        <ChevronDown className="w-14 h-14 opacity-60" />
      </button>
      {open && (
        <div
          role="dialog"
          aria-label="Choose AI model"
          className={`absolute z-50 w-[300px] max-w-[calc(100vw-24px)] lm-card !rounded-14 p-6 ${align === 'right' ? 'right-0' : 'left-0'} ${
            place.dir === 'up' ? 'bottom-[calc(100%+6px)]' : 'top-[calc(100%+6px)]'
          }`}
          style={place.shift ? (align === 'right' ? { right: -place.shift } : { left: -place.shift }) : undefined}
        >
          {showTabs && (
            <div className="lm-seg w-full mb-6" role="tablist" aria-label="How the model is paid for">
              {tabs.map((t) => (
                <button
                  key={t.key}
                  type="button"
                  role="tab"
                  aria-selected={activeTab === t.key}
                  data-active={activeTab === t.key}
                  onClick={() => setTab(t.key)}
                  className="flex-1"
                >
                  {t.label}
                </button>
              ))}
            </div>
          )}

          <div
            className="overflow-y-auto lm-scroll"
            style={{ maxHeight: place.listMax }}
            role="group"
            aria-label={activeInfo?.label}
          >
            {noneHere ? (
              <p className="px-10 py-12 text-[13px] text-[var(--lm-ink-2)]">Your admin has turned off every model here for your account.</p>
            ) : activeTab === 'other' ? (
              others.map((m) => row(m.id, appConfig.ai.modelDisplayNames[m.id] || m.id, m.note))
            ) : (
              <>
                {studio
                  .filter((m) => m.latest || showAll)
                  .map((m) => row(`${activeTab}/${m.id}`, m.name, m.blurb, m.id === DEFAULT_STUDIO_MODEL))}
                {hasLatest && earlierCount > 0 && (
                  <button
                    type="button"
                    onClick={() => setShowEarlier((s) => !s)}
                    aria-expanded={showEarlier}
                    className="w-full flex items-center gap-6 px-10 py-7 rounded-10 text-[12px] font-medium text-[var(--lm-ink-2)] hover:bg-[var(--lm-chip)]"
                  >
                    <ChevronDown className={`w-14 h-14 transition-transform ${showEarlier ? 'rotate-180' : ''}`} aria-hidden />
                    {showEarlier ? 'Hide earlier versions' : `Earlier versions (${earlierCount})`}
                  </button>
                )}
              </>
            )}
          </div>

          <div className="mt-4 px-10 pt-6 pb-2 border-t border-[var(--lm-line)] text-[11px] leading-[16px] text-[var(--lm-ink-3)]">
            {activeInfo?.note}
            {someTurnedOff && !noneHere && ' Some models are turned off by your admin.'}
          </div>
        </div>
      )}
    </div>
  );
}
