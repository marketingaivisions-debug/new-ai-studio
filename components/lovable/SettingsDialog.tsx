'use client';

import { brand } from '@/config/brand';
import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import ApiKeySettings from './ApiKeySettings';
import SubscriptionSettings from './SubscriptionSettings';
import WorkspaceAiCard from './WorkspaceAiCard';
import {
  claudeCodeOnly,
  fitModelToAccess,
  rememberModel,
  rememberedModel,
  toClaudeCodeModel,
  useAiAccess,
  workspaceAiReady,
  workspaceUsageText,
} from './useAiConfig';
import { useDialogFocus } from '@/lib/a11y/useDialogFocus';

export default function SettingsDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { access, reload } = useAiAccess();
  const [model, setModel] = useState(() => toClaudeCodeModel(''));

  const ref = useDialogFocus(open, onClose);
  useEffect(() => {
    if (open) setModel(fitModelToAccess(access, toClaudeCodeModel(rememberedModel() || '')));
  }, [open, access]);
  // Each time it opens: the latest rules and builds left this month
  useEffect(() => {
    if (open) reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  if (!open) return null;
  const ownClaudeOnly = claudeCodeOnly(access);
  const workspace = workspaceAiReady(access);

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center p-16">
      <div className="absolute inset-0 bg-[var(--lm-scrim)] backdrop-blur-[2px]" onClick={onClose} aria-hidden />
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-labelledby="lm-settings-title"
        className="relative w-full max-w-[560px] max-h-[calc(100vh-32px)] overflow-y-auto lm-scroll lm-card !rounded-20 p-24"
      >
        <div className="flex items-center justify-between mb-16">
          <h2 id="lm-settings-title" className="text-[18px] font-semibold">Settings</h2>
          <button className="lm-btn lm-btn-ghost lm-icon-btn" onClick={onClose} aria-label="Close settings">
            <X className="w-16 h-16" />
          </button>
        </div>
        {ownClaudeOnly ? (
          <>
            {workspace && (
              <div className="mb-16">
                <WorkspaceAiCard access={access} />
              </div>
            )}
            <SubscriptionSettings
              model={model}
              onModelChange={(m) => {
                setModel(m);
                rememberModel(m);
              }}
              onlyClaude
            />
          </>
        ) : (
          <>
            <ApiKeySettings compact />
            <p className="mt-20 pt-16 border-t border-[var(--lm-line)] text-[12px] text-[var(--lm-ink-3)]">
              {workspace
                ? `No key of your own? ${brand.shortName} uses the workspace AI key your admin connected. ${workspaceUsageText(access)}`
                : "No key? That is fine. The app then uses the AI your team set up, if there is one."}
            </p>
          </>
        )}
      </div>
    </div>
  );
}
