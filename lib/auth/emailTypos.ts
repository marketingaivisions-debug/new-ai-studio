/**
 * Spots a mistyped email domain ("name@gmil.com") and offers the likely address.
 *
 * Why it exists: a sign-in with a misspelled address is answered "wrong email or password", and a
 * password reset for it is answered "sent" although no email goes out (the server must not reveal
 * which addresses have accounts). The person then waits for an email that can never arrive.
 *
 * It looks only at the text that was typed. It never asks the server which addresses have accounts,
 * so the offer tells a stranger nothing. It is an offer, never a block: unusual real domains must
 * stay usable, so a wrong guess here costs the person nothing.
 */

interface Provider {
  /** The part before the first dot: "gmail" */
  name: string;
  /** Also match near-misses of the name ("gmil", "gmial")? Only for names that are hard to hit by accident. */
  loose: boolean;
  /** Every address of this provider ends in ".com" (there is no gmail.in or gmail.co.uk) */
  comOnly: boolean;
}

const PROVIDERS: Provider[] = [
  { name: 'gmail', loose: true, comOnly: true },
  { name: 'googlemail', loose: true, comOnly: true },
  { name: 'icloud', loose: true, comOnly: true },
  { name: 'rediffmail', loose: true, comOnly: true },
  { name: 'yahoo', loose: true, comOnly: false },
  { name: 'hotmail', loose: true, comOnly: false },
  { name: 'outlook', loose: true, comOnly: false },
  { name: 'protonmail', loose: true, comOnly: false },
  // Short or everyday words: a near-miss could be someone's real domain, so only the ending is checked
  { name: 'ymail', loose: false, comOnly: false },
  { name: 'live', loose: false, comOnly: false },
  { name: 'aol', loose: false, comOnly: false },
  { name: 'msn', loose: false, comOnly: false },
];

/** One letter away from a provider above, but real mail domains of their own (mail.com, mail.ru, email.com, cloud.com) */
const OWN_NAMES = new Set(['mail', 'email', 'cloud']);

/** Last parts that are not real domain endings, and what was meant */
const ENDING_TYPOS: Record<string, string> = {
  con: 'com',
  cmo: 'com',
  ocm: 'com',
  vom: 'com',
  xom: 'com',
  cim: 'com',
  cpm: 'com',
  clm: 'com',
  comm: 'com',
  coom: 'com',
  c0m: 'com',
  nte: 'net',
  ogr: 'org',
};

/** Real endings elsewhere, but a slip of ".com" right after a provider's name ("gmail.co", "yahoo.cm") */
const COM_SLIPS = new Set(['co', 'cm', 'om']);

/** Typing slips between two words: a wrong, missing, extra or swapped letter each count as one. */
function slips(a: string, b: string): number {
  const d: number[][] = [];
  for (let i = 0; i <= a.length; i++) {
    d.push([i]);
    for (let j = 1; j <= b.length; j++) {
      if (i === 0) {
        d[i].push(j);
        continue;
      }
      let best = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) best = Math.min(best, d[i - 2][j - 2] + 1);
      d[i].push(best);
    }
  }
  return d[a.length][b.length];
}

function providerFor(name: string): Provider | null {
  const exact = PROVIDERS.find((p) => p.name === name);
  if (exact) return exact;
  if (OWN_NAMES.has(name) || name.length > 14) return null;
  let found: Provider | null = null;
  let fewest = Infinity;
  for (const p of PROVIDERS) {
    if (!p.loose) continue;
    // One slip for short names; long ones ("rediffmail") leave room for two
    const allowed = p.name.length >= 9 ? 2 : 1;
    const n = slips(name, p.name);
    if (n <= allowed && n < fewest) {
      found = p;
      fewest = n;
    }
  }
  return found;
}

/** The domain that was probably meant, or the same domain when nothing looks wrong. */
function fixDomain(typed: string): string | null {
  // Stray dots: "gmail..com", "gmail.com."
  const labels = typed.replace(/\.{2,}/g, '.').replace(/^\.+|\.+$/g, '').split('.');
  if (labels.length < 2 || labels.some((l) => !l)) return null;

  const last = labels.length - 1;
  if (ENDING_TYPOS[labels[last]]) labels[last] = ENDING_TYPOS[labels[last]];

  const [name, ...rest] = labels;
  // "com", "co.in", "com.au": an ending, not a company's own domain ("gmail.mycompany.com" is left alone)
  const plainEnding = rest.length <= 2 && rest.every((l) => l.length <= 4);
  const provider = plainEnding ? providerFor(name) : null;
  if (provider) {
    const ending = rest.join('.');
    return `${provider.name}.${provider.comOnly || COM_SLIPS.has(ending) ? 'com' : ending}`;
  }
  return labels.join('.');
}

/**
 * The address that was probably meant ("name@gmail.com" for "name@gmil.com"),
 * or null when the address is incomplete or nothing about it looks mistyped.
 */
export function suggestEmailFix(input: string): string | null {
  const email = input.trim();
  const at = email.lastIndexOf('@');
  if (at < 1 || email.indexOf('@') !== at || /\s/.test(email)) return null;
  const local = email.slice(0, at);
  const typed = email.slice(at + 1).toLowerCase();
  // Only complete addresses: nothing is offered while "name@gmai" is still being typed
  if (!/^[^.]+(\.[^.]*)*\.[^.]{2,}\.?$/.test(typed)) return null;
  const fixed = fixDomain(typed);
  return fixed && fixed !== typed ? `${local}@${fixed}` : null;
}
