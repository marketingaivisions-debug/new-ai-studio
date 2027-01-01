'use client';

import { Check, Gift } from 'lucide-react';
import { FREE_MODEL_ID } from '@/lib/ai/free-ai';
import { COMPANY_AI_BY, COMPANY_AI_CAN, COMPANY_MODEL_ID, COMPANY_PRO_MODEL_ID, companyModelName, isCompanyModel } from '@/lib/ai/company-ai';
import { CompanyLimits } from './UsageLimits';
import { freeUsageText, modelAllowed, useCompanyAi, useFreeAi, type AiAccessInfo } from './useAiConfig';

/**
 * Free AI on the AI page: free builds every day with free models on the company's OpenRouter key, when an
 * admin turned it on (Admin → AI setup). Shows nothing otherwise.
 */
export default function FreeAiCard({ model, onModelChange }: { model: string; onModelChange: (m: string) => void }) {
  const { free } = useFreeAi(true);
  if (!free?.available) return null;
  const chosen = model === FREE_MODEL_ID;
  const left = free.limit === null ? null : Math.max(0, free.limit - free.used);
  return (
    <div className="lm-card p-20">
      <div className="flex items-start justify-between gap-12">
        <div className="flex items-start gap-12 min-w-0">
          <div className="w-36 h-36 rounded-10 bg-[var(--lm-chip)] flex items-center justify-center shrink-0">
            <Gift className="w-18 h-18" aria-hidden />
          </div>
          <div className="min-w-0">
            <div className="text-[15px] font-semibold">AI Studio Free</div>
            <div className="text-[13px] text-[var(--lm-ink-2)] mt-2">
              Build for free with free AI models, picked and rotated automatically. No key or plan needed.
            </div>
            <div className="text-[13px] text-[var(--lm-ink-3)] mt-6">{freeUsageText(free)}</div>
          </div>
        </div>
        <button
          type="button"
          onClick={() => onModelChange(FREE_MODEL_ID)}
          disabled={chosen || left === 0}
          className={`lm-btn ${chosen ? 'lm-btn-ghost' : 'lm-btn-primary'} !h-30 !px-12 !text-[13px] shrink-0`}
        >
          {chosen ? 'In use' : 'Use AI Studio Free'}
        </button>
      </div>
      <p className="mt-12 text-[12px] leading-[18px] text-[var(--lm-ink-3)]">
        Free models are slower and less capable than paid ones. For better results, connect your own AI plan or add your own key below.
      </p>
    </div>
  );
}

/** AI STUDIO CORE on the AI page: AI Studio's own AI, which needs no setup. Shows nothing while it's off for this person. */
export function CoreAiCard({ access, model, onModelChange }: { access: AiAccessInfo | null; model: string; onModelChange: (m: string) => void }) {
  const { company } = useCompanyAi(true);
  if (!company?.available || !modelAllowed(access, COMPANY_MODEL_ID)) return null;
  const chosen = isCompanyModel(model);
  const planName = access?.role === 'customer' ? access.plan?.name : null;
  return (
    <div className="lm-card p-20 flex items-start justify-between gap-12">
      <div className="flex items-start gap-12 min-w-0">
        <div className="w-36 h-36 rounded-10 bg-[var(--lm-chip)] flex items-center justify-center shrink-0">
          <Gift className="w-18 h-18" aria-hidden />
        </div>
        <div className="min-w-0">
          <div className="text-[15px] font-semibold">{companyModelName(access?.pro && model === COMPANY_PRO_MODEL_ID ? model : COMPANY_MODEL_ID)}</div>
          <div className="text-[13px] text-[var(--lm-ink-3)] mt-2">{COMPANY_AI_BY}</div>
          <ul className="mt-8 mb-8 flex flex-col gap-4 text-[13px] leading-[19px]">
            {COMPANY_AI_CAN.map((x) => (
              <li key={x} className="flex items-start gap-8">
                <Check className="w-14 h-14 mt-2 shrink-0 text-[var(--lm-brand)]" aria-hidden /> {x}
              </li>
            ))}
          </ul>
          <div className="text-[13px] text-[var(--lm-ink-2)]">{planName ? `Included in your ${planName} plan.` : 'Free to use.'} No account or key needed.</div>
          <div className="mt-14 max-w-[360px]">
            <CompanyLimits company={company} />
          </div>
        </div>
      </div>
      <button type="button" onClick={() => onModelChange(COMPANY_MODEL_ID)} disabled={chosen} className={`lm-btn ${chosen ? 'lm-btn-ghost' : 'lm-btn-dark'} !h-30 !px-12 !text-[13px] shrink-0`}>
        {chosen ? 'In use' : planName ? 'Use this' : 'Use free AI'}
      </button>
    </div>
  );
}
