'use client';

import InfoTip from '@/components/lovable/guide/InfoTip';
import LearnButton from '@/components/lovable/guide/LearnButton';
import { brand } from '@/config/brand';
import { Bot, Cpu, PauseCircle, Sparkles } from 'lucide-react';
import { modelDisplayName } from '@/config/app.config';
import { parseApiModelId } from '@/lib/ai/api-providers';
import ApiKeySettings, { useStoredAnthropicKey, useStoredProviderKeys } from './ApiKeySettings';
import CodexCard from './CodexCard';
import AntigravityCard from './AntigravityCard';
import FreeAiCard, { CoreAiCard } from './FreeAiCard';
import { FREE_MODEL_ID } from '@/lib/ai/free-ai';
import { isCompanyModel } from '@/lib/ai/company-ai';
import ModelGrid from './ModelGrid';
import ProviderKeys from './ProviderKeys';
import SubscriptionSettings from './SubscriptionSettings';
import WorkspaceAiCard from './WorkspaceAiCard';
import PlanAccountActions, { planKindOf } from './PlanAccountActions';
import { openPlanPopup } from '@/lib/billing-client';
import { CompanyLimits } from './UsageLimits';
import { claudeCodeOnly, ownAiOff, pausedMessage, planAiOnly, useCompanyAi, useAiAccess, useAiConfig, workspaceAiReady, workspaceBuildsLeft } from './useAiConfig';

const PROVIDERS: { key: 'anthropic' | 'aiGateway' | 'openai' | 'google' | 'groq' | 'morph'; label: string; env: string }[] = [
  { key: 'anthropic', label: 'Anthropic', env: 'ANTHROPIC_API_KEY' },
  { key: 'aiGateway', label: 'Vercel AI Gateway', env: 'AI_GATEWAY_API_KEY' },
  { key: 'openai', label: 'OpenAI', env: 'OPENAI_API_KEY' },
  { key: 'google', label: 'Google Gemini', env: 'GEMINI_API_KEY' },
  { key: 'groq', label: 'Groq', env: 'GROQ_API_KEY' },
  { key: 'morph', label: 'Morph fast apply', env: 'MORPH_API_KEY' },
];

function StatusPill({ on, onText = 'Connected', offText = 'Not set' }: { on: boolean; onText?: string; offText?: string }) {
  return (
    <span
      className={`inline-flex items-center gap-6 h-24 px-10 rounded-full text-[12px] font-medium ${
        on ? 'bg-[var(--lm-ok-bg)] text-[var(--lm-ok)]' : 'bg-[var(--lm-chip)] text-[var(--lm-ink-3)]'
      }`}
    >
      <span className={`lm-dot !w-6 !h-6 ${on ? 'bg-[var(--lm-ok)]' : 'bg-[var(--lm-ink-3)]'}`} />
      {on ? onText : offText}
    </span>
  );
}

export default function AiPanel({ model, onModelChange }: { model: string; onModelChange: (m: string) => void }) {
  const { config } = useAiConfig();
  // Fresh each time the tab opens, so builds left this month are up to date
  const { access } = useAiAccess(true);
  const userKey = useStoredAnthropicKey();
  const ownProviderKeys = useStoredProviderKeys();
  // The app owner's server settings are for admins; customers add their own keys
  const isStaff = !!access && access.role !== 'customer';
  const isClaude = model.startsWith('anthropic/');
  // A model of one of the OpenAI-compatible providers set up on the server ("api:<provider>/<model>")
  const apiProvider = parseApiModelId(model)?.provider;
  const workspace = workspaceAiReady(access);
  const { company } = useCompanyAi(true);

  const pausedCard = access?.ai_paused && (
    <div className="lm-card p-16 flex items-start gap-12 !border-[var(--lm-warn-line)] !bg-[var(--lm-warn-bg)]">
      <PauseCircle className="w-18 h-18 text-[var(--lm-warn-ink)] shrink-0 mt-2" />
      <div className="text-[13px] text-[var(--lm-ink-2)]">{pausedMessage(access)}</div>
    </div>
  );

  // A plan that comes with AI STUDIO's own models: nothing to connect
  if (planAiOnly(access)) {
    return (
      <div className="absolute inset-0 overflow-y-auto lm-scroll bg-[var(--lm-bg)]">
        <div className="max-w-[760px] mx-auto px-12 py-16 md:px-24 md:py-32 flex flex-col gap-16 md:gap-20">
          <div>
            <div className="flex items-center gap-8 text-[13px] text-[var(--lm-ink-3)] font-medium uppercase tracking-wide">
              <Sparkles className="w-14 h-14" /> AI
            </div>
            <h2 className="text-[26px] font-semibold tracking-tight mt-4">{access?.plan ? 'AI is included in your plan' : 'Your AI is ready'}</h2>
            <p className="text-[14px] text-[var(--lm-ink-2)] mt-4">You build with {modelDisplayName(model)}. There is nothing to connect and no key to add. Below you see how much you can still build with it.</p>
            <LearnButton guide="ai" className="mt-12" />
          </div>
          {pausedCard}
          <div className="lm-card p-20">
            <div className="text-[15px] font-semibold">
              Your tokens <InfoTip about="Tokens">AI is measured in tokens: small pieces of the text it reads and writes. Small changes use few, building a whole new page uses more.</InfoTip>
            </div>
            <div className="mt-14">{company ? <CompanyLimits company={company} /> : <p className="text-[13px] text-[var(--lm-ink-2)]">Loading…</p>}</div>
            <div className={`mt-14 flex flex-wrap gap-8 ${access?.plan ? '' : 'hidden'}`}>
              <button type="button" className="lm-btn lm-btn-dark" onClick={() => openPlanPopup('tokens')}>Add tokens</button>
              <a href="/billing" className="lm-btn lm-btn-outline">Plan and billing</a>
            </div>
          </div>
          {workspace && (
            <WorkspaceAiCard access={access}>
              <ModelGrid source="anthropic" value={model} onChange={onModelChange} />
            </WorkspaceAiCard>
          )}
          <FreeAiCard model={model} onModelChange={onModelChange} />
          <div className="lm-card p-20" hidden={ownAiOff(access)}>
            <div className="text-[15px] font-semibold">Use your own AI with Pro</div>
            <p className="mt-4 text-[13px] leading-[20px] text-[var(--lm-ink-2)]">On Pro you can also build with your own API key, or your own AI subscription, without using your tokens.</p>
            <button type="button" className="lm-btn lm-btn-accent mt-14" onClick={() => openPlanPopup('upgrade')}>See Pro</button>
          </div>
        </div>
      </div>
    );
  }

  // Customers who must build with their own AI plan see only that, and the workspace AI key when an admin gave it to them
  if (claudeCodeOnly(access)) {
    return (
      <div className="absolute inset-0 overflow-y-auto lm-scroll bg-[var(--lm-bg)]">
        <div className="max-w-[760px] mx-auto px-12 py-16 md:px-24 md:py-32 flex flex-col gap-16 md:gap-20">
          <div>
            <div className="flex items-center gap-8 text-[13px] text-[var(--lm-ink-3)] font-medium uppercase tracking-wide">
              <Sparkles className="w-14 h-14" /> AI
            </div>
            <h2 className="text-[26px] font-semibold tracking-tight mt-4">Your AI</h2>
            <p className="text-[14px] text-[var(--lm-ink-2)] mt-4">
              {workspace
                ? `The AI writes your app for you. Use ${brand.shortName}'s AI, the workspace AI key your admin gave you, or your own AI plan.`
                : `The AI writes your app for you. Use ${brand.shortName}'s AI and start at once, or connect one you already pay for. One is enough, and you can switch at any time.`}
            </p>
            <LearnButton guide="ai" className="mt-12" />
          </div>
          {pausedCard}
          <CoreAiCard access={access} model={model} onModelChange={onModelChange} />
          <FreeAiCard model={model} onModelChange={onModelChange} />
          {workspace && (
            <WorkspaceAiCard access={access}>
              <ModelGrid source="anthropic" value={model} onChange={onModelChange} />
            </WorkspaceAiCard>
          )}
          <SubscriptionSettings model={model} onModelChange={onModelChange} onlyClaude />
          <CodexCard model={model} onModelChange={onModelChange} />
          <AntigravityCard model={model} onModelChange={onModelChange} />
          {/* Or their own API key: their own account, so the own-plan rule allows it */}
          {!workspace && (
            <div className="lm-card p-20">
              <div className="text-[15px] font-semibold">
                Or use your own Anthropic API key <InfoTip about="API key">A long password from an AI company that lets this app use its AI on your account. You pay that company for what you use.</InfoTip>
              </div>
              <div className="text-[13px] text-[var(--lm-ink-2)] mt-2">
                {userKey ? 'These models bill your own Anthropic API key.' : 'Add your key below, then choose one of these models.'}
              </div>
              <div className="mt-12">
                <ModelGrid source="anthropic" value={model} onChange={onModelChange} disabled={!userKey} />
              </div>
            </div>
          )}
          <ApiKeySettings />
          <ProviderKeys serverReady={undefined} ownerRows={false} onModelChange={onModelChange} />
        </div>
      </div>
    );
  }

  // Same order as the server: your own key, then the workspace AI key, then the server's key
  const viaWorkspace = !userKey && workspace;
  const workspaceUsedUp = viaWorkspace && workspaceBuildsLeft(access) === 0;
  const claudeSource = userKey
    ? 'Your API key (this browser)'
    : viaWorkspace
      ? 'Workspace AI key (from your admin)'
      : config?.ai.providers.anthropic
        ? 'Server key (ANTHROPIC_API_KEY)'
        : config?.ai.providers.aiGateway
          ? 'Vercel AI Gateway'
          : 'No key configured';
  const claudeReady = !!userKey || (viaWorkspace ? !workspaceUsedUp : !!config?.ai.providers.anthropic || !!config?.ai.providers.aiGateway);

  return (
    <div className="absolute inset-0 overflow-y-auto lm-scroll bg-[var(--lm-bg)]">
      <div className="max-w-[760px] mx-auto px-12 py-16 md:px-24 md:py-32 flex flex-col gap-16 md:gap-20">
        <div>
          <div className="flex items-center gap-8 text-[13px] text-[var(--lm-ink-3)] font-medium uppercase tracking-wide">
            <Sparkles className="w-14 h-14" /> AI
          </div>
          <h2 className="text-[26px] font-semibold tracking-tight mt-4">Models and keys</h2>
          <p className="text-[14px] text-[var(--lm-ink-2)] mt-4">
            Choose the AI that builds and edits your app. Use {brand.shortName}&apos;s own, your AI plan or Codex subscription, or pay with an API key. One is enough, and you can switch at any time.
          </p>
          <LearnButton guide="ai" className="mt-12" />
        </div>

        {pausedCard}
        <CoreAiCard access={access} model={model} onModelChange={onModelChange} />
        <FreeAiCard model={model} onModelChange={onModelChange} />

        {/* Active engine */}
        <div className="lm-card p-20">
          <div className="text-[12px] font-medium text-[var(--lm-ink-3)] uppercase tracking-wide mb-10">Currently using</div>
          <div className="flex items-center justify-between gap-12">
            <div className="flex items-center gap-12">
              <div className="w-36 h-36 rounded-10 bg-[var(--lm-chip)] flex items-center justify-center">
                <Bot className="w-18 h-18" />
              </div>
              <div>
                <div className="text-[15px] font-semibold [overflow-wrap:anywhere]">{modelDisplayName(model)}</div>
                <div className="text-[13px] text-[var(--lm-ink-2)]">
                  {isClaude
                    ? `Billed to: ${claudeSource}`
                    : model.startsWith('claude-code/')
                      ? 'Uses your own AI plan'
                      : model.startsWith('antigravity/')
                      ? 'Uses your own Google account through Antigravity'
                      : model === FREE_MODEL_ID
                        ? 'Free models on your workspace, rotated automatically'
                        : isCompanyModel(model)
                        ? `${brand.shortName}'s own AI, nothing to set up`
                        : model.startsWith('codex/')
                        ? 'Uses your own ChatGPT plan through Codex'
                        : apiProvider?.kind === 'local'
                          ? `Runs on ${apiProvider.label}, set up by the app owner`
                          : apiProvider?.kind === 'custom'
                            ? "Uses the app owner's own AI server"
                            : apiProvider && ownProviderKeys[apiProvider.id]
                              ? `Uses your own ${apiProvider.label} key (this browser)`
                              : 'Uses the server key for its provider'}
                </div>
              </div>
            </div>
            {isClaude && <StatusPill on={claudeReady} onText="Ready" offText={workspaceUsedUp ? 'No builds left' : 'Needs a key'} />}
            {apiProvider && (config || ownProviderKeys[apiProvider.id]) && (
              <StatusPill on={!!ownProviderKeys[apiProvider.id] || !!config?.ai.apiProviders?.[apiProvider.id]} onText="Ready" offText="Add your key" />
            )}
            {(model.startsWith('claude-code/') || model.startsWith('codex/') || model.startsWith('antigravity/')) && <StatusPill on onText="Your plan" />}
          </div>
          {planKindOf(model) && <PlanAccountActions kind={planKindOf(model)!} model={model} onModelChange={onModelChange} />}
        </div>

        {workspace && <WorkspaceAiCard access={access} ownKeyFirst={!!userKey} />}

        <SubscriptionSettings model={model} onModelChange={onModelChange} />
        <CodexCard model={model} onModelChange={onModelChange} />
          <AntigravityCard model={model} onModelChange={onModelChange} />

        {/* API-key models */}
        <div className="lm-card p-20">
          <div className="text-[15px] font-semibold">
            Or pay with an API key <InfoTip about="API key">A long password from an AI company that lets this app use its AI on your account. You pay that company for what you use.</InfoTip>
          </div>
          <div className="text-[13px] text-[var(--lm-ink-2)] mt-2">
            {workspace
              ? 'These models use the workspace AI key your admin connected, or your own Anthropic API key if you add one below.'
              : 'These models bill an Anthropic API key (add yours below) instead of your plan.'}
          </div>
          <div className="mt-12">
            <ModelGrid source="anthropic" value={model} onChange={onModelChange} />
          </div>
        </div>

        <ApiKeySettings />

        {/* Server providers: the app owner's settings, for admins only */}
        {isStaff && (
        <div className="lm-card p-20">
          <div className="flex items-center gap-12 mb-12">
            <div className="w-36 h-36 rounded-10 bg-[var(--lm-chip)] flex items-center justify-center">
              <Cpu className="w-18 h-18" />
            </div>
            <div>
              <div className="text-[15px] font-semibold">Server AI providers</div>
              <div className="text-[13px] text-[var(--lm-ink-2)]">Shared keys set by the app owner on the server. Only admins see this.</div>
            </div>
          </div>
          <div className="divide-y divide-[var(--lm-line)]">
            {PROVIDERS.map((p) => (
              <div key={p.key} className="flex items-center justify-between py-10">
                <div>
                  <div className="text-[14px]">{p.label}</div>
                  <div className="text-[12px] font-mono text-[var(--lm-ink-3)]">{p.env}</div>
                </div>
                <StatusPill on={!!config?.ai.providers[p.key]} />
              </div>
            ))}
          </div>
        </div>
        )}

        {/* OpenAI-compatible providers (lib/ai/api-providers.ts): each person may add their own key */}
        <ProviderKeys serverReady={config?.ai.apiProviders} ownerRows={isStaff} onModelChange={onModelChange} />
      </div>
    </div>
  );
}
