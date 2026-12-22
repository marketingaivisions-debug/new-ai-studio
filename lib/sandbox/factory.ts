import { SandboxProvider, SandboxProviderConfig } from './types';
import { StudioProvider } from './providers/studio-provider';
import { VercelProvider } from './providers/vercel-provider';
import { LocalProvider } from './providers/local-provider';

const isSet = (v?: string) => !!v && !v.startsWith('your_') && v !== 'auto_generated_by_vercel_env_pull';

export class SandboxFactory {
  /**
   * Which preview to use. AI Studio's own preview ("studio") is the default everywhere: it needs no outside
   * account and no program per person. SANDBOX_PROVIDER=vercel or =local picks one of the older kinds; the
   * old "e2b" setting is read as "studio", since E2B is no longer used.
   */
  static resolveProvider(): string {
    const explicit = process.env.SANDBOX_PROVIDER?.trim().toLowerCase();
    if (explicit === 'vercel' || explicit === 'local') return explicit;
    return 'studio';
  }

  static create(provider?: string, config?: SandboxProviderConfig): SandboxProvider {
    const selectedProvider = (provider || SandboxFactory.resolveProvider()).toLowerCase();

    switch (selectedProvider) {
      case 'studio':
      case 'e2b':
        return new StudioProvider(config || {});

      case 'vercel':
        return new VercelProvider(config || {});

      case 'local':
        return new LocalProvider(config || {});

      default:
        throw new Error(`Unknown preview kind: ${selectedProvider}. Supported: studio, vercel, local`);
    }
  }

  static getAvailableProviders(): string[] {
    return ['studio', 'vercel', 'local'];
  }

  static isProviderAvailable(provider: string): boolean {
    switch (provider.toLowerCase()) {
      case 'studio':
        return true;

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
