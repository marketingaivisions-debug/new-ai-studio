import { NextRequest, NextResponse } from 'next/server';
import Anthropic from '@anthropic-ai/sdk';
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
    const client = new Anthropic({ apiKey, maxRetries: 0, timeout: 15_000 });
    const page = await client.models.list({ limit: 20 });
    return NextResponse.json({ valid: true, models: page.data.map((m) => m.id) });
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
