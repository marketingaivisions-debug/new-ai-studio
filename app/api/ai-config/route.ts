import { NextResponse } from 'next/server';
import { appConfig } from '@/config/app.config';
import { apiProvidersStatus } from '@/lib/ai/api-provider-server';
import { SandboxFactory } from '@/lib/sandbox/factory';

export const dynamic = 'force-dynamic';

const isSet = (v?: string) => !!v && !v.startsWith('your_') && v !== 'auto_generated_by_vercel_env_pull';

/**
 * Read-only status for the Cloud and AI panels. Reports which services the
 * server is configured for (true/false only; never returns key values).
 */
export async function GET() {
  const sandboxProvider = SandboxFactory.resolveProvider();

  return NextResponse.json({
    ai: {
      defaultModel: appConfig.ai.defaultModel,
      models: appConfig.ai.availableModels.map((id) => ({
        id,
        name: appConfig.ai.modelDisplayNames[id] || id,
        provider: id.split('/')[0],
      })),
      providers: {
        anthropic: isSet(process.env.ANTHROPIC_API_KEY),
        aiGateway: isSet(process.env.AI_GATEWAY_API_KEY),
        openai: isSet(process.env.OPENAI_API_KEY),
        google: isSet(process.env.GEMINI_API_KEY),
        groq: isSet(process.env.GROQ_API_KEY),
        morph: isSet(process.env.MORPH_API_KEY),
      },
      // OpenAI-compatible providers (lib/ai/api-providers.ts), by id: set up or not
      apiProviders: apiProvidersStatus(),
    },
    cloud: {
      sandboxProvider,
      sandboxConfigured: SandboxFactory.isProviderAvailable(sandboxProvider),
      sandboxTimeoutMinutes:
        sandboxProvider === 'e2b' ? appConfig.e2b.timeoutMinutes : appConfig.vercelSandbox.timeoutMinutes,
      webScraping: isSet(process.env.FIRECRAWL_API_KEY),
    },
  });
}
