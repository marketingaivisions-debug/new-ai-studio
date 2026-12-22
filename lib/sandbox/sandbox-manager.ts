import type { SandboxProvider } from './types';
import { SandboxFactory } from './factory';
import { StudioProvider } from './providers/studio-provider';
import { ownerPreview, rememberOwnerPreview } from '@/lib/preview/store';
import type { SandboxState } from '@/types/sandbox';
import type { ConversationState } from '@/types/conversation';

/**
 * Build sandboxes, one per person.
 *
 * Every signed-in person (keyed by their sign-in user id, see lib/sandbox/owner.ts) has at most one
 * sandbox, together with the state that belongs to it: the files written so far, the file cache the AI
 * reads for edits, and the recent chat history. Starting a new project replaces only that person's own
 * sandbox, and nothing here hands one person's sandbox or state to anyone else.
 *
 * Limits (server settings):
 *  - SANDBOX_MAX_ACTIVE (default 10): sandboxes running at once on this server. When they are all in use,
 *    a new one is refused with a "try again in a few minutes" message; nobody's sandbox is stopped to
 *    make room for someone else's.
 *  - SANDBOX_IDLE_MINUTES (default 30): a sandbox its owner hasn't used for this long is stopped, and that
 *    person's state is forgotten. Cloud sandboxes also end on their provider's own timeout (E2B 30 min,
 *    Vercel 5 min); those are cleared from the list then, so they no longer count against the limit.
 */

export const DEFAULT_MAX_ACTIVE = 10;
export const DEFAULT_IDLE_MINUTES = 30;
// AI Studio's own previews are only files in memory, so many more fit and they can wait much longer
const STUDIO_MAX_ACTIVE = 2000;
const STUDIO_IDLE_MINUTES = 12 * 60;
const usesStudio = () => SandboxFactory.resolveProvider() === 'studio';
const SWEEP_EVERY_MS = 60_000;
/** A running sandbox is only opened again when there is still this much time to work in it */
const REUSE_NEEDS_MS = 10 * 60_000;

function settingFromEnv(name: string, fallback: number): number {
  const n = Number(process.env[name]);
  return Number.isFinite(n) && n >= 1 ? Math.floor(n) : fallback;
}
export const maxActiveSandboxes = () => settingFromEnv('SANDBOX_MAX_ACTIVE', usesStudio() ? STUDIO_MAX_ACTIVE : DEFAULT_MAX_ACTIVE);
const idleMs = () => settingFromEnv('SANDBOX_IDLE_MINUTES', usesStudio() ? STUDIO_IDLE_MINUTES : DEFAULT_IDLE_MINUTES) * 60_000;

/** One person's sandbox and the state that goes with it. Only ever reached through that person's own user id. */
export interface PersonSandbox {
  readonly owner: string;
  provider: SandboxProvider | null;
  sandboxId: string | null;
  sandboxStartedAt: number;
  /** The saved project that is completely in the current sandbox, if any */
  projectId: string | null;
  lastUsed: number;
  /** A new sandbox being prepared for this person; their other requests meanwhile wait for the same one */
  creating: Promise<SandboxProvider> | null;
  /** Files written into the current sandbox */
  existingFiles: Set<string>;
  /** File cache and manifest of the current sandbox, read by the AI for edits */
  sandboxState: SandboxState | null;
  /** Recent chat history of the current project */
  conversationState: ConversationState | null;
  /** Preview errors reported by the browser (report-vite-error) */
  viteErrors: any[];
  viteRestart: { inProgress: boolean; lastAt: number };
}

/** Every sandbox on the server is in use: a new one has to wait until someone's ends. */
export class SandboxLimitError extends Error {
  readonly status = 503;
  readonly reason = 'sandbox_limit';
  constructor(max: number) {
    super(
      `All ${max} build sandboxes on this server are in use right now. Try again in a few minutes, when someone else's has ended.`
    );
    this.name = 'SandboxLimitError';
  }
}

// Kept on globalThis: every route bundle in this server process must see the same people and sandboxes
type Store = { people: Map<string, PersonSandbox>; sweeper: ReturnType<typeof setInterval> | null };
const shared = globalThis as typeof globalThis & { __aiStudioSandboxes?: Store };
const store: Store = (shared.__aiStudioSandboxes ??= { people: new Map(), sweeper: null });

function newPerson(owner: string): PersonSandbox {
  return {
    owner,
    provider: null,
    sandboxId: null,
    sandboxStartedAt: 0,
    projectId: null,
    lastUsed: Date.now(),
    creating: null,
    existingFiles: new Set<string>(),
    sandboxState: null,
    conversationState: null,
    viteErrors: [],
    viteRestart: { inProgress: false, lastAt: 0 },
  };
}

async function stopQuietly(provider: SandboxProvider, owner: string) {
  try {
    await provider.terminate();
  } catch (error) {
    console.error(`[SandboxManager] Could not stop a sandbox of ${owner}:`, error);
  }
}

class SandboxManager {
  /** This person's own record (made on first use); marks them active. */
  person(owner: string): PersonSandbox {
    if (!owner) throw new Error('A sandbox needs an owner');
    let me = store.people.get(owner);
    if (!me) {
      me = newPerson(owner);
      store.people.set(owner, me);
    }
    me.lastUsed = Date.now();
    return me;
  }

  /** This person's running sandbox, or null. Never anyone else's. */
  getProvider(owner: string): SandboxProvider | null {
    const me = store.people.get(owner);
    if (!me?.provider) return null;
    me.lastUsed = Date.now();
    return me.provider;
  }

  /**
   * After the server restarted (or the person was away long enough to be forgotten), hands them back their
   * latest preview, which AI Studio kept on disk. Only ever their own: each preview records its owner.
   */
  async revive(owner: string): Promise<void> {
    if (!owner || !usesStudio()) return;
    const known = store.people.get(owner);
    if (known?.provider || known?.creating) return;
    const rec = await ownerPreview(owner);
    if (!rec) return;
    const me = this.person(owner);
    if (me.provider || me.creating) return;
    const provider = new StudioProvider({});
    const info = provider.attach(rec);
    this.attach(me, provider, info.sandboxId, info.url);
  }

  /** This person's sandbox, waiting for one that is still being prepared for them. */
  async getReadyProvider(owner: string): Promise<SandboxProvider | null> {
    await this.revive(owner).catch(() => {});
    const me = store.people.get(owner);
    if (!me) return null;
    me.lastUsed = Date.now();
    if (me.creating) {
      try {
        return await me.creating;
      } catch {
        return null;
      }
    }
    return me.provider;
  }

  /**
   * A new sandbox for this person, with the Vite app set up. Replaces only their own previous sandbox.
   * Requests from the same person that arrive while it is being prepared get the same sandbox.
   * Throws SandboxLimitError when every sandbox on the server is in use by other people.
   */
  createSandbox(owner: string): Promise<SandboxProvider> {
    const me = this.person(owner);
    if (me.creating) return me.creating;

    const stopping = this.collectExpired(me);
    const busy = Array.from(store.people.values()).filter((p) => p !== me && (p.provider || p.creating)).length;
    if (busy >= maxActiveSandboxes()) {
      for (const s of stopping) void stopQuietly(s.provider, s.owner);
      return Promise.reject(new SandboxLimitError(maxActiveSandboxes()));
    }
    const previous = this.detach(me);
    if (previous) stopping.push({ owner, provider: previous });

    const job = (async () => {
      // Let the old sandboxes go first (frees their preview ports and folders on this computer)
      await Promise.all(stopping.map((s) => stopQuietly(s.provider, s.owner)));
      const provider = SandboxFactory.create();
      if (provider instanceof StudioProvider) provider.owner = owner;
      try {
        const info = await provider.createSandbox();
        await provider.setupViteApp();
        this.attach(me, provider, info.sandboxId, info.url);
        if (provider instanceof StudioProvider) void rememberOwnerPreview(owner, info.sandboxId);
        console.log(`[SandboxManager] Sandbox ${info.sandboxId} ready for ${owner} (${this.activeCount()} running)`);
        return provider;
      } catch (error) {
        await stopQuietly(provider, owner);
        throw error;
      }
    })();
    me.creating = job;
    job.then(
      () => {
        if (me.creating === job) me.creating = null;
      },
      () => {
        if (me.creating === job) me.creating = null;
      }
    );
    return job;
  }

  /**
   * This person's running sandbox when it already holds this saved project (they refreshed the page, or
   * left and came back), so the project opens without preparing a new one. Null when it has too little
   * time left or no longer answers.
   */
  async runningWithProject(owner: string, projectId: string): Promise<SandboxProvider | null> {
    const me = store.people.get(owner);
    const provider = me?.provider;
    if (!me || !provider || me.creating || me.projectId !== projectId) return null;
    const lifetime = provider.maxLifetimeMs();
    if (lifetime !== null && me.sandboxStartedAt + lifetime - Date.now() < REUSE_NEEDS_MS) return null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<string[]>((resolve) => {
      timer = setTimeout(() => resolve([]), 8000);
    });
    const files = await Promise.race([provider.listFiles().catch(() => []), late]);
    clearTimeout(timer);
    if (!files.length || me.provider !== provider) return null;
    me.lastUsed = Date.now();
    return provider;
  }

  /** This person's sandbox: the running one, the one being prepared, or a new one. */
  async ensureSandbox(owner: string): Promise<SandboxProvider> {
    const ready = await this.getReadyProvider(owner);
    return ready ?? this.createSandbox(owner);
  }

  /** Stops this person's sandbox, if they have one. */
  async terminate(owner: string): Promise<boolean> {
    const me = store.people.get(owner);
    if (!me) return false;
    const provider = this.detach(me);
    if (!provider) return false;
    await stopQuietly(provider, owner);
    return true;
  }

  /** Stops sandboxes past their idle time or their provider's own lifetime, and forgets people who left. */
  async sweep(): Promise<void> {
    const stopping = this.collectExpired(null);
    await Promise.all(stopping.map((s) => stopQuietly(s.provider, s.owner)));
  }

  /** Sandboxes running or being prepared on this server. */
  activeCount(): number {
    return Array.from(store.people.values()).filter((p) => p.provider || p.creating).length;
  }

  private attach(me: PersonSandbox, provider: SandboxProvider, sandboxId: string, url: string) {
    me.provider = provider;
    me.sandboxId = sandboxId;
    me.sandboxStartedAt = Date.now();
    me.projectId = null;
    me.lastUsed = Date.now();
    me.existingFiles = new Set<string>();
    me.sandboxState = {
      fileCache: { files: {}, lastSync: Date.now(), sandboxId },
      sandbox: provider,
      sandboxData: { sandboxId, url },
    };
    me.viteErrors = [];
    me.viteRestart = { inProgress: false, lastAt: 0 };
    this.startSweeper();
  }

  /** Takes the sandbox off this person's record (the caller stops it) and drops the state that described it. */
  private detach(me: PersonSandbox): SandboxProvider | null {
    const provider = me.provider;
    me.provider = null;
    me.sandboxId = null;
    me.sandboxStartedAt = 0;
    me.projectId = null;
    me.existingFiles = new Set<string>();
    me.sandboxState = null;
    me.viteErrors = [];
    return provider;
  }

  private collectExpired(keep: PersonSandbox | null) {
    const now = Date.now();
    const stopping: { owner: string; provider: SandboxProvider }[] = [];
    for (const [owner, p] of store.people) {
      if (p === keep || p.creating) continue;
      const idle = now - p.lastUsed > idleMs();
      if (p.provider) {
        const lifetime = p.provider.maxLifetimeMs();
        const ended = lifetime !== null && now - p.sandboxStartedAt > lifetime;
        if (idle || ended) {
          console.log(`[SandboxManager] Stopping the sandbox of ${owner} (${idle ? 'idle' : 'past its provider lifetime'})`);
          const provider = this.detach(p);
          if (provider) stopping.push({ owner, provider });
        }
      }
      if (!p.provider && idle) store.people.delete(owner);
    }
    return stopping;
  }

  private startSweeper() {
    if (store.sweeper) return;
    store.sweeper = setInterval(() => {
      this.sweep().catch((error) => console.error('[SandboxManager] Cleanup failed:', error));
    }, SWEEP_EVERY_MS);
    // Never keeps the server process alive on its own
    store.sweeper.unref?.();
  }
}

export const sandboxManager = new SandboxManager();
