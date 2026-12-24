'use client';

import { useCallback, useEffect, useState } from 'react';
import { authClient } from '@/lib/auth/browser';
import type { AllowedAction, AppFeatures } from './lumen-sdk';

export interface Backend {
  id: string;
  public_key: string;
  name: string;
  created_at: string;
}

export interface BackendInfo {
  backend: Backend;
  collections: { collection: string; records: number }[];
  users: number;
  fileBytes: number;
  actions: (AllowedAction & { hourly_limit: number })[];
  /** The owner paused it: the app can't read or save anything until it is turned on again */
  paused: boolean;
  /** What the app can use right now, for the AI that writes it */
  features: AppFeatures;
}

export interface AppUserRow {
  id: string;
  email: string;
  name: string | null;
  is_admin: boolean;
  created_at: string;
  last_sign_in_at: string | null;
}

export interface Toolkit {
  slug: string;
  name: string;
  logo: string | null;
  description: string;
  tools: number | null;
  /** What kind of app it is, to know which plans include it */
  categories?: string[];
  ready: boolean;
}

export interface Connection {
  toolkit: string;
  status: string;
  updated_at: string;
}

export interface ToolInfo {
  slug: string;
  name: string;
  description: string;
  inputs: any;
}

export class BackendError extends Error {
  constructor(message: string, public code?: string, public status?: number) {
    super(message);
  }
}

/** Calls the lumen-app function as the signed-in Lumen user (owner actions). */
export async function ownerCall<T = any>(action: string, payload: Record<string, unknown> = {}): Promise<T> {
  const sb = authClient();
  if (!sb) throw new BackendError('Sign-in is off, so Studio Cloud is unavailable.');
  const { data, error } = await sb.functions.invoke('lumen-app', { body: { action: `owner.${action}`, ...payload } });
  if (error) {
    let message = error.message;
    let code: string | undefined;
    let status: number | undefined;
    const ctx = (error as any).context;
    if (ctx && typeof ctx.json === 'function') {
      status = ctx.status;
      const body = await ctx.json().catch(() => null);
      if (body?.error) message = body.error;
      code = body?.code;
    }
    throw new BackendError(message, code, status);
  }
  return data as T;
}

export function notifyBackendChanged() {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event('lumen-backend-change'));
}

/**
 * Writes the Lumen Cloud library and the visits and chat script into the builder's sandbox. An app
 * with its own database only gets the script.
 */
export async function writeSdkToSandbox(key: string, scriptOnly = false) {
  const res = await fetch('/api/cloud/lumen-sdk', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ key, scriptOnly }),
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new BackendError(body?.error || `Could not add the backend library (${res.status})`);
  }
}

export async function createBackend(name: string) {
  const { backend } = await ownerCall<{ backend: Backend }>('create_backend', { name });
  notifyBackendChanged();
  return backend;
}

export async function linkProjectBackend(projectId: string, backendId: string) {
  const sb = authClient();
  if (!sb) return;
  const { error } = await sb.from('projects').update({ backend_id: backendId }).eq('id', projectId);
  if (error) throw new BackendError(error.message);
}

/** The backend's summary, kept fresh when anything changes it. */
export function useBackendInfo(appId: string | null | undefined) {
  const [info, setInfo] = useState<BackendInfo | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const reload = useCallback(async () => {
    if (!appId) {
      setInfo(null);
      return null;
    }
    setLoading(true);
    try {
      const next = await ownerCall<BackendInfo>('backend', { appId });
      setInfo(next);
      setError('');
      return next;
    } catch (e) {
      setError((e as Error).message);
      return null;
    } finally {
      setLoading(false);
    }
  }, [appId]);

  useEffect(() => {
    reload();
    const on = () => reload();
    window.addEventListener('lumen-backend-change', on);
    return () => window.removeEventListener('lumen-backend-change', on);
  }, [reload]);

  return { info, error, loading, reload };
}

/** Whether the administrator added the Composio key (asked once per page load). */
let composioStatus: Promise<boolean> | null = null;
export function useComposioReady() {
  const [ready, setReady] = useState<boolean | undefined>(undefined);
  useEffect(() => {
    if (!composioStatus) composioStatus = ownerCall<{ composio: boolean }>('status').then((s) => !!s.composio).catch(() => false);
    composioStatus.then(setReady);
  }, []);
  return ready;
}

export const formatBytes = (n: number) =>
  n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${(n / 1024).toFixed(0)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`;
