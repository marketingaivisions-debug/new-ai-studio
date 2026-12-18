/** A Google account's Antigravity limit was reached: told apart from other errors, so the chat can offer what to do */

export const ANTIGRAVITY_LIMIT = 'Google says this account has reached its Antigravity limit for now.';

const LIMIT = /RESOURCE_EXHAUSTED|\b429\b|\bquota\b|too many requests|(usage|rate|daily|weekly)[ -]limit|limit (was |has been )?(reached|exceeded)/i;

/** The message for a person when Google refused over a limit; null for any other error */
export function antigravityLimitMessage(error: string): string | null {
  if (!LIMIT.test(error)) return null;
  const resets = error.match(/\bresets?\s+((?:in|at|on|after)\s+[\w:, ]{1,40}\w)/i)?.[1];
  return `${ANTIGRAVITY_LIMIT}${resets ? ` It resets ${resets}.` : ''} You can wait for it to reset, choose another AI, or connect a different Google account of your own. Then send your message again.`;
}
