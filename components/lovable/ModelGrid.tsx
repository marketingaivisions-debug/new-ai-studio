'use client';

import { useState } from 'react';
import { Check, ChevronDown } from 'lucide-react';
import { DEFAULT_STUDIO_MODEL, STUDIO_MODELS, studioModel } from '@/config/app.config';
import { brandedStudioName } from '@/lib/ai/brand';
import { modelAllowed, useAiAccess } from './useAiConfig';

/** "anthropic" = billed to an API key, "claude-code" = the person's own AI plan on this computer */
export type ModelSource = 'anthropic' | 'claude-code';

/**
 * Cards for every model on one source that this person's role may use: the latest first, earlier
 * versions folded away. Models an admin turned off for the role are left out.
 */
export default function ModelGrid({
  source,
  value,
  onChange,
  disabled = false,
}: {
  source: ModelSource;
  value: string;
  onChange: (id: string) => void;
  disabled?: boolean;
}) {
  const { access } = useAiAccess();
  // Admins and the owner see the real model under AI Studio's own name
  const team = !access || access.role !== 'customer';
  const current = value.startsWith(`${source}/`) ? studioModel(value) : undefined;
  const [showEarlier, setShowEarlier] = useState(!!current && !current.latest);
  const allowed = STUDIO_MODELS.filter((m) => modelAllowed(access, `${source}/${m.id}`));
  const hasLatest = allowed.some((m) => m.latest);
  const earlierCount = allowed.filter((m) => !m.latest).length;
  // With every latest model turned off, the earlier versions are all there is: show them
  const models = allowed.filter((m) => m.latest || showEarlier || !hasLatest);

  if (allowed.length === 0) {
    return <p className="text-[13px] text-[var(--lm-ink-2)]">Your admin has turned off every model here for your account.</p>;
  }

  return (
    <div>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-8">
        {models.map((m) => {
          const id = `${source}/${m.id}`;
          const active = id === value;
          return (
            <button
              key={id}
              type="button"
              disabled={disabled}
              aria-pressed={active}
              onClick={() => onChange(id)}
              className={`text-left rounded-12 border px-12 py-10 transition-colors disabled:opacity-40 disabled:cursor-not-allowed ${
                active ? 'border-[var(--lm-ink)] bg-[var(--lm-tab-on)]' : 'border-[var(--lm-line)] hover:border-[var(--lm-line-2)] bg-[var(--lm-bg)]'
              }`}
            >
              <span className="flex items-center justify-between gap-6">
                <span className="text-[13px] font-semibold">{source === 'anthropic' ? brandedStudioName(m.id, !!m.latest) : m.name}</span>
                {active ? (
                  <Check className="w-14 h-14 shrink-0" aria-hidden />
                ) : m.id === DEFAULT_STUDIO_MODEL ? (
                  <span className="text-[11px] font-medium text-[var(--lm-brand)]">Recommended</span>
                ) : null}
              </span>
              <span className="block text-[12px] text-[var(--lm-ink-3)] mt-2">{source === 'anthropic' && team ? `${m.name} · ${m.blurb}` : m.blurb}</span>
            </button>
          );
        })}
      </div>
      <div className="mt-10 flex flex-wrap items-center gap-x-12 gap-y-4">
        {hasLatest && earlierCount > 0 && (
          <button
            type="button"
            onClick={() => setShowEarlier((s) => !s)}
            aria-expanded={showEarlier}
            className="inline-flex items-center gap-4 text-[12px] font-medium text-[var(--lm-ink-2)] hover:text-[var(--lm-ink)]"
          >
            <ChevronDown className={`w-14 h-14 transition-transform ${showEarlier ? 'rotate-180' : ''}`} aria-hidden />
            {showEarlier ? 'Hide earlier versions' : `Show earlier versions (${earlierCount})`}
          </button>
        )}
        {allowed.length < STUDIO_MODELS.length && (
          <span className="text-[12px] text-[var(--lm-ink-3)]">Some models are turned off for your account by your admin.</span>
        )}
      </div>
    </div>
  );
}
