'use client';

import LearnButton from '@/components/lovable/guide/LearnButton';
import { brand } from '@/config/brand';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Check, ChevronDown, Sparkles } from 'lucide-react';
import { appConfig, DEFAULT_STUDIO_MODEL, modelDisplayName, OTHER_MODELS, STUDIO_MODELS, studioModel } from '@/config/app.config';
import { OTHER_PROVIDERS_ON } from '@/lib/ai/provider-policy';
import { apiModelShortName, parseApiModelId } from '@/lib/ai/api-providers';
import { useStoredAnthropicKey, useStoredProviderKeys } from './ApiKeySettings';
import { isFreeModel, FREE_MODEL_ID, FREE_MODEL_NAME } from '@/lib/ai/free-ai';
import { isCompanyModel, COMPANY_AI_BY, COMPANY_AI_NAME, COMPANY_AI_PRO_NAME, COMPANY_MODEL_ID, COMPANY_PRO_MODEL_ID } from '@/lib/ai/company-ai';
import { CompanyLimits } from './UsageLimits';
import { openPlanPopup } from '@/lib/billing-client';
import { brandedStudioName } from '@/lib/ai/brand';
import { buildsWithWorkspaceKey, claudeCodeOnly, freeUsageText, ownAiOff, planAiOnly, planAllows, useCompanyAi, useFreeAi, modelAllowed, useAiAccess, useApiModels, workspaceAiReady, workspaceBuildsLeft, workspaceUsageText, type ApiModelGroup } from './useAiConfig';

/** How the model is paid for: the person's own plan, an API key, or another provider */
type Tab = 'claude-code' | 'free' | 'anthropic' | 'other';

const TABS: { key: Tab; label: string; note: string }[] = [
  { key: 'free', label: 'Free AI', note: '' },
  { key: 'claude-code', label: 'My plan', note: 'Uses your own AI plan. Connect it under More, then AI.' },
  { key: 'anthropic', label: 'My key', note: 'Uses your own API key. Add it under More, then AI.' },
  { key: 'other', label: 'Other', note: 'Other providers, billed to their own key or plan.' },
];

const tabOf = (id: string): Tab =>
  id.startsWith('claude-code/') || id.startsWith('antigravity/') || (id.startsWith('codex/') && !OTHER_PROVIDERS_ON) ? 'claude-code' : isFreeModel(id) || isCompanyModel(id) ? 'free' : id.startsWith('anthropic/') ? 'anthropic' : 'other';

/** The most models one provider shows at once; searching finds the rest */
const MAX_SHOWN = 100;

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
  const { free, reload: reloadFree } = useFreeAi();
  const { company, reload: reloadCompany } = useCompanyAi();
  // Codex on this person's own ChatGPT account, when they connected it under More, in AI (AI plans on the server)
  const [codexReady, setCodexReady] = useState(false);
  const [agyReady, setAgyReady] = useState(false);
  useEffect(() => {
    if (!open || OTHER_PROVIDERS_ON) return;
    let alive = true;
    fetch('/api/codex-plan', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => alive && setCodexReady(!!d?.connected), () => {});
    fetch('/api/antigravity-plan', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => alive && setAgyReady(!!d?.connected), () => {});
    return () => {
      alive = false;
    };
  }, [open]);
  const codexRow = codexReady && modelAllowed(access, 'codex/default');
  const agyRow = agyReady && modelAllowed(access, 'antigravity/default');
  // Free AI: when an admin turned it on and this person's role may use it
  const freeOnly = !!free?.available && modelAllowed(access, FREE_MODEL_ID);
  // Company AI: the company's own key, when an admin turned it on (it shares the tab with Free AI)
  const companyOpen = !!company?.available && modelAllowed(access, COMPANY_MODEL_ID) && planAllows(access, COMPANY_MODEL_ID);
  // On a plan, AI STUDIO CORE is part of what they pay for; otherwise it's simply free to them
  const planName = access?.role === 'customer' ? access.plan?.name : null;
  // A plan without their own AI: only what is included, and a way to upgrade
  const includedOnly = planAiOnly(access);
  const freeOpen = freeOnly || companyOpen;
  const ownAnthropicKey = useStoredAnthropicKey(); // re-render when this browser's own key is saved or removed
  // Providers this person added their own key for (More, AI): theirs to use even when the server offers Claude only
  const ownProviderKeys = Object.keys(useStoredProviderKeys()).length > 0;
  // Customers who must build with their own plan only see those models, and the workspace AI key's
  // models when an admin lets them use it
  const ownPlanOnly = claudeCodeOnly(access);
  const workspace = buildsWithWorkspaceKey(access);
  // The Other tab only when the server offers other providers (Claude only is the default), or this person
  // added their own key for one
  // Admins and the owner see the real model under AI Studio's own name; customers see only AI Studio's names
  const team = !access || access.role !== 'customer';
  const tabs = TABS.filter((t) => !includedOnly || t.key === 'free' || (t.key === 'anthropic' && workspaceAiReady(access))).filter((t) => (t.key !== 'other' || OTHER_PROVIDERS_ON || ownProviderKeys) && (t.key !== 'free' || freeOpen))
    .filter(
      (t) =>
        !ownPlanOnly ||
        t.key === 'claude-code' ||
        t.key === 'free' ||
        (t.key === 'anthropic' && (workspaceAiReady(access) || !!ownAnthropicKey)) ||
        (t.key === 'other' && ownProviderKeys)
    )
    .map((t) =>
    t.key === 'free'
      ? companyOpen
        ? {
            ...t,
            label: planName ? brand.shortName : t.label,
            note: '',
          }
        : { ...t, note: freeUsageText(free) }
      : t.key === 'anthropic' && workspace
      ? {
          ...t,
          label: team ? 'Workspace key' : brand.shortName,
          note:
            workspaceBuildsLeft(access) === 0
              ? team
                ? "Uses the AI key your admin connected. You've used all your builds with it this month."
                : "Included with your workspace. You've used all your builds this month."
              : `${team ? 'Uses the AI key your admin connected.' : 'Included with your workspace.'} ${workspaceUsageText(access)}`,
        }
      : t
  );
  const showTabs = tabs.length > 1;
  const activeTab: Tab = tabs.some((t) => t.key === tab) ? tab : (tabs[0]?.key ?? 'claude-code');
  const activeInfo = tabs.find((t) => t.key === activeTab);
  const limitsShown = activeTab === 'free' && companyOpen;
  // More providers' models (set up on the server), loaded when the menu opens for someone who may use them
  const api = useApiModels(open && tabs.some((t) => t.key === 'other'));
  const [openGroup, setOpenGroup] = useState<string | null>(null);
  const [searches, setSearches] = useState<Record<string, string>>({});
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
      const chrome = (showTabs ? 96 : 56) + (limitsShown ? 120 : 0);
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
  }, [open, direction, showTabs, align, limitsShown]);

  // Each time it opens: start on the current model's tab, with its version in view
  useEffect(() => {
    if (!open) return;
    const t = tabOf(value);
    const m = studioModel(value);
    setTab(t);
    setShowEarlier(t !== 'other' && !!m && !m.latest);
    setOpenGroup(parseApiModelId(value)?.provider.id ?? null);
  }, [open, value]);

  // Each time it opens: the latest rules and builds left this month
  useEffect(() => {
    if (open) {
      reload();
      reloadFree();
      reloadCompany();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      // A press in the guide opened from this menu is not a press outside it
      if (ref.current && !ref.current.contains(e.target as Node) && !(e.target as Element).closest?.('[aria-modal="true"]')) setOpen(false);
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

  const fullName = modelDisplayName(value);
  const branded = value.startsWith('anthropic/');
  const label = (branded ? null : studioModel(value)?.name) || apiModelShortName(value) || fullName;

  // Only the models this person's role may use (admins turn models off per role)
  // The server's own other models only when the server offers other providers; own keys only open their own provider
  const others = OTHER_PROVIDERS_ON ? OTHER_MODELS.filter((m) => modelAllowed(access, m.id)) : [];
  const apiGroups: ApiModelGroup[] = (api.groups ?? []).map((g) => ({ ...g, models: g.models.filter((m) => modelAllowed(access, m.id)) }));
  const apiHere = apiGroups.length > 0 || api.loading || api.failed;
  // On the workspace's key, customers get the latest of each kind only, under AI Studio's names
  const studio =
    activeTab === 'other' || activeTab === 'free'
      ? []
      : STUDIO_MODELS.filter((m) => modelAllowed(access, `${activeTab}/${m.id}`) && (activeTab !== 'anthropic' || team || m.latest));
  const hasLatest = studio.some((m) => m.latest);
  const earlierCount = studio.filter((m) => !m.latest).length;
  // With every latest model turned off, the earlier versions are all there is: show them
  const showAll = showEarlier || !hasLatest;
  const someTurnedOff = activeTab === 'free' ? false : activeTab === 'other' ? OTHER_PROVIDERS_ON && others.length < OTHER_MODELS.length : STUDIO_MODELS.some((m) => !modelAllowed(access, `${activeTab}/${m.id}`));
  const noneHere = !tabs.length || (includedOnly && !freeOpen && activeTab === 'free') ? true : activeTab === 'free' ? false : activeTab === 'other' ? others.length === 0 && !apiHere : studio.length === 0;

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
          <span className="font-medium text-[var(--lm-ink)] flex items-center gap-6 [overflow-wrap:anywhere]">
            {name}
            {recommended && <span className="text-[11px] font-medium text-[var(--lm-brand)]">Recommended</span>}
          </span>
          {note && <span className="text-[12px] text-[var(--lm-ink-3)] truncate">{note}</span>}
        </span>
        {active && <Check className="w-14 h-14 shrink-0" aria-hidden />}
      </button>
    );
  };

  // One provider set up on the server: opens to a search box and its models
  const apiGroup = (g: ApiModelGroup) => {
    const expanded = openGroup === g.id;
    const search = searches[g.id] ?? '';
    const words = search.toLowerCase().split(/\s+/).filter(Boolean);
    const matches = words.length ? g.models.filter((m) => words.every((w) => `${m.label} ${m.id}`.toLowerCase().includes(w))) : g.models;
    const shown = matches.slice(0, MAX_SHOWN);
    // Keep the current model in view even when it's further down the list
    const current = matches.find((m) => m.id === value);
    if (current && !shown.includes(current)) shown.unshift(current);
    const count = g.models.length === 1 ? '1 model' : `${g.models.length} models`;
    return (
      <div key={g.id}>
        <button
          type="button"
          onClick={() => setOpenGroup(expanded ? null : g.id)}
          aria-expanded={expanded}
          title={g.error}
          className="w-full flex items-center justify-between gap-8 px-10 py-7 rounded-10 text-left text-[13px] hover:bg-[var(--lm-chip)]"
        >
          <span className="flex flex-col min-w-0">
            <span className="font-medium text-[var(--lm-ink)] truncate">{g.label}</span>
            <span className="text-[12px] text-[var(--lm-ink-3)] truncate">{g.error || (g.models.length ? count : 'No models available')}</span>
          </span>
          <ChevronDown className={`w-14 h-14 shrink-0 opacity-60 transition-transform ${expanded ? 'rotate-180' : ''}`} aria-hidden />
        </button>
        {expanded &&
          (g.error ? (
            <p className="px-10 pb-7 text-[12px] text-[var(--lm-ink-2)]">{g.error}</p>
          ) : g.models.length > 0 ? (
            <div className="pb-4">
              <div className="px-6 py-4">
                <input
                  type="search"
                  value={search}
                  onChange={(e) => setSearches((s) => ({ ...s, [g.id]: e.target.value }))}
                  placeholder={`Search ${count}`}
                  aria-label={`Search ${g.label} models`}
                  className="lm-input !h-32 !text-[13px]"
                />
              </div>
              {shown.map((m) => {
                // Under a friendly name, the provider's own id
                const own = parseApiModelId(m.id)?.model ?? '';
                return row(m.id, m.label, m.label === own ? '' : own);
              })}
              {matches.length === 0 && <p className="px-10 py-7 text-[12px] text-[var(--lm-ink-3)]">No models match.</p>}
              {matches.length > MAX_SHOWN && (
                <p className="px-10 py-7 text-[12px] text-[var(--lm-ink-3)]">
                  Showing {MAX_SHOWN} of {matches.length}. Search to find the others.
                </p>
              )}
            </div>
          ) : null)}
      </div>
    );
  };

  return (
    <div ref={ref} className="relative min-w-0">
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="lm-btn lm-btn-ghost !h-30 !px-10 !text-[13px] max-w-full"
        title={`AI model: ${fullName}`}
        aria-haspopup="dialog"
        aria-expanded={open}
      >
        <Sparkles className="w-14 h-14" />
        <span className="min-w-0 max-w-[140px] truncate">{label}</span>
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
              <p className="px-10 py-12 text-[13px] text-[var(--lm-ink-2)]">{includedOnly ? 'The AI in your plan is not available right now. Contact our team.' : 'Your admin has turned off every model here for your account.'}</p>
            ) : activeTab === 'free' ? (
              <>
                {companyOpen && row(COMPANY_MODEL_ID, COMPANY_AI_NAME, `${planName ? 'In your plan' : 'Free'}, ${COMPANY_AI_BY}`, true)}
                {companyOpen && access?.pro && row(COMPANY_PRO_MODEL_ID, COMPANY_AI_PRO_NAME, 'Your Pro plan, same AI as CORE')}
                {freeOnly && row(FREE_MODEL_ID, FREE_MODEL_NAME, 'A few free builds every day')}
              </>
            ) : activeTab === 'other' ? (
              <>
                {others.map((m) => row(m.id, appConfig.ai.modelDisplayNames[m.id] || m.id, m.note))}
                {apiHere && (
                  <div className={others.length ? 'mt-4 pt-4 border-t border-[var(--lm-line)]' : ''}>
                    <p className="px-10 pt-4 pb-2 text-[11px] font-medium uppercase tracking-wide text-[var(--lm-ink-3)]">More providers</p>
                    {api.loading && <p className="px-10 py-7 text-[12px] text-[var(--lm-ink-3)]">Loading models...</p>}
                    {api.failed && (
                      <p className="px-10 py-7 text-[12px] text-[var(--lm-ink-2)]">
                        Couldn&apos;t load more models.{' '}
                        <button type="button" onClick={api.retry} className="font-medium text-[var(--lm-ink)] underline">
                          Try again
                        </button>
                      </p>
                    )}
                    {apiGroups.map(apiGroup)}
                  </div>
                )}
              </>
            ) : (
              <>
                {studio
                  .filter((m) => m.latest || showAll)
                  .map((m) =>
                    activeTab === 'anthropic'
                      ? row(`${activeTab}/${m.id}`, brandedStudioName(m.id, !!m.latest), team ? `${m.name} · ${m.blurb}` : m.blurb, m.id === DEFAULT_STUDIO_MODEL)
                      : row(`${activeTab}/${m.id}`, m.name, m.blurb, m.id === DEFAULT_STUDIO_MODEL)
                  )}
                {activeTab === 'claude-code' && codexRow && row('codex/default', 'Codex', 'Your own ChatGPT plan')}
                {activeTab === 'claude-code' && agyRow && row('antigravity/default', 'Antigravity', 'Your own Google account')}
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
            {limitsShown && company ? <div className="py-4"><CompanyLimits company={company} /></div> : activeInfo?.note}
            {includedOnly && !ownAiOff(access) && (
              <button type="button" className="block mt-2 mb-2 font-medium text-[var(--lm-ink)] underline underline-offset-2" onClick={() => (setOpen(false), openPlanPopup('upgrade'))}>
                Upgrade to Pro to use your own AI
              </button>
            )}
            {someTurnedOff && !includedOnly && !noneHere && ' Some models are turned off by your admin.'}
            <LearnButton guide="model" className="flex mt-6 mb-4" />
          </div>
        </div>
      )}
    </div>
  );
}
