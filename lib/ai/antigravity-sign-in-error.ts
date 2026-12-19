/** Why Google's Antigravity program ended a sign-in without signing in, told apart so a person knows what to do next */

export type SignInFailure = 'network' | 'storage' | 'verify' | 'admin' | 'plan' | 'code' | 'unknown';

const RULES: Array<[SignInFailure, RegExp, string]> = [
  // First: a connection error also mentions the code exchange it happened in
  [
    'network',
    /network is unreachable|no route to host|connection (refused|reset|timed out)|cannot assign requested address|\bdial tcp\b|i\/o timeout|tls handshake|no such host|context deadline exceeded/i,
    'AI Studio’s server could not reach Google to finish the sign-in. Your account and code are fine. Try again, and tell your admin if it keeps happening.',
  ],
  [
    'code',
    /invalid_grant|malformed auth code|(invalid|incorrect|expired) (authorization |auth |sign-in )?code|code (has |was |is )?(already )?(expired|invalid|used)/i,
    'Google did not accept that code. Each code works once and only for a short time. Start again and paste the newest code.',
  ],
  [
    'storage',
    /keyring|secret service|org\.freedesktop\.secrets|failed to (save|store|persist)/i,
    'Google accepted the sign-in, but AI Studio’s server could not save it. Tell your admin.',
  ],
  [
    'admin',
    /admin(istrator)?\b.{0,60}\b(disabled|turned off|blocked|not (enabled|allowed))|(disabled|turned off|blocked|not enabled) (by|for) your (admin|organi[sz]ation|workspace|domain)|access_denied|admin_policy_enforced/i,
    'This business account is not allowed to use Google Antigravity. The person who manages your company’s Google Workspace can turn it on, or you can use another Google account.',
  ],
  [
    'verify',
    /not eligible|eligibility|verify your (account|age|info)|PERMISSION_DENIED/i,
    'Google signed you in, but has not approved this account for Antigravity yet. Open antigravity.google with the same account and finish any check Google asks for, then try again. You can also use another Google account.',
  ],
  [
    'plan',
    /no plan found|select (a )?plan|google cloud project|license/i,
    'Google did not find an Antigravity plan on this account. School, nonprofit and reseller-billed business accounts don’t include it yet. Try another Google account.',
  ],
];

export function explainSignInFailure(output: string): { kind: SignInFailure; message: string } {
  for (const [kind, pattern, message] of RULES) if (pattern.test(output)) return { kind, message };
  return { kind: 'unknown', message: 'Google’s Antigravity program ended the sign-in without giving a reason we know. Start again, and tell your admin if it keeps happening.' };
}

/** What the program said, safe for the server's log: no code, token, link or email address */
export function safeSignInOutput(output: string, code?: string | null): string {
  let s = output;
  if (code) s = s.split(code).join('[code]');
  return s
    .replace(/https?:\/\/[^\s"'<>]+/gi, (u) => {
      try {
        return `https://${new URL(u).hostname}/…`;
      } catch {
        return '[link]';
      }
    })
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[email]')
    .replace(/\b(4\/|1\/\/|ya29\.)[\w./-]+/g, '[secret]')
    .replace(/[A-Za-z0-9_-]{32,}/g, '[secret]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(-600);
}
