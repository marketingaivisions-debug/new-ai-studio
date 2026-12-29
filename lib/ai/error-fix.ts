/**
 * Automatic error fixing in the builder: what kind of error a message is, and the request that asks the AI
 * to fix a mistake in the website. Fixes are the one kind of prompt sent without a click on Send.
 */

/** reconnect: the AI sign-in or plan; limit: a usage limit; retry: anything else (busy server, a failed build) */
export type ErrorKind = 'reconnect' | 'limit' | 'retry';

/** Automatic fixes for one prompt before AI Studio stops and leaves it to the person */
export const MAX_AUTO_FIX_RETRIES = 3;

const RECONNECT = /authenticat|sign[- ]?in|signed out|log ?in again|connect your|reconnect|not connected|unauthori[sz]ed|\b401\b|token (has )?expired|expired token|invalid (api )?key/i;
const LIMIT = /limit|quota|used up|out of (credits|tokens)|rate.?limit|\b429\b|insufficient (credit|balance)/i;

/** The connection dropped: nothing in the website's code to fix, so only Retry helps */
export const isConnectionError = (text: string) => /^\s*(error:\s*)?(network ?error|failed to fetch|load failed|connection (was )?(lost|closed|reset)|the connection dropped|the app could not start\. check your internet)/i.test(text);

export function errorKind(text: string): ErrorKind {
  if (RECONNECT.test(text)) return 'reconnect';
  if (LIMIT.test(text)) return 'limit';
  return 'retry';
}

/** The first line of an error, short enough for one line in the chat */
export function shortError(text: string): string {
  const line = text.split('\n').map((l) => l.trim()).find(Boolean) || '';
  return line.slice(0, 140);
}

/** What the preview reported: parts the page uses that don't exist yet, or a mistake in the code */
export type PreviewIssue = { kind: 'missing' | 'error'; detail: string; parts?: string[] };

export function previewFixPrompt(issue: PreviewIssue): string {
  if (issue.kind === 'missing') {
    const list = (issue.parts || []).map((p) => `- ${p.replace(/^\.?\/?src\//, '')}`).join('\n');
    return `The page uses parts that don't exist yet, so they show nothing:\n${list}\nCreate these files with complete content that fits the rest of the page. Keep everything else as it is.`;
  }
  return `The preview shows this error. Fix it and keep everything else as it is:\n\n${issue.detail}`;
}

/** An error shown in the chat, handed to the AI to fix */
export function chatErrorFixPrompt(text: string): string {
  return `This error came up while building the website. Find the cause in the code and fix it, and keep everything else as it is:\n\n${text}`;
}
