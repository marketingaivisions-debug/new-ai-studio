'use client';

import { useCallback, useEffect, useState } from 'react';
import { isMoreKey, type MoreKey } from '@/lib/cloud/more-client';

export type WorkspaceView = 'app' | 'more';

/**
 * Changes parts of the page's address, at once and without asking the server for the page again.
 * Every change of the workspace's address goes through here: a router.replace() that is still on its
 * way is dropped when the address changes meanwhile, and what it was about to add is lost.
 */
export function setAddress(parts: Record<string, string | null>) {
  const url = new URL(window.location.href);
  const before = url.search;
  for (const [key, value] of Object.entries(parts)) {
    if (value) url.searchParams.set(key, value);
    else url.searchParams.delete(key);
  }
  if (url.search !== before) window.history.replaceState(null, '', url);
}

/**
 * Which part of the workspace is open. A page of the More area, and the view inside it, are kept in
 * the address too, so a reload or a bookmark opens the same place again.
 */
export function useWorkspaceView(params: { get(name: string): string | null }) {
  const [view, setView] = useState<WorkspaceView>(() => (params.get('view') === 'more' ? 'more' : 'app'));
  const [more, setMore] = useState<{ page: MoreKey; view: string }>(() => {
    const page = params.get('more');
    return { page: isMoreKey(page) ? page : 'analytics', view: (params.get('at') ?? '').slice(0, 120) };
  });
  const openMore = useCallback((page: MoreKey, inner = '') => {
    setMore({ page, view: inner });
    setView('more');
  }, []);

  useEffect(() => {
    const open = view === 'more';
    setAddress({ view: open ? 'more' : null, more: open ? more.page : null, at: open ? more.view : null });
  }, [view, more]);

  return { view, setView, more, openMore };
}
