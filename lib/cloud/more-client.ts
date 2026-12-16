'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { ownerCall } from './backend-client';

/** The pages of the builder's More area, as used in the address (?view=more&more=…). */
export const MORE_KEYS = [
  'analytics',
  'leads',
  'chat-widgets',
  'overview',
  'database',
  'users',
  'storage',
  'secrets',
  'advanced',
  'payments',
  'connectors',
  'seo',
  'github',
  'widgets',
  'ai',
] as const;
export type MoreKey = (typeof MORE_KEYS)[number];
export const isMoreKey = (v: unknown): v is MoreKey => typeof v === 'string' && (MORE_KEYS as readonly string[]).includes(v);

// ---------------------------------------------------------------- what the lumen-app function answers

export interface NameCount {
  name: string;
  count: number;
}
export interface DayCount {
  day: string;
  name: string;
  count: number;
}

export interface Analytics {
  views: number;
  unique: number;
  sessions: number;
  optins: number;
  avgSeconds: number;
  shortExits: number;
  days: { day: string; views: number; unique: number; optins: number; seconds: number }[];
  pages: { path: string; views: number; sessions: number; seconds: number }[];
  devices: NameCount[];
  browsers: NameCount[];
  ips: NameCount[];
  countries: NameCount[];
  regions: NameCount[];
  cities: NameCount[];
  sources: DayCount[];
  channels: DayCount[];
}

export interface Submission {
  id: string;
  form: string;
  source: 'site' | 'preview' | 'studio' | null;
  created_at: string;
  data: Record<string, unknown>;
}

export type WorkflowKind = 'webhook' | 'email' | 'slack';
export interface Workflow {
  id: string;
  name: string;
  event: 'form' | 'chat';
  form: string | null;
  kind: WorkflowKind;
  config: Record<string, string>;
  enabled: boolean;
  runs: number;
  last_run_at: string | null;
  last_status: string | null;
  last_error: string | null;
  created_at: string;
}

export interface ChatWidget {
  id: string;
  kind: 'live' | 'message';
  name: string;
  enabled: boolean;
  settings: ChatWidgetSettings;
  created_at: string;
  chats?: number;
}
export interface ChatWidgetSettings {
  title?: string;
  intro?: string;
  color?: string;
  side?: 'right' | 'left';
  askPhone?: boolean;
  thanks?: string;
  consent?: string;
}

export interface ChatLead {
  id: string;
  widget_id: string;
  widget: string;
  kind: 'live' | 'message';
  name: string | null;
  email: string | null;
  phone: string | null;
  status: 'open' | 'closed';
  rating: number | null;
  feedback: string | null;
  page: string | null;
  country: string | null;
  source: 'site' | 'preview' | null;
  unread: number;
  messages: number;
  created_at: string;
  last_message_at: string | null;
}
export interface ChatMessageRow {
  id: number;
  sender: 'visitor' | 'owner' | 'system';
  body: string;
  created_at: string;
}

export interface AuthSettings {
  email: boolean;
  signups: boolean;
  guests: boolean;
  minPassword: number;
  siteUrl: string;
  redirects: string[];
}

export interface UserRow {
  id: string;
  email: string | null;
  name: string | null;
  is_admin: boolean;
  is_guest: boolean;
  created_at: string;
  last_sign_in_at: string | null;
}

export interface Bucket {
  name: string;
  public: boolean;
  builtIn: boolean;
  files: number;
  bytes: number;
  created_at: string | null;
}
export interface StoredFile {
  name: string;
  path: string;
  size: number;
  type: string;
  created_at: string;
  url: string;
}

export interface Usage {
  records: number;
  recordBytes: number;
  recordLimit: number;
  users: number;
  userLimit: number;
  files: number;
  fileBytes: number;
  fileLimit: number;
  uploadBytes: number;
  region: string;
  version: string;
  paused: boolean;
  created_at: string;
}

export interface Backup {
  id: string;
  kind: 'daily' | 'manual' | 'safety';
  records: number;
  users: number;
  bytes: number;
  created_at: string;
}

export type PayProvider = 'stripe' | 'razorpay';
export type PayMode = 'test' | 'live';
export interface Product {
  id: string;
  name: string;
  description: string | null;
  image_url: string | null;
  price_minor: number;
  currency: string;
  active: boolean;
  created_at: string;
}
export interface Order {
  id: string;
  product_name: string;
  quantity: number;
  amount_minor: number;
  currency: string;
  provider: PayProvider;
  mode: PayMode;
  status: 'pending' | 'paid' | 'failed' | 'expired';
  customer_email: string | null;
  customer_name: string | null;
  created_at: string;
  paid_at: string | null;
}
export interface Payments {
  enabled: boolean;
  mode: PayMode;
  provider: PayProvider | null;
  keys: { provider: PayProvider; mode: PayMode; hint: string }[];
  products: Product[];
  /** Orders paid in the current mode, per currency */
  paid: { currency: string; amount_minor: number; count: number }[];
  /** Currencies a product can be priced in */
  currencies: string[];
}

export type RunStatus = 'succeeded' | 'not_completed' | 'failed' | 'blocked';
export interface Activity {
  total: number;
  counts: Record<RunStatus, number>;
  medianMs: number | null;
  connections: string[];
  items: { id: number; toolkit: string | null; tool_slug: string; status: RunStatus; duration_ms: number | null; created_at: string }[];
  matching: number;
}

export interface McpTool {
  slug: string;
  name: string;
  description: string;
  inputs: any;
}
export interface McpServer {
  id: string;
  name: string;
  url: string;
  has_token: boolean;
  status: 'ok' | 'error';
  error: string | null;
  tools: McpTool[];
  /** The name its actions are kept under (mcp_…) */
  toolkit: string;
  checked_at: string | null;
}

export interface GitLink {
  repo: string;
  url: string;
  branch: string;
  private: boolean;
  autoSync: boolean;
  lastCommit: string | null;
  lastSyncedAt: string | null;
  lastError: string | null;
}
export interface GitStatus {
  connected: boolean;
  account: string | null;
  link: GitLink | null;
  /** GitHub has changes that aren't in the project yet */
  behind: boolean;
  /** The repository was deleted or renamed on GitHub */
  missing?: boolean;
}
export interface GitSync {
  sent: number;
  received: number;
  conflicts: string[];
  /** Files left out (too large, or not text) */
  skipped: string[];
  commit: string | null;
  link: GitLink;
}

// ---------------------------------------------------------------- loading helpers

/**
 * Loads an owner action and keeps the last answer on screen while a new one loads.
 * Pass null as the payload to wait (for example until the app has a backend).
 * `again`: when this changes, it is read again (for example when another part of the same page opens).
 */
export function useOwner<T>(action: string, payload: Record<string, unknown> | null, again?: string) {
  const key = payload ? JSON.stringify(payload) : '';
  const [state, setState] = useState<{ data: T | null; error: string; loading: boolean }>({ data: null, error: '', loading: !!payload });
  const seq = useRef(0);

  const reload = useCallback(async (): Promise<T | null> => {
    if (!key) return null;
    const mine = ++seq.current;
    setState((s) => ({ ...s, loading: true }));
    try {
      const data = await ownerCall<T>(action, JSON.parse(key));
      if (mine === seq.current) setState({ data, error: '', loading: false });
      return data;
    } catch (e) {
      if (mine === seq.current) setState((s) => ({ ...s, error: (e as Error).message, loading: false }));
      return null;
    }
  }, [action, key]);

  useEffect(() => {
    reload();
    const calls = seq;
    return () => {
      // An answer that arrives after the page moved on is ignored
      calls.current++;
    };
  }, [reload, again]);

  const setData = useCallback((fn: (d: T) => T) => setState((s) => (s.data ? { ...s, data: fn(s.data) } : s)), []);
  return { ...state, reload, setData };
}

/** A change by the AI was sent to GitHub, or could not be */
export const notifyGitChanged = () => window.dispatchEvent(new Event('lumen-git-change'));

/** Tells the builder that chats were read or deleted, or a chat was added, so its count of waiting chats is right. */
export const notifyChatsRead = () => window.dispatchEvent(new Event('lumen-chats-read'));

/** How many chats wait for the owner's answer. Asked again every minute while the window is in view, if the app has a chat. */
export function useUnreadChats(appId: string | null) {
  const [unread, setUnread] = useState(0);
  useEffect(() => {
    setUnread(0);
    if (!appId) return;
    let stop = false;
    let hasChat = false;
    const read = () =>
      ownerCall<{ unread: number; chats: number }>('chat_unread', { appId })
        .then((r) => {
          hasChat = r.chats > 0;
          if (!stop) setUnread(Number(r.unread) || 0);
        })
        .catch(() => {});
    const look = () => hasChat && document.visibilityState === 'visible' && read();
    read();
    const timer = setInterval(look, 60_000);
    window.addEventListener('lumen-chats-read', read);
    document.addEventListener('visibilitychange', look);
    return () => {
      stop = true;
      clearInterval(timer);
      window.removeEventListener('lumen-chats-read', read);
      document.removeEventListener('visibilitychange', look);
    };
  }, [appId]);
  return unread;
}

/** A value that settles after the person stops typing. */
export function useSettled<T>(value: T, ms = 350) {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return settled;
}

// ---------------------------------------------------------------- words and numbers

export const myTimeZone = () => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
};

/** "inbox_contact_form" → "Contact form" */
export function prettyName(collection: string) {
  const words = collection.replace(/^(inbox|private|admin)_/, '').replace(/_+/g, ' ').trim();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : collection;
}

export type TableKind = 'shared' | 'private' | 'inbox' | 'admin';
export const tableKind = (c: string): TableKind => (c.startsWith('private_') ? 'private' : c.startsWith('inbox_') ? 'inbox' : c.startsWith('admin_') ? 'admin' : 'shared');

export const num = (n: number) => n.toLocaleString();

/** 12345 → "12.3K" */
export const compact = (n: number) => (n < 10_000 ? n.toLocaleString() : new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 }).format(n));

export function dateTime(iso: string | null | undefined) {
  if (!iso) return '';
  return new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

/** 427 seconds → "07:07" */
export const minutes = (seconds: number) => {
  const s = Math.max(0, Math.round(seconds));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
};

export { minorFactor, money, readPrice } from './money';

/** Turns rows into a CSV file and downloads it. Cells that a spreadsheet would run as a formula are made plain text. */
export function downloadCsv(name: string, header: string[], rows: unknown[][]) {
  const cell = (v: unknown) => {
    let s = v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v);
    if (/^[=+\-@\t\r]/.test(s) && !/^[+-]?\d+([.,]\d+)?$/.test(s)) s = `'${s}`;
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const text = '﻿' + [header, ...rows].map((r) => r.map(cell).join(',')).join('\r\n');
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = `${name.replace(/[^A-Za-z0-9._-]+/g, '-')}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
