/**
 * The security check in the Publish panel: reads an app's code and lists what could hurt its owner or its
 * visitors once it is online. It looks for known mistakes only, so a clean result is not a promise.
 */
export interface SecurityFinding {
  id: string;
  /** high: someone could misuse it as soon as the site is online. medium: worth fixing. */
  level: 'high' | 'medium';
  title: string;
  /** Why it matters and what to do, for someone who doesn't write code */
  detail: string;
  /** Where it is; empty for something outside the code, such as a database table */
  path?: string;
  line?: number;
  /** What to ask the AI, in its words. Never holds the secret itself. */
  fix: string;
}

const MAX = 50;
const CODE = /\.(jsx?|tsx?|mjs|cjs|html|json|css|svg|md|txt)$/i;
/** Written by AI Studio or by package tools */
const NOT_THEIRS = /^(public|api)\/studio\/|^src\/lib\/lumen\.js$|(^|\/)package(-lock)?\.json$/;
/** Runs on the host, where visitors can't read it */
const ON_SERVER = /^api\//;

const SECRETS: [RegExp, string][] = [
  [/\bsk_(?:live|test)_[A-Za-z0-9]{16,}/, 'Stripe secret key'],
  [/\brk_(?:live|test)_[A-Za-z0-9]{16,}/, 'Stripe restricted key'],
  [/\bsk-ant-[A-Za-z0-9_-]{20,}/, 'Anthropic key'],
  [/\bsk-(?!ant-)(?:proj-|svcacct-)?[A-Za-z0-9_-]{24,}/, 'OpenAI key'],
  [/\bgsk_[A-Za-z0-9]{30,}/, 'Groq key'],
  [/\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/, 'Amazon AWS key'],
  [/\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,})/, 'GitHub token'],
  [/\bxox[abprs]-[A-Za-z0-9-]{16,}/, 'Slack token'],
  [/https:\/\/hooks\.slack\.com\/services\/T[A-Za-z0-9]+\/B[A-Za-z0-9]+\/[A-Za-z0-9]{16,}/, 'Slack webhook address'],
  [/\bSG\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,}/, 'SendGrid key'],
  [/\bre_[A-Za-z0-9]{8,}_[A-Za-z0-9]{16,}/, 'Resend key'],
  [/\bsb_secret_[A-Za-z0-9_-]{16,}/, 'Supabase secret key'],
  [/\bvcp_[A-Za-z0-9]{20,}/, 'Vercel token'],
  [/-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----/, 'private key'],
];
const JWT = /\beyJ[A-Za-z0-9_-]{8,}\.(eyJ[A-Za-z0-9_-]{16,})\.[A-Za-z0-9_-]{16,}/g;
/** "sk_live_xxxxxxxx", "your-key-here": an example, not a key */
const isExample = (key: string) => /x{4,}|your|example|placeholder|0{6,}|(.)\1{7,}/i.test(key);

/** Lists of records whose names say they hold things about people */
const PERSONAL = /(contact|message|lead|order|booking|appointment|reservation|customer|client|subscriber|newsletter|waitlist|sign_?up|enquir|inquir|applica(nt|tion)|payment|invoice|patient|student|employee|email|phone|address|profile|^users?$)/i;

const roleOf = (payload: string) => {
  try {
    return JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'))?.role;
  } catch {
    return null;
  }
};

export function scanCode(files: Iterable<[string, string]>): SecurityFinding[] {
  const found: SecurityFinding[] = [];
  const seen = new Set<string>();
  const add = (f: Omit<SecurityFinding, 'id'>, key: string) => {
    const id = `${key}:${f.path}`;
    if (seen.has(id)) return;
    seen.add(id);
    found.push({ ...f, id });
  };

  for (const [path, text] of files) {
    if (!CODE.test(path) || NOT_THEIRS.test(path) || text.length > 1_000_000) continue;
    const server = ON_SERVER.test(path);
    const at = (index: number) => text.slice(0, index).split('\n').length;

    const secret = (what: string, index: number) => {
      const line = at(index);
      add(
        {
          level: server ? 'medium' : 'high',
          title: `${/^[AO]/.test(what) ? 'An' : 'A'} ${what} is written in your code`,
          detail: server
            ? 'Visitors can’t see this file, but anyone who gets a copy of your project can use the key. Keep it under More, Cloud, Secrets instead.'
            : 'Everyone who opens your website can read it and use it as if they were you. Remove it, then make a new key with that service, because this one may already have been copied.',
          path,
          line,
          fix: `A ${what} is written directly in ${path} on line ${line}. Remove it from the code. ${
            server ? 'Read it from process.env instead' : 'Move the call that needs it into a server function in api/ that reads the key from process.env'
          }, and tell me the name of the secret I have to add under More, Cloud, Secrets. Don't repeat the key in your answer.`,
        },
        `secret-${what}-${line}`,
      );
    };
    for (const [re, what] of SECRETS) {
      for (const m of text.matchAll(new RegExp(re, 'g'))) {
        if (isExample(m[0])) continue;
        // CSS classes and ids can start with "sk-" too; a key mixes capitals and digits
        if (what === 'OpenAI key' && !(/\d/.test(m[0]) && /[A-Z]/.test(m[0]))) continue;
        secret(what, m.index);
      }
    }
    for (const m of text.matchAll(JWT)) if (roleOf(m[1]) === 'service_role') secret('Supabase service role key', m.index);

    if (!/\.(jsx?|tsx?|mjs|cjs|html)$/i.test(path)) continue;
    const each = (re: RegExp, then: (m: RegExpMatchArray, line: number) => void) => {
      for (const m of text.matchAll(re)) then(m, at(m.index!));
    };

    if (!server) {
      each(/\bimport\.meta\.env\.(VITE_\w*(?:SECRET|PRIVATE|SERVICE_ROLE|PASSWORD)\w*)/g, (m, line) =>
        add(
          {
            level: 'high',
            title: `The secret ${m[1]} is sent to every visitor`,
            detail: 'Values whose names start with VITE_ become part of the page, so anyone can read them. Keep it as a secret that only your server functions use.',
            path,
            line,
            fix: `${path} uses ${m[1]} in the browser, where every visitor can read it. Move the code that needs it into a server function in api/ that reads it from process.env under a name without VITE_, and tell me which secret to add under More, Cloud, Secrets.`,
          },
          `env-${m[1]}`,
        ),
      );
      const password = (line: number) =>
        add(
          {
            level: 'high',
            title: 'A password is written in your code',
            detail: 'Anyone can read it in the page’s code and get in. Use real sign-in, where the server checks who someone is.',
            path,
            line,
            fix: `${path} compares what someone types with a password written in the code (line ${line}), so any visitor can read it. Replace this with Studio Cloud sign-in, and show the protected part only to app admins.`,
          },
          `password-${line}`,
        );
      each(/\b\w*(?:password|passcode|passwd)\w*\s*={2,3}\s*(['"`])([^'"`\s]{3,})\1/gi, (m, line) => {
        if (!/^(string|undefined|number|text|password|object|boolean|function)$/i.test(m[2])) password(line);
      });
      each(/\b(?:const|let|var)\s+\w*(?:password|passcode|passwd)\d*\s*=\s*(['"`])([^'"`\s]{4,})\1/gi, (m, line) => {
        // passwordLabel, passwordError and the like hold words for the page, so only names that end there count
        if (!/^(password|[•*.]+|[./#].*)$/i.test(m[2])) password(line);
      });
      each(/\b(?:local|session)Storage\.setItem\(\s*(['"`])[^'"`]*(?:password|passcode)[^'"`]*\1/gi, (_m, line) =>
        add(
          {
            level: 'medium',
            title: 'A password is kept in the visitor’s browser',
            detail: 'Other code on the page, or someone who uses the same computer, can read it there.',
            path,
            line,
            fix: `${path} saves a password in the browser's storage on line ${line}. Remove that, and use Studio Cloud sign-in so passwords are never kept in the page.`,
          },
          `stored-${line}`,
        ),
      );
      each(/\bdb\.collection\(\s*(['"`])([A-Za-z0-9_-]+)\1/g, (m, line) => {
        const name = m[2];
        if (/^(private|inbox|admin)_/.test(name) || !PERSONAL.test(name)) return;
        add(
          {
            level: 'high',
            title: `Anyone can read the list “${name}”`,
            detail: 'Its name says it holds things about people, but it is kept where every visitor can read it. It should be in a list that only you, or only the person who wrote it, can see.',
            path,
            line,
            fix: `The collection "${name}" (used in ${path}) can be read by every visitor, and it looks like it holds personal details. Use "inbox_${name}" if people only send something to the owner, or "private_${name}" if each signed-in person should see their own. Change it everywhere it is used.`,
          },
          `open-${name}`,
        );
      });
    }

    each(/dangerouslySetInnerHTML\s*=\s*\{\{\s*__html\s*:\s*(?!\s*(?:['"]|JSON\.stringify|DOMPurify|sanitize))/g, (_m, line) =>
      add(
        {
          level: 'medium',
          title: 'Text is put into the page as code',
          detail: 'If a visitor can write that text, they could run their own code for everyone else who opens the page.',
          path,
          line,
          fix: `${path} uses dangerouslySetInnerHTML on line ${line}. Show the text as normal React content, or clean it with DOMPurify first if it really has to be HTML.`,
        },
        `html-${line}`,
      ),
    );
    each(/\.innerHTML\s*\+?=(?!=)\s*(?!\s*(?:''|""|``|DOMPurify|sanitize))(?:[^;\n]*\$\{|[A-Za-z_(])/g, (_m, line) =>
      add(
        {
          level: 'medium',
          title: 'Text is put into the page as code',
          detail: 'If a visitor can write that text, they could run their own code for everyone else who opens the page.',
          path,
          line,
          fix: `${path} sets innerHTML on line ${line}. Use React elements or textContent instead.`,
        },
        `html-${line}`,
      ),
    );
    each(/(?<![.\w])(?:eval\s*\(|new\s+Function\s*\()/g, (_m, line) =>
      add(
        {
          level: 'medium',
          title: 'The app runs text as code',
          detail: 'If someone can change that text, they decide what your app does.',
          path,
          line,
          fix: `${path} runs text as code (eval or new Function) on line ${line}. Rewrite it without that.`,
        },
        `eval-${line}`,
      ),
    );
    each(/(?:\bfetch\(\s*|\baxios(?:\.\w+)?\(\s*|\b(?:src|action)\s*=\s*\{?\s*)(['"`])http:\/\/(?!localhost|127\.0\.0\.1)([^/'"`$\s]+)/g, (m, line) =>
      add(
        {
          level: 'medium',
          title: `Something is loaded from ${m[2]} without encryption`,
          detail: 'The address starts with http:// instead of https://. Others on the same network could read or change it, and browsers often block it.',
          path,
          line,
          fix: `${path} loads something from http://${m[2]} on line ${line}. Use https:// instead, or another source if that one has no https.`,
        },
        `http-${m[2]}`,
      ),
    );
  }
  return found.sort((a, b) => Number(b.level === 'high') - Number(a.level === 'high')).slice(0, MAX);
}
