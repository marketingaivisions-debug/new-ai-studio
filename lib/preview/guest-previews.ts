import { dropPreview } from './store';

/**
 * Previews made during an admin's guest visit. They are removed when the visit ends, and at its time limit
 * when nobody ended it, so a customer's app isn't left behind at an address. They are kept in memory only, so a
 * server restart removes them too.
 */
type Entry = { ids: Map<string, string>; timer: ReturnType<typeof setTimeout> };
const shared = globalThis as typeof globalThis & { __aiStudioGuestPreviews?: Map<string, Entry> };
const visits = (shared.__aiStudioGuestPreviews ??= new Map());

export function rememberGuestPreview(visit: string, projectId: string, previewId: string, expiresAt: string) {
  let entry = visits.get(visit);
  if (!entry) {
    const timer = setTimeout(() => dropGuestPreviews(visit), Math.max(0, Date.parse(expiresAt) - Date.now()));
    timer.unref?.();
    entry = { ids: new Map(), timer };
    visits.set(visit, entry);
  }
  // Opening a project again replaces its earlier preview
  const old = entry.ids.get(projectId);
  if (old) dropPreview(old);
  entry.ids.set(projectId, previewId);
}

export function dropGuestPreviews(visit: string) {
  const entry = visits.get(visit);
  if (!entry) return;
  visits.delete(visit);
  clearTimeout(entry.timer);
  for (const id of entry.ids.values()) dropPreview(id);
}
