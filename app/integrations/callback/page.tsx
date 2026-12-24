'use client';

import { brand } from '@/config/brand';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Check, X } from 'lucide-react';

/** Where Composio sends people after they sign in to an app. Tells the builder, then closes. */
export default function IntegrationCallback() {
  const [status, setStatus] = useState<'success' | 'failed' | null>(null);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const raw = (params.get('status') || '').toLowerCase();
    const ok = raw === 'success' || raw === 'active';
    setStatus(ok ? 'success' : 'failed');
    if (window.opener && !window.opener.closed) {
      window.opener.postMessage({ type: 'lumen-integration', status: ok ? 'success' : 'failed' }, window.location.origin);
      setTimeout(() => window.close(), ok ? 600 : 2500);
    }
  }, []);

  return (
    <main className="lm-app min-h-screen flex items-center justify-center p-24 bg-[var(--lm-bg)]">
      <div className="lm-card p-24 max-w-[380px] text-center">
        {status === null ? null : status === 'success' ? (
          <>
            <div className="mx-auto w-40 h-40 rounded-full bg-[var(--lm-ok-bg)] text-[var(--lm-ok)] flex items-center justify-center">
              <Check className="w-20 h-20" />
            </div>
            <div className="text-[17px] font-semibold mt-12">Connected</div>
            <p className="text-[13px] text-[var(--lm-ink-2)] mt-4">You can close this window and go back to {brand.shortName}.</p>
          </>
        ) : (
          <>
            <div className="mx-auto w-40 h-40 rounded-full bg-[var(--lm-danger-bg)] text-[var(--lm-danger-ink)] flex items-center justify-center">
              <X className="w-20 h-20" />
            </div>
            <div className="text-[17px] font-semibold mt-12">Not connected</div>
            <p className="text-[13px] text-[var(--lm-ink-2)] mt-4">The sign-in was cancelled or failed. Close this window and try again.</p>
          </>
        )}
        <Link href="/" className="lm-btn lm-btn-outline mt-16 inline-flex">
          Back to {brand.shortName}
        </Link>
      </div>
    </main>
  );
}
