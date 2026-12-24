'use client';

import { useEffect, useRef } from 'react';
import dynamic from 'next/dynamic';
import {
  BarChart3,
  ClipboardList,
  Cloud,
  CreditCard,
  Database,
  Folder,
  GitBranch,
  KeyRound,
  LayoutGrid,
  MessageCircle,
  MessagesSquare,
  Plug,
  Search,
  Sparkles,
  Users,
  X,
} from 'lucide-react';
import type { MoreKey } from '@/lib/cloud/more-client';
import { MoreProvider, type MoreApi } from './context';
import { Loading, Pill } from './ui';
import { useAiAccess } from '../useAiConfig';

const loading = () => (
  <div className="max-w-[880px] mx-auto px-24 py-28">
    <Loading />
  </div>
);

// Each page loads when it is first opened, so the builder itself stays quick
const PAGES: Record<MoreKey, React.ComponentType> = {
  analytics: dynamic(() => import('./AnalyticsPage'), { loading }),
  leads: dynamic(() => import('./SubmissionsPage'), { loading }),
  'chat-widgets': dynamic(() => import('./ChatLeadsPage'), { loading }),
  overview: dynamic(() => import('./CloudOverviewPage'), { loading }),
  database: dynamic(() => import('./DatabasePage'), { loading }),
  users: dynamic(() => import('./UsersPage'), { loading }),
  storage: dynamic(() => import('./StoragePage'), { loading }),
  secrets: dynamic(() => import('./SecretsPage'), { loading }),
  advanced: dynamic(() => import('./AdvancedPage'), { loading }),
  payments: dynamic(() => import('./PaymentsPage'), { loading }),
  connectors: dynamic(() => import('./ConnectorsPage'), { loading }),
  seo: dynamic(() => import('./SeoPage'), { loading }),
  github: dynamic(() => import('./GitPage'), { loading }),
  widgets: dynamic(() => import('./ChatWidgetsPage'), { loading }),
  ai: dynamic(() => import('./AiPage'), { loading }),
};

interface Item {
  key: MoreKey;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}
interface Group extends Item {
  /** Pages inside the group; a group without them is a page of its own */
  items?: Item[];
  /** Pages reached from inside the group, not listed in the menu */
  also?: MoreKey[];
  /** Set apart from the entries above by a line */
  apart?: boolean;
}

const MENU: Group[] = [
  {
    key: 'analytics',
    label: 'Analytics',
    icon: BarChart3,
    items: [
      { key: 'analytics', label: 'Overview', icon: LayoutGrid },
      { key: 'leads', label: 'Form Submissions', icon: ClipboardList },
      { key: 'chat-widgets', label: 'Chat Widgets', icon: MessagesSquare },
    ],
  },
  {
    key: 'overview',
    label: 'Cloud',
    icon: Cloud,
    items: [
      { key: 'overview', label: 'Overview', icon: LayoutGrid },
      { key: 'database', label: 'Database', icon: Database },
      { key: 'users', label: 'Users', icon: Users },
      { key: 'storage', label: 'Storage', icon: Folder },
      { key: 'secrets', label: 'Secrets', icon: KeyRound },
    ],
    also: ['advanced'],
  },
  { key: 'payments', label: 'Payments', icon: CreditCard },
  { key: 'connectors', label: 'Connectors', icon: Plug },
  { key: 'seo', label: 'SEO & AI search', icon: Search },
  { key: 'github', label: 'Git', icon: GitBranch },
  { key: 'widgets', label: 'Chat Widgets', icon: MessageCircle },
  // AI Studio's own: the AI plan, keys and model it builds with
  { key: 'ai', label: 'AI', icon: Sparkles, apart: true },
];

/** Pages of a feature an admin can turn off for an account */
const FEATURE_OF: Partial<Record<MoreKey, [string, string]>> = {
  payments: ['payments', 'payments in your apps'],
  connectors: ['connectors', 'connectors'],
  github: ['github', 'GitHub'],
  widgets: ['chat', 'chat widgets'],
};
/** Says so on top of the page. What is there already stays, so the page itself is still shown. */
function LeftOut({ page }: { page: MoreKey }) {
  const { access } = useAiAccess();
  const feature = FEATURE_OF[page];
  if (!feature || !access?.off?.includes(feature[0])) return null;
  return (
    <p role="status" className="mx-14 mt-14 md:mx-24 rounded-10 border border-[var(--lm-warn-line)] bg-[var(--lm-warn-bg)] px-14 py-10 text-[13px] leading-[19px] text-[var(--lm-warn-ink)]">
      Your account doesn&apos;t include {feature[1]}. Contact our team to turn it on.
    </p>
  );
}

const inGroup = (g: Group, page: MoreKey) => g.key === page || !!g.items?.some((i) => i.key === page) || !!g.also?.includes(page);

/**
 * The builder's More area: everything about the app beyond its pages (visitors, data, payments,
 * connected services, search, code and chat), with a menu on the left and one page on the right.
 */
export default function MorePanel({ page, api, unread }: { page: MoreKey; api: MoreApi; unread: number }) {
  const Current = PAGES[page] ?? PAGES.analytics;
  const scroller = useRef<HTMLDivElement>(null);
  useEffect(() => {
    scroller.current?.scrollTo({ top: 0 });
  }, [page, api.view]);

  const badge = (key: MoreKey) =>
    key === 'chat-widgets' && unread > 0 ? (
      <span className="ml-auto">
        <Pill tone="brand" title={`${unread} chats waiting for your answer`}>
          {unread > 99 ? '99+' : unread}
        </Pill>
      </span>
    ) : null;

  return (
    <MoreProvider value={api}>
      <div className="absolute inset-0 flex flex-col bg-[var(--lm-bg)]">
        <div className="relative h-44 shrink-0 flex items-center justify-center px-10 border-b border-[var(--lm-line)]">
          <h1 className="text-[13px] font-semibold">More</h1>
          <button type="button" className="lm-btn lm-btn-ghost lm-icon-btn absolute right-6 top-1/2 -translate-y-1/2" onClick={api.close} aria-label="Close More and go back to the preview" title="Close">
            <X className="w-15 h-15" />
          </button>
        </div>

        <div className="flex-1 min-h-0 flex flex-col md:flex-row">
          {/* Phones: one list to choose from */}
          <label className="md:hidden shrink-0 flex items-center gap-8 px-14 py-10 border-b border-[var(--lm-line)] text-[12px] text-[var(--lm-ink-3)]">
            Section
            <select className="lm-input !h-36 !text-[13px] !text-[var(--lm-ink)]" value={page} onChange={(e) => api.go(e.target.value as MoreKey)}>
              {MENU.map((g) =>
                g.items ? (
                  <optgroup key={g.label} label={g.label}>
                    {g.items.map((i) => (
                      <option key={i.key} value={i.key}>
                        {i.label}
                        {i.key === 'chat-widgets' && unread ? ` (${unread} new)` : ''}
                      </option>
                    ))}
                    {g.also?.map((k) => (
                      <option key={k} value={k}>
                        Advanced settings
                      </option>
                    ))}
                  </optgroup>
                ) : (
                  <option key={g.key} value={g.key}>
                    {g.label}
                  </option>
                )
              )}
            </select>
          </label>

          <nav aria-label="More" className="md-max:hidden w-[204px] lg:w-[190px] xl:w-[220px] shrink-0 overflow-y-auto lm-scroll px-10 py-18">
            <ul className="flex flex-col gap-2">
              {MENU.map((g) => {
                const on = inGroup(g, page);
                const single = !g.items;
                return (
                  <li key={g.label} className={g.apart ? 'mt-8 pt-8 border-t border-[var(--lm-line)]' : undefined}>
                    <button
                      type="button"
                      aria-current={single && on ? 'page' : undefined}
                      aria-expanded={single ? undefined : on}
                      onClick={() => api.go(g.key)}
                      className={`w-full flex items-center gap-10 h-34 px-10 rounded-8 text-[13px] text-left transition-colors ${
                        single && on ? 'bg-[var(--lm-chip)] text-[var(--lm-ink)] font-medium' : on ? 'text-[var(--lm-ink)] font-medium' : 'text-[var(--lm-ink-2)] hover:text-[var(--lm-ink)] hover:bg-[var(--lm-chip)]'
                      }`}
                    >
                      <g.icon className="w-15 h-15 shrink-0" /> <span className="truncate">{g.label}</span>
                      {!on && g.items?.some((i) => i.key === 'chat-widgets') && badge('chat-widgets')}
                    </button>
                    {on && g.items && (
                      <ul className="mt-2 mb-6 flex flex-col gap-2 pl-14">
                        {g.items.map((i) => (
                          <li key={i.key}>
                            <button
                              type="button"
                              aria-current={page === i.key ? 'page' : undefined}
                              onClick={() => api.go(i.key)}
                              className={`w-full flex items-center gap-10 h-32 px-10 rounded-8 text-[13px] text-left transition-colors ${
                                page === i.key ? 'bg-[var(--lm-chip)] text-[var(--lm-ink)] font-medium' : 'text-[var(--lm-ink-2)] hover:text-[var(--lm-ink)] hover:bg-[var(--lm-chip)]'
                              }`}
                            >
                              <i.icon className="w-14 h-14 shrink-0" /> <span className="truncate">{i.label}</span>
                              {badge(i.key)}
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </li>
                );
              })}
            </ul>
          </nav>

          <div ref={scroller} className="flex-1 min-w-0 min-h-0 overflow-y-auto lm-scroll [scrollbar-gutter:stable]" key={page}>
            <LeftOut page={page} />
            <Current />
          </div>
        </div>
      </div>
    </MoreProvider>
  );
}
