'use client';

import LearnButton from '@/components/lovable/guide/LearnButton';
import { useState } from 'react';
import { ExternalLink, Loader2, Plug } from 'lucide-react';
import { API_PROVIDERS, apiProviderSetupVar, isHiddenProvider, type ApiProvider } from '@/lib/ai/api-providers';
import { maskKey, PROVIDER_KEY_SHAPE, setStoredProviderKey } from '@/lib/ai/client-keys';
import { KEY_HELP, KEY_PAGES } from '@/lib/ai/connect-keys';
import { useStoredProviderKeys } from './ApiKeySettings';
import { checkProviderKey } from './ConnectWays';

/**
 * More, AI: the OpenAI-compatible providers (lib/ai/api-providers.ts). Each person can add their own key for
 * any hosted one: it is kept only in their browser, sent only to this app's server with their own requests, and
 * that provider's models then show in their model menu under Other. Local programs and the owner's own AI
 * server stay set up by the app owner on the server.
 */
export default function ProviderKeys({
  serverReady,
  ownerRows = true,
  onModelChange,
}: {
  /** A key was added: build with one of its models from now on */
  onModelChange?: (model: string) => void;
  serverReady: Record<string, boolean> | undefined;
  /** Show the programs only the app owner can set up (Ollama, LM Studio, their own AI server); admins only */
  ownerRows?: boolean;
}) {
  const keys = useStoredProviderKeys();
  return (
    <div className="lm-card p-20">
      <div className="flex items-center gap-12 mb-12">
        <div className="w-36 h-36 rounded-10 bg-[var(--lm-chip)] flex items-center justify-center shrink-0">
          <Plug className="w-18 h-18" />
        </div>
        <div>
          <div className="text-[15px] font-semibold">More AI providers</div>
          <div className="text-[13px] text-[var(--lm-ink-2)]">
            Add your own API key for any of these. It is saved only in this browser and used only for your builds,
            billed to your account with that provider. Their models are then in the model menu, under Other.
          </div>
          <LearnButton guide="api-keys" className="mt-10" />
        </div>
      </div>
      <div className="divide-y divide-[var(--lm-line)]">
        {API_PROVIDERS.filter((p) => !isHiddenProvider(p) && (ownerRows || p.kind === 'cloud')).map((p) => (
          <ProviderRow key={p.id} provider={p} ownKey={keys[p.id]} onServer={!!serverReady?.[p.id]} onModelChange={onModelChange} />
        ))}
      </div>
    </div>
  );
}

function Pill({ tone, children }: { tone: 'ok' | 'off'; children: React.ReactNode }) {
  return (
    <span
      className={`inline-flex items-center gap-6 h-24 px-10 rounded-full text-[12px] font-medium whitespace-nowrap ${
        tone === 'ok' ? 'bg-[var(--lm-ok-bg)] text-[var(--lm-ok)]' : 'bg-[var(--lm-chip)] text-[var(--lm-ink-3)]'
      }`}
    >
      <span className={`lm-dot !w-6 !h-6 ${tone === 'ok' ? 'bg-[var(--lm-ok)]' : 'bg-[var(--lm-ink-3)]'}`} />
      {children}
    </span>
  );
}

function ProviderRow({ provider, ownKey, onServer, onModelChange }: { provider: ApiProvider; ownKey?: string; onServer: boolean; onModelChange?: (model: string) => void }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const own = provider.kind === 'cloud';

  const save = async () => {
    const key = draft.trim();
    if (!PROVIDER_KEY_SHAPE.test(key)) {
      setError('That doesn’t look like an API key. Copy it again, without spaces.');
      return;
    }
    setBusy(true);
    setError('');
    const checked = await checkProviderKey(provider.id, provider.label, key);
    setBusy(false);
    if ('error' in checked) return setError(checked.error);
    setStoredProviderKey(provider.id, key);
    onModelChange?.(checked.model);
    setDraft('');
    setEditing(false);
  };
  const cancel = () => {
    setDraft('');
    setError('');
    setEditing(false);
  };

  return (
    <div className="py-10">
      <div className="flex items-center justify-between gap-10">
        <div className="min-w-0">
          <div className="text-[14px]">{provider.label}</div>
          <div className="text-[12px] text-[var(--lm-ink-3)] truncate">
            {!own ? (
              <>
                Set up by the app owner: <span className="font-mono">{apiProviderSetupVar(provider)}</span>
              </>
            ) : ownKey ? (
              <>
                Your key <span className="font-mono">{maskKey(ownKey)}</span>
              </>
            ) : onServer ? (
              'Ready to use. You can also add your own key.'
            ) : (
              'Paste your own API key to start using it.'
            )}
          </div>
        </div>
        <div className="flex items-center gap-8 shrink-0">
          {ownKey ? <Pill tone="ok">Your key</Pill> : onServer ? <Pill tone="ok">Ready</Pill> : !own ? <Pill tone="off">Not set up</Pill> : null}
          {own && !editing && (
            <button
              type="button"
              className={`lm-btn ${ownKey ? 'lm-btn-ghost' : 'lm-btn-primary'} !h-28 !px-12 text-[12px]`}
              onClick={() => setEditing(true)}
            >
              {ownKey ? 'Change' : 'Add key'}
            </button>
          )}
          {own && ownKey && !editing && (
            <button
              type="button"
              className="lm-btn lm-btn-ghost !h-28 !px-10 text-[12px]"
              onClick={() => setStoredProviderKey(provider.id, '')}
              aria-label={`Remove your ${provider.label} key`}
            >
              Remove
            </button>
          )}
        </div>
      </div>
      {editing && (
        <form
          className="mt-8 flex flex-wrap items-center gap-8"
          onSubmit={(e) => {
            e.preventDefault();
            if (!busy) void save();
          }}
        >
          <input
            type="password"
            autoComplete="off"
            spellCheck={false}
            className="lm-input flex-1 min-w-[180px] font-mono text-[13px]"
            placeholder={`Your ${provider.label} API key`}
            aria-label={`Your ${provider.label} API key`}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            autoFocus
          />
          <button type="submit" className="lm-btn lm-btn-primary !h-32 text-[13px]" disabled={!draft.trim() || busy}>
            {busy && <Loader2 className="w-14 h-14 animate-spin" aria-hidden />} {busy ? 'Checking…' : 'Save'}
          </button>
          <button type="button" className="lm-btn lm-btn-ghost !h-32 text-[13px]" onClick={cancel}>
            Cancel
          </button>
          {(KEY_HELP[provider.id] || KEY_PAGES[provider.id]) && (
            <p className="w-full text-[12px] leading-[18px] text-[var(--lm-ink-2)]">
              {KEY_HELP[provider.id]}{' '}
              {KEY_PAGES[provider.id] && (
                <a href={KEY_PAGES[provider.id]} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-4 font-medium text-[var(--lm-ink)] underline underline-offset-2">
                  Get a key <ExternalLink className="w-12 h-12" aria-hidden />
                </a>
              )}
            </p>
          )}
          {error && (
            <p role="alert" className="w-full text-[12px] text-[var(--lm-danger-ink)]">
              {error}
            </p>
          )}
        </form>
      )}
    </div>
  );
}
