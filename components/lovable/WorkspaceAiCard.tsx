'use client';

import type { ReactNode } from 'react';
import { KeyRound } from 'lucide-react';
import { type AiAccessInfo, workspaceBuildsLeft, workspaceLimitMessage, workspaceUsageText } from './useAiConfig';

/**
 * Tells someone an admin lets them build with the workspace AI key, and how many builds they have left
 * this month. `ownKeyFirst`: their own API key is saved in this browser, so builds use that key instead.
 */
export default function WorkspaceAiCard({
  access,
  ownKeyFirst = false,
  children,
}: {
  access: AiAccessInfo | null;
  ownKeyFirst?: boolean;
  children?: ReactNode;
}) {
  const usedUp = workspaceBuildsLeft(access) === 0;
  return (
    <div className={`lm-card p-20 ${usedUp ? '!border-[var(--lm-warn-line)] !bg-[var(--lm-warn-bg)]' : ''}`}>
      <div className="flex items-start gap-12">
        <div className="w-36 h-36 rounded-10 bg-[var(--lm-chip)] flex items-center justify-center shrink-0">
          <KeyRound className="w-18 h-18" aria-hidden />
        </div>
        <div className="min-w-0">
          <div className="text-[15px] font-semibold">Workspace AI key</div>
          <p className="text-[13px] text-[var(--lm-ink-2)] mt-2">
            Your admin lets you build with the AI key they connected for this workspace. You don&apos;t need a key of your own.
            {ownKeyFirst && ' While your own API key is saved in this browser, builds use your key instead.'}
          </p>
          <p className="text-[13px] font-medium text-[var(--lm-ink)] mt-6">
            {usedUp ? workspaceLimitMessage(access) : workspaceUsageText(access)}
          </p>
        </div>
      </div>
      {children && <div className="mt-12">{children}</div>}
    </div>
  );
}
