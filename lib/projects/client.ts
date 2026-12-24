'use client';

import { authClient } from '@/lib/auth/browser';
import { isStudioFile } from '@/lib/ai/app-files';
import { primaryUrl, type SiteDomain } from '@/lib/cloud/sites-client';

export interface ProjectSummary {
  id: string;
  name: string;
  prompt: string | null;
  file_count: number;
  thumbnail_path: string | null;
  site_id: string | null;
  pinned: boolean;
  last_opened_at: string;
  created_at: string;
  updated_at: string;
  sites: { status: 'new' | 'building' | 'live' | 'error' | 'offline'; production_url: string | null; site_domains: Pick<SiteDomain, 'domain' | 'verified' | 'configured'>[] } | null;
  /** Signed link to the preview picture (valid for an hour). */
  thumbnailUrl?: string | null;
}

const COLUMNS =
  'id, name, prompt, file_count, thumbnail_path, site_id, pinned, last_opened_at, created_at, updated_at, sites(status, production_url, site_domains(domain, verified, configured))';

/** Tells every open project list to reload. */
export function notifyProjectsChanged() {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event('lumen-projects-change'));
}

/** The signed-in person's projects, newest change first, with links to their preview pictures. */
export async function loadProjects(): Promise<ProjectSummary[]> {
  const sb = authClient();
  if (!sb) return [];
  const { data: u } = await sb.auth.getUser();
  if (!u.user) return [];
  const { data, error } = await sb.from('projects').select(COLUMNS).eq('owner_id', u.user.id).order('updated_at', { ascending: false }).limit(200);
  if (error) throw new Error(error.message);
  const rows = (data ?? []) as unknown as ProjectSummary[];
  const paths = rows.map((r) => r.thumbnail_path).filter(Boolean) as string[];
  if (paths.length) {
    const { data: signed } = await sb.storage.from('project-thumbs').createSignedUrls(paths, 3600);
    const byPath = new Map((signed ?? []).map((s) => [s.path, s.signedUrl]));
    for (const r of rows) r.thumbnailUrl = r.thumbnail_path ? byPath.get(r.thumbnail_path) ?? null : null;
  }
  return rows;
}

export function projectLiveUrl(p: ProjectSummary) {
  if (!p.sites || p.sites.status !== 'live') return '';
  return primaryUrl({ production_url: p.sites.production_url, site_domains: p.sites.site_domains as SiteDomain[] });
}

async function update(id: string, values: Record<string, unknown>) {
  const sb = authClient();
  if (!sb) return;
  const { error } = await sb.from('projects').update(values).eq('id', id);
  if (error) throw new Error(error.message);
  notifyProjectsChanged();
}

/** What a saved project belongs to, without its files. Known long before its preview runs. */
export async function lookUpProject(id: string) {
  const sb = authClient();
  if (!sb) return null;
  const { data, error } = await sb.from('projects').select('name, site_id, backend_id').eq('id', id).maybeSingle();
  if (error) throw new Error(error.message);
  return data as { name: string; site_id: string | null; backend_id: string | null } | null;
}

export const setPinned = (id: string, pinned: boolean) => update(id, { pinned });
export const renameProject = (id: string, name: string) => update(id, { name: name.trim().slice(0, 80) });
export const linkProjectSite = (id: string, siteId: string | null) => update(id, { site_id: siteId });

export async function deleteProject(p: Pick<ProjectSummary, 'id' | 'thumbnail_path'>) {
  const sb = authClient();
  if (!sb) return;
  const { error } = await sb.from('projects').delete().eq('id', p.id);
  if (error) throw new Error(error.message);
  if (p.thumbnail_path) await sb.storage.from('project-thumbs').remove([p.thumbnail_path]).catch(() => {});
  notifyProjectsChanged();
}

/** A saved project's code and picture, to show while its preview is still starting. Null when there is none. */
export async function peekProject(id: string) {
  const sb = authClient();
  if (!sb) return null;
  const { data } = await sb.from('projects').select('name, files, thumbnail_path').eq('id', id).maybeSingle();
  if (!data) return null;
  const files = Object.fromEntries(
    Object.entries((data.files ?? {}) as Record<string, string>).filter(
      ([p, text]) => typeof text === 'string' && text.length < 100_000 && /\.(jsx?|tsx?|css|json)$/.test(p) && !isStudioFile(p)
    )
  );
  const picture = data.thumbnail_path
    ? (await sb.storage.from('project-thumbs').createSignedUrl(data.thumbnail_path as string, 3600)).data?.signedUrl ?? null
    : null;
  return { name: data.name as string, files, picture };
}

/** Why this person can't start another project (their account's limit), or null */
export async function newProjectRefusal(): Promise<string | null> {
  const { data } = (await authClient()?.rpc('my_account_refusal', { p_what: 'new_project' })) ?? { data: null };
  return typeof data === 'string' ? data : null;
}

/** A short project name from the first request ("A landing page for my coffee shop with…"). */
export function nameFromPrompt(prompt: string) {
  const clean = prompt.replace(/\s+/g, ' ').trim();
  if (clean.length <= 48) return clean || 'Untitled project';
  const cut = clean.slice(0, 48);
  return `${cut.slice(0, cut.lastIndexOf(' ') > 24 ? cut.lastIndexOf(' ') : 48)}…`;
}

/** Saves the app in the builder's sandbox. Returns the project id (new on the first save). */
export async function saveProject(opts: { projectId: string | null; name: string; prompt?: string | null; /** The preview the app is in */ sandboxId?: string | null }) {
  const res = await fetch('/api/projects/save', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(opts),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error || `Saving failed (${res.status})`);
  notifyProjectsChanged();
  return data as { id: string; fileCount: number };
}

/** One chat message as a project keeps it (app/api/projects/chat/route.ts) */
export interface SavedChatMessage {
  type: 'user' | 'ai' | 'system' | 'file-update' | 'command' | 'error';
  content: string;
  at: string;
  meta?: { appliedFiles?: string[]; isEdit?: boolean; suggestions?: string[]; published?: string; answered?: string; question?: { text: string; options: string[] }; pictures?: number };
}

/** The chat saved with a project; empty when there is none (or the database can't keep chats yet) */
export async function loadProjectChat(projectId: string): Promise<SavedChatMessage[]> {
  const res = await fetch(`/api/projects/chat?id=${encodeURIComponent(projectId)}`, { cache: 'no-store' });
  const data = await res.json().catch(() => ({}));
  return res.ok && Array.isArray(data?.chat) ? data.chat : [];
}

/** Keeps the project's chat as it is now. Quietly does nothing when it can't. */
export async function saveProjectChat(projectId: string, chat: SavedChatMessage[]) {
  await fetch('/api/projects/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ projectId, chat }),
    keepalive: JSON.stringify(chat).length < 60_000,
  }).catch(() => {});
}

/** Writes a saved project into the builder's sandbox. `replace` also removes files the project no longer has. */
export async function restoreProject(projectId: string, opts: { replace?: boolean; /** The preview it goes into */ sandboxId?: string | null } = {}) {
  const res = await fetch('/api/projects/restore', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ projectId, ...opts }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data?.error || `Opening the project failed (${res.status})`), { status: res.status });
  return data as {
    id: string;
    name: string;
    prompt: string | null;
    siteId: string | null;
    backendId: string | null;
    files: string[];
    packages: string[];
  };
}
