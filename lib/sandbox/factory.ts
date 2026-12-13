import { SandboxProvider, SandboxProviderConfig } from './types';
import { E2BProvider } from './providers/e2b-provider';
import { VercelProvider } from './providers/vercel-provider';
import { LocalProvider } from './providers/local-provider';

const isSet = (v?: string) => !!v && !v.startsWith('your_') && v !== 'auto_generated_by_vercel_env_pull';

export class SandboxFactory {
  /**
   * Which provider to use: SANDBOX_PROVIDER if set; otherwise whichever cloud provider
   * has credentials; otherwise the local sandbox (only when not running on Vercel,
   * where there is no persistent machine to run it on).
   */
  static resolveProvider(): string {
    const explicit = process.env.SANDBOX_PROVIDER?.trim().toLowerCase();
    if (explicit) return explicit;
    if (isSet(process.env.E2B_API_KEY)) return 'e2b';
    if (isSet(process.env.VERCEL_OIDC_TOKEN) || isSet(process.env.VERCEL_TOKEN)) return 'vercel';
    return process.env.VERCEL ? 'vercel' : 'local';
  }

  static create(provider?: string, config?: SandboxProviderConfig): SandboxProvider {
    const selectedProvider = provider || SandboxFactory.resolveProvider();

    switch (selectedProvider.toLowerCase()) {
      case 'e2b':
        return new E2BProvider(config || {});

      case 'vercel':
        return new VercelProvider(config || {});

      case 'local':
        return new LocalProvider(config || {});

      default:
        throw new Error(`Unknown sandbox provider: ${selectedProvider}. Supported providers: e2b, vercel, local`);
    }
  }

  static getAvailableProviders(): string[] {
    return ['e2b', 'vercel', 'local'];
  }

  static isProviderAvailable(provider: string): boolean {
    switch (provider.toLowerCase()) {
      case 'e2b':
        return isSet(process.env.E2B_API_KEY);

      case 'vercel':
        // Vercel can use OIDC (automatic) or PAT
        return isSet(process.env.VERCEL_OIDC_TOKEN) ||
               (isSet(process.env.VERCEL_TOKEN) && !!process.env.VERCEL_TEAM_ID && !!process.env.VERCEL_PROJECT_ID);

      case 'local':
        return !process.env.VERCEL;

      default:
        return false;
    }
  }
}
