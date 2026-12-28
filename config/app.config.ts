// Application Configuration
// This file contains all configurable settings for the application

import { apiModelDisplayName, isApiModelId, parseApiModelId } from '@/lib/ai/api-providers';
import { OTHER_PROVIDERS_ON } from '@/lib/ai/provider-policy';
import { isFreeModel, FREE_MODEL_NAME } from '@/lib/ai/free-ai';
import { COMPANY_AI_NAME, COMPANY_MODEL_ID, COMPANY_PRO_MODEL_ID, companyModelName, isCompanyModel } from '@/lib/ai/company-ai';
import { brandedStudioName } from '@/lib/ai/brand';

/**
 * Every current model AI Studio can build with. `id` is the exact API model id (keep it in step
 * with the provider's model list); `name` is what people see. Each model is offered two ways:
 *   "anthropic/<id>"   - billed to an API key
 *   "claude-code/<id>" - the person's own AI plan, through the program signed in on their computer
 * Left out on purpose: models limited to verified organizations, and deprecated models.
 */
export interface StudioModel {
  id: string;
  name: string;
  blurb: string;
  /** Shown first; the rest sit under "Earlier versions" */
  latest?: boolean;
}

export const STUDIO_MODELS: StudioModel[] = [
  { id: 'claude-fable-5-2', name: 'Fable 5.2', blurb: 'Most capable. Slower, costs more', latest: true },
  { id: 'claude-opus-5-5', name: 'Opus 5.5', blurb: 'Best for most builds', latest: true },
  { id: 'claude-sonnet-5-5', name: 'Sonnet 5.5', blurb: 'Fast and capable', latest: true },
  { id: 'claude-haiku-5-5', name: 'Haiku 5.5', blurb: 'Fastest, for quick edits', latest: true },
  { id: 'claude-fable-5-1', name: 'Fable 5.1', blurb: 'Previous Fable' },
  { id: 'claude-fable-5', name: 'Fable 5', blurb: 'Earlier Fable' },
  { id: 'claude-opus-5', name: 'Opus 5', blurb: 'Previous Opus' },
  { id: 'claude-opus-4-8', name: 'Opus 4.8', blurb: 'Opus 4 series' },
  { id: 'claude-opus-4-7', name: 'Opus 4.7', blurb: 'Opus 4 series' },
  { id: 'claude-opus-4-6', name: 'Opus 4.6', blurb: 'Opus 4 series' },
  { id: 'claude-sonnet-5', name: 'Sonnet 5', blurb: 'Previous Sonnet' },
  { id: 'claude-sonnet-4-6', name: 'Sonnet 4.6', blurb: 'Sonnet 4 series' },
  { id: 'claude-haiku-4-5', name: 'Haiku 4.5', blurb: 'Previous Haiku' },
];

/** The model new projects start with. */
export const DEFAULT_STUDIO_MODEL = 'claude-opus-5-5';

/**
 * Models from other providers, offered under "Other" (each billed to its own key or plan). Empty while
 * AI Studio is Claude only, the default (lib/ai/provider-policy.ts).
 */
export const OTHER_MODELS: { id: string; note: string }[] = !OTHER_PROVIDERS_ON ? [] : [
  { id: 'codex/default', note: 'Your ChatGPT plan' },
  { id: 'openai/gpt-5', note: 'OpenAI key' },
  { id: 'google/gemini-3-pro-preview', note: 'Google key' },
  { id: 'moonshotai/kimi-k2-instruct-0905', note: 'Groq key' },
];

/** Ids used before every version was listed; kept so old links and saved choices still work. */
const LEGACY_MODEL_IDS: Record<string, string> = {
  'claude-code/opus': 'claude-code/claude-opus-5-5',
  'claude-code/sonnet': 'claude-code/claude-sonnet-5-5',
  'claude-code/haiku': 'claude-code/claude-haiku-5-5',
  'claude-code/fable': 'claude-code/claude-fable-5-2',
};

/** The studio model behind "anthropic/<id>" or "claude-code/<id>", if it is one. */
export function studioModel(modelId: string): StudioModel | undefined {
  // Another provider's model ("api:custom/claude-opus-5-5"), even when its name matches one of ours
  if (isApiModelId(modelId)) return undefined;
  const id = modelId.slice(modelId.indexOf('/') + 1);
  return STUDIO_MODELS.find((m) => m.id === id);
}

export const appConfig = {
  // Vercel Sandbox Configuration
  vercelSandbox: {
    // Sandbox timeout in minutes
    timeoutMinutes: 15,

    // Convert to milliseconds for Vercel Sandbox API
    get timeoutMs() {
      return this.timeoutMinutes * 60 * 1000;
    },

    // Development server port (Vercel Sandbox typically uses 3000 for Next.js/React)
    devPort: 3000,

    // Time to wait for dev server to be ready (in milliseconds)
    devServerStartupDelay: 7000,

    // Time to wait for CSS rebuild (in milliseconds)
    cssRebuildDelay: 2000,

    // Working directory in sandbox
    workingDirectory: '/app',

    // Default runtime for sandbox
    runtime: 'node22' // Available: node22, python3.13, v0-next-shadcn, cua-ubuntu-xfce
  },

  // E2B Sandbox Configuration
  e2b: {
    // Sandbox timeout in minutes
    timeoutMinutes: 30,

    // Convert to milliseconds for E2B API
    get timeoutMs() {
      return this.timeoutMinutes * 60 * 1000;
    },

    // Development server port (E2B uses 5173 for Vite)
    vitePort: 5173,

    // Time to wait for Vite dev server to be ready (in milliseconds)
    viteStartupDelay: 10000,

    // Working directory in sandbox
    workingDirectory: '/home/user/app',
  },
  
  // AI Model Configuration
  ai: {
    // Default AI model (see STUDIO_MODELS above)
    defaultModel: `anthropic/${DEFAULT_STUDIO_MODEL}`,

    // Available models: every studio model with an API key, then with the person's own plan
    // (only when AI Studio runs on their computer; see lib/ai/subscription-engines.ts), then other providers
    availableModels: [
      ...STUDIO_MODELS.map((m) => `anthropic/${m.id}`),
      ...STUDIO_MODELS.map((m) => `claude-code/${m.id}`),
      'codex/default',
      'antigravity/default',
      'openai/gpt-5',
      'moonshotai/kimi-k2-instruct-0905',
      'google/gemini-3-pro-preview'
    ],

    // Model display names
    modelDisplayNames: {
      // On the workspace's key: AI Studio's own names (lib/ai/brand.ts); admins see the real ones in admin pages
      ...Object.fromEntries(STUDIO_MODELS.map((m) => [`anthropic/${m.id}`, brandedStudioName(m.id, !!m.latest)])),
      ...Object.fromEntries(STUDIO_MODELS.map((m) => [`claude-code/${m.id}`, `${m.name} (your plan)`])),
      ...Object.fromEntries(Object.entries(LEGACY_MODEL_IDS).map(([old, now]) => [old, `${studioModel(now)?.name} (your plan)`])),
      'codex/default': 'Codex (your ChatGPT plan)',
      'antigravity/default': 'Antigravity (your Google account)',
      'openai/gpt-5': 'GPT-5',
      'moonshotai/kimi-k2-instruct-0905': 'Kimi K2 (Groq)',
      'google/gemini-3-pro-preview': 'Gemini 3 Pro (Preview)'
    } as Record<string, string>,

    // Claude models think before answering, so give them room to finish whole files.
    // (Newer Claude models reject `temperature`, so it is never sent to them.)
    claudeMaxOutputTokens: 64000,
    
    // Model API configuration
    modelApiConfig: {
      'moonshotai/kimi-k2-instruct-0905': {
        provider: 'groq',
        model: 'moonshotai/kimi-k2-instruct-0905'
      }
    },
    
    // Temperature settings for non-reasoning models
    defaultTemperature: 0.7,
    
    // Max tokens for code generation
    maxTokens: 8000,
    
    // Max tokens for truncation recovery
    truncationRecoveryMaxTokens: 4000,
  },
  
  // Code Application Configuration
  codeApplication: {
    // Delay after applying code before refreshing iframe (milliseconds)
    defaultRefreshDelay: 2000,
    
    // Delay when packages are installed (milliseconds)
    packageInstallRefreshDelay: 5000,
    
    // Enable/disable automatic truncation recovery
    enableTruncationRecovery: false, // Disabled - too many false positives
    
    // Maximum number of truncation recovery attempts per file
    maxTruncationRecoveryAttempts: 1,
  },
  
  // UI Configuration
  ui: {
    // Show/hide certain UI elements
    showModelSelector: true,
    showStatusIndicator: true,
    
    // Animation durations (milliseconds)
    animationDuration: 200,
    
    // Toast notification duration (milliseconds)
    toastDuration: 3000,
    
    // Maximum chat messages to keep in memory
    maxChatMessages: 100,
    
    // Maximum recent messages to send as context
    maxRecentMessagesContext: 20,
  },
  
  // Development Configuration
  dev: {
    // Enable debug logging
    enableDebugLogging: true,
    
    // Enable performance monitoring
    enablePerformanceMonitoring: false,
    
    // Log API responses
    logApiResponses: true,
  },
  
  // Package Installation Configuration
  packages: {
    // Use --legacy-peer-deps flag for npm install
    useLegacyPeerDeps: true,
    
    // Package installation timeout (milliseconds)
    installTimeout: 60000,
    
    // Auto-restart Vite after package installation
    autoRestartVite: true,
  },
  
  // File Management Configuration
  files: {
    // Excluded file patterns (files to ignore)
    excludePatterns: [
      'node_modules/**',
      '.git/**',
      '.next/**',
      'dist/**',
      'build/**',
      '*.log',
      '.DS_Store'
    ],
    
    // Maximum file size to read (bytes)
    maxFileSize: 1024 * 1024, // 1MB
    
    // File extensions to treat as text
    textFileExtensions: [
      '.js', '.jsx', '.ts', '.tsx',
      '.css', '.scss', '.sass',
      '.html', '.xml', '.svg',
      '.json', '.yml', '.yaml',
      '.md', '.txt', '.env',
      '.gitignore', '.dockerignore'
    ],
  },
  
  // API Endpoints Configuration (for external services)
  api: {
    // Retry configuration
    maxRetries: 3,
    retryDelay: 1000, // milliseconds
    
    // Request timeout (milliseconds)
    requestTimeout: 30000,
  }
};

/** A model id AI Studio can run (old ids are upgraded), or null if it isn't one. */
export function normalizeModel(modelId: string | null | undefined): string | null {
  if (!modelId) return null;
  // A model of one of the OpenAI-compatible providers ("api:<provider>/<model>", lib/ai/api-providers.ts).
  // Kept even while the site offers Claude only: a person may have added their own key for that provider
  // (More, AI). Whether they may use it (their own key, or the server's with other providers on) is checked
  // on the server before the model is used (checkAiAccess and providerAllowed).
  if (isApiModelId(modelId)) return parseApiModelId(modelId) ? modelId : null;
  // Free AI (lib/ai/free-ai.ts): whether it's open to this person is checked with the database
  if (isFreeModel(modelId)) return modelId;
  // Company AI (lib/ai/company-ai.ts): the same
  if (isCompanyModel(modelId)) return modelId === COMPANY_PRO_MODEL_ID ? modelId : COMPANY_MODEL_ID;
  // Claude only (the default): a saved or linked choice of another provider falls back to Claude
  if (!OTHER_PROVIDERS_ON && !/^(anthropic|claude-code|codex|antigravity)\//.test(LEGACY_MODEL_IDS[modelId] || modelId)) return null;
  const id = LEGACY_MODEL_IDS[modelId] || modelId;
  return appConfig.ai.availableModels.includes(id) ? id : null;
}

/**
 * The name admins turn a model on or off by, per role (app_settings.blocked_models): the model
 * itself for studio models, whether paid by the person's own plan or an API key
 * ("claude-fable-5-2"), else the full id ("openai/gpt-5").
 */
export function modelAccessKey(modelId: string): string {
  // One AI under two names: turned on or off together
  if (isCompanyModel(modelId)) return COMPANY_MODEL_ID;
  const id = normalizeModel(modelId) || modelId;
  const slash = id.indexOf('/');
  const source = slash > 0 ? id.slice(0, slash) : '';
  return source === 'claude-code' || source === 'anthropic' ? id.slice(slash + 1) : id;
}

/** A readable name for a model access key: "Fable 5.2", "GPT-5". */
export function modelAccessName(key: string): string {
  if (isFreeModel(key)) return FREE_MODEL_NAME;
  if (isCompanyModel(key)) return COMPANY_AI_NAME;
  return STUDIO_MODELS.find((m) => m.id === key)?.name || appConfig.ai.modelDisplayNames[key] || apiModelDisplayName(key) || key;
}

/** The name people see for a model id: "Opus 5.5", "GPT-5", "anthropic/claude-sonnet-4.5 (OpenRouter)". */
export function modelDisplayName(modelId: string): string {
  if (isFreeModel(modelId)) return FREE_MODEL_NAME;
  if (isCompanyModel(modelId)) return companyModelName(modelId);
  return appConfig.ai.modelDisplayNames[modelId] || apiModelDisplayName(modelId) || modelId;
}

// Type-safe config getter
export function getConfig<K extends keyof typeof appConfig>(key: K): typeof appConfig[K] {
  return appConfig[key];
}

// Helper to get nested config values
export function getConfigValue(path: string): any {
  return path.split('.').reduce((obj, key) => obj?.[key], appConfig as any);
}

export default appConfig;