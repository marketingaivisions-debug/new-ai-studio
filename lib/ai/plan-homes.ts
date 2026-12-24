/**
 * Where each person's AI plan sign-in lives when AI plans connect inside AI Studio on this server
 * (AI_STUDIO_PLAN_SIGN_IN=server). This is how OpenMausBot hosts the official AI program for a team:
 * every person gets a private folder, the unmodified program keeps that person's own sign-in there,
 * and only that person's builds run with it. AI Studio never reads the sign-in itself.
 *
 * Without the setting, an AI plan only works on the person's own computer, with the program's own
 * sign-in there (see subscriptionsAllowed in subscription-engines.ts).
 *
 * Anthropic's rules for running the program in a product (code.claude.com/docs/en/legal-and-compliance):
 * the program must be the published one, unmodified, with none of its sign-in methods removed; each
 * person signs in with their own account and their usage is billed to them; one plan is never used
 * for someone else. The server owner must also accept Anthropic's Commercial Terms.
 */
import { brand } from '@/config/brand';
import { createHash } from 'crypto';
import { promises as fs } from 'fs';
import os from 'os';
import path from 'path';

export type PlanMode = 'server' | 'computer';

/**
 * AI plans connect inside AI Studio, each in its owner's private folder on this server. Not on Vercel
 * (nothing stays between requests), and not on macOS, where the program keeps sign-ins in the Mac's
 * keychain rather than in each person's folder.
 */
export function plansOnServer(): boolean {
  return (
    (process.env.AI_STUDIO_PLAN_SIGN_IN || '').trim().toLowerCase() === 'server' &&
    !process.env.VERCEL &&
    process.platform !== 'darwin'
  );
}

export function planMode(): PlanMode {
  return plansOnServer() ? 'server' : 'computer';
}

/** Whether a lasting folder was chosen. Without one (a Railway volume), sign-ins end when the server restarts or redeploys. */
export function planDataDirSet(): boolean {
  return !!(process.env.AI_STUDIO_DATA_DIR || '').trim();
}

export function planDataRoot(): string {
  const configured = (process.env.AI_STUDIO_DATA_DIR || '').trim();
  return path.resolve(configured || path.join(os.homedir(), '.ai-studio'));
}

const PLANS = 'ai-plans';
const USER_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const isUserId = (value: unknown): value is string => typeof value === 'string' && USER_ID.test(value);

/** One folder per AI Studio account. The name is a hash, so a folder listing shows no ids or emails. */
export function planHomeFor(userId: string): string {
  if (!isUserId(userId)) throw new Error(`Unknown ${brand.shortName} account.`);
  const key = createHash('sha256').update(`ai-studio-plan:${userId.toLowerCase()}`).digest('hex').slice(0, 32);
  return path.join(planDataRoot(), PLANS, key);
}

/** True only for a person's own folder, so nothing here can sign out or delete this computer's own sign-in. */
export function isPlanHome(home: string): boolean {
  const resolved = path.resolve(home);
  return path.dirname(resolved) === path.join(planDataRoot(), PLANS) && /^[0-9a-f]{32}$/.test(path.basename(resolved));
}

/** The program keeps its sign-in and settings here. */
export function planConfigDir(home: string): string {
  return path.join(home, '.claude');
}

export async function ensurePlanHome(home: string): Promise<void> {
  if (!isPlanHome(home)) throw new Error('Not an AI plan folder.');
  // Readable only by the server's own user
  await fs.mkdir(planConfigDir(home), { recursive: true, mode: 0o700 });
}

/** Deletes everything the program kept for this person, their sign-in included. */
export async function removePlanHome(home: string): Promise<void> {
  if (!isPlanHome(home)) throw new Error('Not an AI plan folder.');
  await fs.rm(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
