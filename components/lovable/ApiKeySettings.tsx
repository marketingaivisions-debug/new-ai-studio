'use client';

import LearnButton from '@/components/lovable/guide/LearnButton';
import { useEffect, useState } from 'react';
import { CheckCircle2, ExternalLink, KeyRound, Loader2, Trash2, XCircle } from 'lucide-react';
import {
  getStoredAnthropicKey,
  getStoredProviderKeys,
  maskKey,
  onAnthropicKeyChange,
  setStoredAnthropicKey,
  USER_ANTHROPIC_KEY_HEADER,
} from '@/lib/ai/client-keys';

type Status = { state: 'idle' | 'checking' | 'valid' | 'invalid'; message?: string };

/** This browser's own keys for the other AI providers, by provider id; re-renders when one is saved or removed */
export function useStoredProviderKeys() {
  const [keys, setKeys] = useState<Record<string, string>>({});
  useEffect(() => {
    setKeys(getStoredProviderKeys());
    return onAnthropicKeyChange(() => setKeys(getStoredProviderKeys()));
  }, []);
  return keys;
}

export function useStoredAnthropicKey() {
  const [key, setKey] = useState('');
  useEffect(() => {
    setKey(getStoredAnthropicKey());
    return onAnthropicKeyChange(() => setKey(getStoredAnthropicKey()));
  }, []);
  return key;
}

export default function ApiKeySettings({ compact = false }: { compact?: boolean }) {
  const savedKey = useStoredAnthropicKey();
  const [draft, setDraft] = useState('');
  const [status, setStatus] = useState<Status>({ state: 'idle' });

  const verify = async (key: string) => {
    setStatus({ state: 'checking' });
    try {
      const res = await fetch('/api/verify-anthropic-key', {
        method: 'POST',
        headers: { [USER_ANTHROPIC_KEY_HEADER]: key },
      });
      const data = await res.json();
      if (data.valid) {
        setStatus({ state: 'valid', message: 'Key works. AI requests now use your key.' });
        return true;
      }
      setStatus({ state: 'invalid', message: data.error || 'Key was rejected' });
      return false;
    } catch {
      setStatus({ state: 'invalid', message: 'Could not check the key' });
      return false;
    }
  };

  const save = async () => {
    const key = draft.trim();
    if (!key) return;
    if (await verify(key)) {
      setStoredAnthropicKey(key);
      setDraft('');
    }
  };

  const remove = () => {
    setStoredAnthropicKey('');
    setStatus({ state: 'idle' });
  };

  return (
    <div className={compact ? '' : 'lm-card p-20'}>
      <div className="flex items-start gap-12">
        <div className="w-36 h-36 rounded-10 bg-[var(--lm-chip)] flex items-center justify-center shrink-0">
          <KeyRound className="w-18 h-18" />
        </div>
        <div className="flex-1 min-w-0">
          <div className="text-[15px] font-semibold">Your Anthropic API key</div>
          <p className="text-[13px] text-[var(--lm-ink-2)] mt-2">
            Optional. Use your own key so AI usage is billed to your Anthropic account. It is saved only in this
            browser and sent only to this app&apos;s server for your requests.
          </p>
          <LearnButton guide="api-keys" className="mt-10" />
        </div>
      </div>

      {savedKey ? (
        <div className="mt-16 flex items-center justify-between gap-12 rounded-12 border border-[var(--lm-line)] bg-[var(--lm-bg)] px-14 py-10">
          <div className="flex items-center gap-8 min-w-0">
            <span className="lm-dot bg-[var(--lm-ok)]" />
            <span className="font-mono text-[13px] truncate">{maskKey(savedKey)}</span>
            <span className="text-[12px] text-[var(--lm-ink-3)]">in use</span>
          </div>
          <div className="flex items-center gap-4">
            <button className="lm-btn lm-btn-ghost" onClick={() => verify(savedKey)}>
              Test
            </button>
            <button className="lm-btn lm-btn-ghost" onClick={remove} title="Remove key">
              <Trash2 className="w-14 h-14" />
              Remove
            </button>
          </div>
        </div>
      ) : (
        <form
          className="mt-16 flex gap-8"
          onSubmit={(e) => {
            e.preventDefault();
            save();
          }}
        >
          <input
            type="password"
            autoComplete="off"
            spellCheck={false}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="sk-ant-…"
            className="lm-input font-mono"
          />
          <button className="lm-btn lm-btn-dark !h-38 !px-16" disabled={!draft.trim() || status.state === 'checking'}>
            {status.state === 'checking' ? <Loader2 className="w-14 h-14 animate-spin" /> : 'Save'}
          </button>
        </form>
      )}

      {status.state !== 'idle' && status.state !== 'checking' && (
        <div
          className={`mt-10 flex items-center gap-6 text-[13px] ${
            status.state === 'valid' ? 'text-[var(--lm-ok)]' : 'text-[var(--lm-danger-ink)]'
          }`}
        >
          {status.state === 'valid' ? <CheckCircle2 className="w-14 h-14" /> : <XCircle className="w-14 h-14" />}
          {status.message}
        </div>
      )}

      <a
        href="https://console.anthropic.com/settings/keys"
        target="_blank"
        rel="noopener noreferrer"
        className="mt-12 inline-flex items-center gap-4 text-[13px] text-[var(--lm-ink-2)] hover:text-[var(--lm-ink)]"
      >
        Get a key from the Anthropic Console <ExternalLink className="w-12 h-12" />
      </a>
    </div>
  );
}
