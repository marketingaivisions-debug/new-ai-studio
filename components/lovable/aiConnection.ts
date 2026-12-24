'use client';

import { getStoredAnthropicKey, getStoredProviderKeys } from '@/lib/ai/client-keys';
import { FREE_MODEL_ID } from '@/lib/ai/free-ai';
import { COMPANY_MODEL_ID } from '@/lib/ai/company-ai';
import { authClient } from '@/lib/auth/browser';
import { aiRpc } from '@/lib/auth/visit';
import { loadCompanyAi, loadFreeAi, modelAllowed, planAiOnly, rememberModel, workspaceAiReady, type AiAccessInfo } from './useAiConfig';

/**
 * Whether the signed-in person has an AI to build with, for the connect step customers must finish before they
 * can use AI Studio (ConnectAiGate.tsx). The server refuses to build without one whatever this says
 * (checkAiAccess in lib/auth/server.ts); this decides what people see.
 */

/** An AI was disconnected: the connect step looks again */
export const AI_CONNECTION_EVENT = 'lumen:ai-connection-changed';
export const aiConnectionChanged = () => window.dispatchEvent(new Event(AI_CONNECTION_EVENT));

/** The model to build with changed outside the page showing it: the home page and the builder follow */
const MODEL_PICKED_EVENT = 'lumen:model-picked';
export function switchModel(model: string) {
  rememberModel(model);
  window.dispatchEvent(new CustomEvent(MODEL_PICKED_EVENT, { detail: model }));
}
export function onModelPicked(cb: (model: string) => void) {
  const listener = (e: Event) => cb((e as CustomEvent<string>).detail);
  window.addEventListener(MODEL_PICKED_EVENT, listener);
  return () => window.removeEventListener(MODEL_PICKED_EVENT, listener);
}

/** Something else signed an AI account in or out: cards showing it look again */
export function onAiConnectionChanged(cb: () => void) {
  window.addEventListener(AI_CONNECTION_EVENT, cb);
  return () => window.removeEventListener(AI_CONNECTION_EVENT, cb);
}

/** The AI accounts people sign in to themselves: their AI plan, ChatGPT (Codex) and Google (Antigravity) */
export type PlanKind = 'plan' | 'chatgpt' | 'google';

/**
 * "Switch account" from outside an account's card (the Currently using box, or the chat when a limit is reached):
 * the card comes into view when it's ready, and with startSignIn it opens its sign-in for another account.
 */
const PLAN_SWITCH_EVENT = 'lumen:plan-switch';
const switchWanted: Partial<Record<PlanKind, { startSignIn: boolean }>> = {};
export function askToSwitchPlan(kind: PlanKind, startSignIn = false) {
  switchWanted[kind] = { startSignIn };
  window.dispatchEvent(new Event(PLAN_SWITCH_EVENT));
}
export function onPlanSwitch(kind: PlanKind, cb: (startSignIn: boolean) => void) {
  const look = () => {
    const wanted = switchWanted[kind];
    if (!wanted) return;
    delete switchWanted[kind];
    cb(wanted.startSignIn);
  };
  look();
  window.addEventListener(PLAN_SWITCH_EVENT, look);
  return () => window.removeEventListener(PLAN_SWITCH_EVENT, look);
}

/** "Use a different Google account" from the chat: the Antigravity card comes into view */
export const askToSwitchGoogle = () => askToSwitchPlan('google');

export type ConnectOption = 'company' | 'plan' | 'chatgpt' | 'google' | 'key' | 'free';

export interface Connection {
  /** null: couldn't be checked, so nobody is kept out over it */
  connected: boolean | null;
  /** The ways to connect that work here, for this person */
  options: ConnectOption[];
  /** AI plans connect on the computer that runs AI Studio, not inside it */
  onComputer: boolean;
}

/** One way to connect: usable here, and connected or not (null: it couldn't be checked) */
interface Found {
  option: ConnectOption;
  usable: boolean;
  connected: boolean | null;
  onComputer?: boolean;
}

async function getJson(url: string): Promise<{ status: number; data: any } | null> {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetch(url, { cache: 'no-store' });
      if (res.status < 500) return { status: res.status, data: await res.json().catch(() => null) };
    } catch {
      /* tried once more below */
    }
    if (!attempt) await new Promise((r) => setTimeout(r, 1200));
  }
  return null;
}

async function planFound(): Promise<Found> {
  const r = await getJson('/api/ai-subscriptions');
  if (!r || r.status !== 200 || !r.data) return { option: 'plan', usable: true, connected: null };
  const d = r.data;
  if (!d.allowed) return { option: 'plan', usable: false, connected: false };
  const onComputer = d.mode !== 'server';
  const s = d.claudeCode;
  let connected: boolean | null = s?.installed ? (s.signedIn ?? null) : false;
  if (connected) {
    // An AI account belongs to one person: one that is already somebody else's doesn't count
    const sb = authClient();
    const check = sb && (await aiRpc(sb, 'verify_ai_account', { p_email: s.account?.email ?? null }).catch(() => null));
    if ((check?.data as { verdict?: string } | null)?.verdict === 'taken') connected = false;
  }
  // On this computer, Codex is signed in next to the plan
  if (!connected && onComputer && d.codex?.installed && d.codex.signedIn) connected = true;
  return { option: 'plan', usable: onComputer || !!s?.installed, connected, onComputer };
}

async function accountFound(option: 'chatgpt' | 'google', url: string): Promise<Found> {
  const r = await getJson(url);
  if (!r) return { option, usable: true, connected: null };
  if (r.status !== 200 || !r.data?.success) return { option, usable: false, connected: false };
  return { option, usable: !!r.data.installed, connected: !!r.data.connected };
}

const freeKey = (uid: string) => `lumen.freeChosen.${uid}`;
export function chooseFree(uid: string) {
  try {
    localStorage.setItem(freeKey(uid), '1');
  } catch {}
}
function freeChosen(uid: string) {
  try {
    return localStorage.getItem(freeKey(uid)) === '1';
  } catch {
    return false;
  }
}

async function freeFound(access: AiAccessInfo, uid: string): Promise<Found> {
  const free = await loadFreeAi(true);
  const usable = !!free?.available && modelAllowed(access, FREE_MODEL_ID);
  return { option: 'free', usable, connected: usable && freeChosen(uid) };
}

const companyKey = (uid: string) => `lumen.companyChosen.${uid}`;
export function chooseCompany(uid: string) {
  try {
    localStorage.setItem(companyKey(uid), '1');
  } catch {}
}

/**
 * Company AI (the company's own key) when an admin turned it on: connected once the person picked it, here or on
 * another device (then they have used it this month)
 */
async function companyFound(access: AiAccessInfo, uid: string): Promise<Found> {
  const company = await loadCompanyAi(true);
  const usable = !!company?.available && modelAllowed(access, COMPANY_MODEL_ID);
  let chosen = !!company && company.usedMonth + company.usedWindow > 0;
  try {
    chosen ||= localStorage.getItem(companyKey(uid)) === '1';
  } catch {}
  return { option: 'company', usable, connected: usable && chosen };
}

/** The person's own API key is saved in this browser */
export const hasOwnKey = () => !!getStoredAnthropicKey() || Object.keys(getStoredProviderKeys()).length > 0;

const ORDER: ConnectOption[] = ['company', 'plan', 'chatgpt', 'google', 'key', 'free'];

/** Looks at every way to connect at once, and answers as soon as one of them is connected */
export function findConnection(access: AiAccessInfo, uid: string): Promise<Connection> {
  const ready: Connection = { connected: true, options: [], onComputer: false };
  // Their plan comes with AI STUDIO's own models only: there is nothing to connect
  if (planAiOnly(access)) return Promise.resolve(ready);
  // Their own key, or the workspace AI key an admin gave them
  if (hasOwnKey() || workspaceAiReady(access)) return Promise.resolve(ready);

  return new Promise((resolve) => {
    const looks = [planFound(), freeFound(access, uid), companyFound(access, uid)];
    if (modelAllowed(access, 'codex/default')) looks.push(accountFound('chatgpt', '/api/codex-plan'));
    if (modelAllowed(access, 'antigravity/default')) looks.push(accountFound('google', '/api/antigravity-plan'));
    for (const look of looks) void look.then((f) => f.connected && resolve(ready));
    void Promise.all(looks).then((all) => {
      const usable = new Set<ConnectOption>(['key', ...all.filter((f) => f.usable).map((f) => f.option)]);
      resolve({
        connected: all.some((f) => f.connected) ? true : all.some((f) => f.connected === null) ? null : false,
        options: ORDER.filter((o) => usable.has(o)),
        onComputer: all.some((f) => f.onComputer),
      });
    });
  });
}

// What was found last time, so people who are connected go straight in and nothing flashes up
const READY_KEY = 'lumen.aiReady';
export const READY_FOR_MS = 10 * 60_000;

export function rememberReady(uid: string, ready: boolean) {
  try {
    if (ready) localStorage.setItem(READY_KEY, JSON.stringify({ uid, at: Date.now() }));
    else localStorage.removeItem(READY_KEY);
  } catch {}
}

/** When this person was last seen connected (ms), or null */
export function lastReady(uid: string): number | null {
  try {
    const r = JSON.parse(localStorage.getItem(READY_KEY) || 'null');
    return r?.uid === uid && typeof r.at === 'number' ? r.at : null;
  } catch {
    return null;
  }
}
