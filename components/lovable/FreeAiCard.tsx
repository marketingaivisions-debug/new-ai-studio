'use client';

import { Gift } from 'lucide-react';
import { FREE_MODEL_ID } from '@/lib/ai/free-ai';
import { freeUsageText, useFreeAi } from './useAiConfig';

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
