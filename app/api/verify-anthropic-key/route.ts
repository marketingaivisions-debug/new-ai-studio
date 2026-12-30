import { NextRequest, NextResponse } from 'next/server';
import Anthropic from '@anthropic-ai/sdk';
import { appConfig } from '@/config/app.config';
import { describeAnthropicError } from '@/lib/ai/anthropic-errors';
import { getUserAnthropicKey } from '@/lib/ai/request-keys';

export const dynamic = 'force-dynamic';

/**
 * Checks a user-supplied Anthropic API key by listing models (costs no tokens).
 * The key arrives in the x-user-anthropic-key header and is not stored or logged.
 */
export async function POST(request: NextRequest) {
  const apiKey = getUserAnthropicKey(request);
  if (!apiKey) {
    return NextResponse.json({ valid: false, error: 'No API key provided' }, { status: 400 });
  }

  try {
    const client = new Anthropic({ apiKey, baseURL: process.env.ANTHROPIC_BASE_URL?.replace(/\/v1\/?$/, '') || undefined, maxRetries: 0, timeout: 20_000 });
    const page = await client.models.list({ limit: 100 });
    const models = page.data.map((m) => m.id);
    // An account without credit can list models too, and then every build fails: a one-word answer from the smallest
    // model tells (a small part of a cent)
    const small = models.find((id) => /haiku/.test(id)) ?? models[0] ?? appConfig.ai.defaultModel.replace('anthropic/', '');
    try {
      await client.messages.create({ model: small, max_tokens: 16, messages: [{ role: 'user', content: 'Reply with the word OK.' }] });
    } catch (error) {
      // Busy or slow for a moment says nothing about the key
      const status = error instanceof Anthropic.APIError ? error.status : undefined;
      if (status !== undefined && status < 500 && status !== 429) return NextResponse.json({ valid: false, error: describeAnthropicError(error, true) }, { status: 402 });
    }
    return NextResponse.json({ valid: true, models });
  } catch (error) {
    if (error instanceof Anthropic.AuthenticationError) {
      return NextResponse.json({ valid: false, error: 'Anthropic rejected this key' }, { status: 401 });
    }
    if (error instanceof Anthropic.PermissionDeniedError) {
      return NextResponse.json({ valid: false, error: 'This key does not have permission to use the API' }, { status: 403 });
    }
    if (error instanceof Anthropic.APIError) {
      return NextResponse.json({ valid: false, error: `Anthropic API error ${error.status ?? ''}`.trim() }, { status: 502 });
    }
    return NextResponse.json({ valid: false, error: 'Could not reach Anthropic' }, { status: 502 });
  }
}
