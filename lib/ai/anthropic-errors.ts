/** A failed request to Anthropic, in plain words people can act on. Never contains the key. */
import { APICallError, RetryError } from 'ai';

const statusOf = (error: unknown): number | undefined => {
  if (APICallError.isInstance(error)) return error.statusCode;
  const status = (error as { status?: unknown } | null)?.status;
  return typeof status === 'number' ? status : undefined;
};

const textOf = (error: unknown): string => {
  const e = error as { message?: unknown; type?: unknown } | null;
  return [typeof e?.message === 'string' ? e.message : '', typeof e?.type === 'string' ? e.type : '', APICallError.isInstance(error) ? error.responseBody ?? '' : ''].join(' ');
};

/** `own`: the key is the person's own; otherwise it is the workspace's or the server's, which only an admin can mend */
export function describeAnthropicError(error: unknown, own: boolean): string {
  if (RetryError.isInstance(error) && error.lastError !== undefined) error = error.lastError;
  const status = statusOf(error);
  const text = textOf(error);
  const whose = own ? 'your Anthropic account' : "your workspace's AI account";
  if (status === 402 || /credit balance|billing_error/i.test(text)) {
    return own
      ? "Your Anthropic account doesn't have enough credit. Add credit in the Anthropic console, then send your message again. A subscription plan doesn't pay for a key: to use your plan, connect it under More, then AI."
      : "Your workspace's AI account is out of credit. Tell your admin.";
  }
  if (status === 401 || /authentication_error/.test(text)) {
    return own ? "Anthropic didn't accept your API key. Copy it again and save it under More, then AI." : "Your workspace's AI key was refused. Tell your admin.";
  }
  if (status === 429 || /rate_limit_error/.test(text)) return `The limit of ${whose} was reached. Wait a minute, then send your message again.`;
  if (status === 529 || /overloaded/i.test(text)) return 'The AI is very busy right now. Wait a minute, then send your message again.';
  if (status === 403 || status === 404) return `This model isn't available to ${whose}. Choose another one in the model menu.`;
  if (status === 413 || /prompt is too long|request_too_large/i.test(text)) return 'This is too big for the model. Ask for a smaller change, or choose another model.';
  if (status !== undefined && status >= 500) return 'The AI had a problem on its side. Send your message again in a moment.';
  if (status === undefined) return "The AI couldn't be reached, or stopped in the middle. Send your message again in a moment.";
  return `The AI couldn't run this request (error ${status}). Send it again, or choose another model.`;
}
