'use client';

import type { CSSProperties, ReactNode } from 'react';
import { ArrowUp, CalendarCheck, Filter, LayoutDashboard, Megaphone, ShoppingBag, UtensilsCrossed, type LucideIcon } from 'lucide-react';

/**
 * One block of a template's drawn preview: left, top, width and height in percent of the picture,
 * then how it is filled, then its corner radius in pixels.
 * Fill: a number is white at that strength, 'accent' is the template's colour, 'soft' is the same
 * colour at about a third, and any other text is used as the CSS background as written.
 */
type Shape = readonly [x: number, y: number, w: number, h: number, fill: number | string, radius?: number];

interface HomeTemplate {
  id: string;
  label: string;
  blurb: string;
  /** What goes into the prompt box when the template is picked */
  prompt: string;
  icon: LucideIcon;
  color: string;
  art: Shape[];
  extra?: ReactNode;
}

const repeat = (count: number, make: (i: number) => Shape[]): Shape[] => Array.from({ length: count }).flatMap((_, i) => make(i));

// The picture is 16:10, so a circle is 1.6 times as tall in percent as it is wide
const dot = (x: number, y: number, w: number, fill: number | string): Shape => [x, y, w, w * 1.6, fill, 999];

const TEMPLATES: HomeTemplate[] = [
  {
    id: 'landing',
    label: 'Landing page',
    blurb: 'Hero, features, pricing and FAQ',
    prompt: 'A modern landing page for a productivity app with a hero, feature grid, testimonials, pricing table and FAQ',
    icon: Megaphone,
    color: '#2dd4bf',
    art: [
      [6, 19, 8, 3.6, 0.3],
      [58, 19.3, 7, 3, 0.12],
      [67, 19.3, 7, 3, 0.12],
      [76, 19.3, 7, 3, 0.12],
      [86, 18, 8.5, 5.6, 'accent', 999],
      [21, 32, 58, 7.5, 0.3, 5],
      [31, 42, 38, 7.5, 0.3, 5],
      [29, 54, 42, 3, 0.12],
      [35, 59, 30, 3, 0.12],
      [41, 66, 18, 7.5, 'accent', 999],
      ...repeat(3, (i) => {
        const x = 7 + i * 29.5;
        return [
          [x, 79, 27, 30, 0.06, 6],
          dot(x + 3, 83.5, 3.6, 'soft'),
          [x + 8.5, 84.6, 12, 3, 0.2],
          [x + 3, 92, 20, 2.4, 0.1],
        ] as Shape[];
      }),
    ],
  },
  {
    id: 'funnel',
    label: 'Sales funnel',
    blurb: 'Video, bonuses, countdown and a buy button',
    prompt: 'A high-converting sales funnel page for an online course: headline, video placeholder, benefits, bonuses, countdown timer and a sticky buy button',
    icon: Filter,
    color: '#fbbf24',
    art: [
      [20, 19, 60, 6.5, 0.3, 5],
      [30, 27.5, 40, 6.5, 0.3, 5],
      [24, 38, 52, 32, 0.07, 7],
      dot(45.5, 46.8, 9, 'accent'),
      ...repeat(4, (i) => {
        const x = 30 + i * 10.5;
        return [
          [x, 74.5, 8.4, 11, 0.1, 5],
          [x + 2.3, 78, 3.8, 4, 0.35, 2],
        ] as Shape[];
      }),
      [28, 89, 44, 7.5, 'accent', 999],
    ],
    extra: (
      <svg viewBox="0 0 10 10" style={{ left: '48.5%', top: '50.9%', width: '3.6%', height: '6.2%' }}>
        <path d="M2 1l7 4-7 4z" fill="#111318" />
      </svg>
    ),
  },
  {
    id: 'booking',
    label: 'Booking site',
    blurb: 'Services, prices and an appointment form',
    prompt: 'A booking website for a hair salon with services, prices, stylist profiles and an appointment request form',
    icon: CalendarCheck,
    color: '#38bdf8',
    art: [
      [6, 19, 26, 5.5, 0.3, 4],
      [6, 27.5, 18, 3, 0.12],
      ...repeat(4, (i) => {
        const y = 36 + i * 14.5;
        return [
          [6, y, 40, 11.5, 0.06, 6],
          dot(8, y + 2.6, 4, 'soft'),
          [14, y + 2.8, 16, 2.8, 0.24],
          [14, y + 6.8, 10, 2.2, 0.1],
          [37, y + 4.3, 6.5, 3, 0.2],
        ] as Shape[];
      }),
      [52, 19, 42, 74, 0.05, 8],
      [56, 24.5, 15, 4, 0.28],
      dot(82, 23.4, 3, 0.12),
      dot(87, 23.4, 3, 0.12),
      ...repeat(24, (i) => {
        const col = i % 6;
        const row = Math.floor(i / 6);
        const fill = i === 9 ? 'accent' : i === 4 || i === 14 || i === 19 ? 'soft' : 0.08;
        return [[56 + col * 6, 35 + row * 10.5, 4.4, 7.6, fill, 4]] as Shape[];
      }),
      [56, 80, 34, 7.5, 'accent', 999],
    ],
  },
  {
    id: 'dashboard',
    label: 'SaaS dashboard',
    blurb: 'KPI cards, charts and an orders table',
    prompt: 'An analytics dashboard with a sidebar, KPI cards, a revenue line chart, a recent orders table and dark mode toggle',
    icon: LayoutDashboard,
    color: '#a78bfa',
    art: [
      [0, 13, 17, 87, 0.035, 0],
      [3.5, 19.5, 3, 4.8, 'accent', 5],
      [8, 20.6, 6, 2.6, 0.3],
      [3.5, 31, 10, 3, 0.24],
      [3.5, 38, 10, 3, 0.1],
      [3.5, 45, 10, 3, 0.1],
      [3.5, 52, 10, 3, 0.1],
      ...repeat(3, (i) => {
        const x = 21 + i * 25.5;
        return [
          [x, 19, 23, 17, 0.06, 6],
          [x + 2.5, 22.5, 8, 2.4, 0.14],
          [x + 2.5, 27.5, 12, 4.6, 0.34, 3],
          [x + 16, 28.5, 5, 3, 'soft', 999],
        ] as Shape[];
      }),
      [21, 40, 48.5, 52, 0.05, 6],
      [23.5, 44, 14, 2.8, 0.22],
      [72, 40, 23, 52, 0.05, 6],
      [74.5, 44, 10, 2.8, 0.22],
      ...repeat(5, (i) => {
        const y = 52 + i * 7.6;
        return [
          [74.5, y, 13, 2.4, 0.13],
          [89.5, y, 3.5, 2.4, i % 2 ? 'soft' : 0.2],
        ] as Shape[];
      }),
    ],
    extra: (
      <svg viewBox="0 0 100 50" preserveAspectRatio="none" style={{ left: '23.5%', top: '52%', width: '43.5%', height: '36%' }}>
        <polygon points="0,40 14,34 28,37 42,22 56,27 70,12 84,16 100,4 100,50 0,50" fill="var(--tpl)" opacity="0.14" />
        <polyline
          points="0,40 14,34 28,37 42,22 56,27 70,12 84,16 100,4"
          fill="none"
          stroke="var(--tpl)"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          vectorEffect="non-scaling-stroke"
        />
      </svg>
    ),
  },
  {
    id: 'store',
    label: 'Online store',
    blurb: 'Product grid, filters and a cart drawer',
    prompt: 'A minimalist online store for handmade candles with product grid, filters, product detail modal and a cart drawer',
    icon: ShoppingBag,
    color: '#f472b6',
    art: [
      [6, 19, 9, 3.6, 0.3],
      [40, 19.3, 7, 3, 0.12],
      [49, 19.3, 7, 3, 0.12],
      [58, 19.3, 7, 3, 0.12],
      dot(88, 17.4, 5.5, 0.09),
      dot(92, 16.6, 2.2, 'accent'),
      [6, 29, 10, 5, 'accent', 999],
      [18, 29, 12, 5, 0.09, 999],
      [32, 29, 9, 5, 0.09, 999],
      [43, 29, 11, 5, 0.09, 999],
      ...repeat(8, (i) => {
        const x = 6 + (i % 4) * 22.5;
        const y = i < 4 ? 39 : 72;
        return [
          [x, y, 19.5, 21, 0.07, 6],
          dot(x + 6.75, y + 5.7, 6, i % 3 === 0 ? 'soft' : 0.1),
          [x, y + 23.5, 12, 2.6, 0.22],
          [x, y + 28, 6, 2.6, 'accent'],
        ] as Shape[];
      }),
    ],
  },
  {
    id: 'restaurant',
    label: 'Restaurant',
    blurb: 'Menu, opening hours and reservations',
    prompt: 'A warm restaurant website with menu sections, opening hours, gallery, and a table reservation form',
    icon: UtensilsCrossed,
    color: '#fb923c',
    art: [
      [0, 13, 100, 38, 'linear-gradient(115deg, rgba(251,146,60,0.42), rgba(244,63,94,0.16) 70%, rgba(255,255,255,0.03))', 0],
      [8, 21, 36, 6.5, 0.5, 5],
      [8, 30, 24, 6.5, 0.5, 5],
      [8, 40.5, 16, 6, 'accent', 999],
      [62, 19, 30, 26, 0.12, 8],
      [8, 57, 16, 3.4, 0.3],
      [56, 57, 16, 3.4, 0.3],
      ...repeat(4, (i) => {
        const y = 65.5 + i * 8;
        return [
          [8, y, 24, 2.6, 0.16],
          [38, y, 5, 2.6, 'accent'],
          [56, y, 24, 2.6, 0.16],
          [86, y, 5, 2.6, 'accent'],
        ] as Shape[];
      }),
    ],
  },
];

function shapeStyle([x, y, w, h, fill, radius = 3]: Shape): CSSProperties {
  const style: CSSProperties = { left: `${x}%`, top: `${y}%`, width: `${w}%`, height: `${h}%`, borderRadius: radius };
  if (fill === 'accent') style.background = 'var(--tpl)';
  else if (fill === 'soft') {
    style.background = 'var(--tpl)';
    style.opacity = 0.32;
  } else style.background = typeof fill === 'number' ? `rgba(255,255,255,${fill})` : fill;
  return style;
}

// The top of a browser window: three dots, an address bar, and a line under them
const CHROME: Shape[] = [dot(5, 4.8, 1.9, 0.22), dot(8.2, 4.8, 1.9, 0.22), dot(11.4, 4.8, 1.9, 0.22), [32, 4.2, 36, 5, 0.07, 999]];

/** Ready-made starting points for the home page. Picking one puts its request in the prompt box. */
export default function HomeTemplates({ query = '', onUse }: { query?: string; onUse: (prompt: string) => void }) {
  const q = query.trim().toLowerCase();
  const list = q ? TEMPLATES.filter((t) => `${t.label} ${t.blurb} ${t.prompt}`.toLowerCase().includes(q)) : TEMPLATES;

  if (!list.length) {
    return (
      <div className="py-40 text-center">
        <div className="text-[15px] font-medium">No templates match your search</div>
        <div className="mt-4 text-[14px] text-[var(--lm-ink-2)]">Try another word, or describe what you want in the box above.</div>
      </div>
    );
  }

  return (
    <div className="mt-20 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-20 gap-y-24">
      {list.map((t) => (
        <button
          key={t.id}
          type="button"
          className="lm-tpl"
          style={{ '--tpl': t.color } as CSSProperties}
          onClick={() => onUse(t.prompt)}
          aria-label={`Use the ${t.label} template: ${t.blurb}`}
        >
          <span className="lm-tpl-art" aria-hidden>
            <span className="lm-tpl-art-in">
              {CHROME.map((s, i) => (
                <span key={`c${i}`} style={shapeStyle(s)} />
              ))}
              <span style={{ left: 0, right: 0, top: '13%', height: 1, background: 'rgba(255,255,255,0.07)' }} />
              {t.art.map((s, i) => (
                <span key={i} style={shapeStyle(s)} />
              ))}
              {t.extra}
            </span>
            <span className="lm-tpl-use">
              Use template <ArrowUp className="w-12 h-12" strokeWidth={2.5} />
            </span>
          </span>
          <span className="mt-10 flex items-start gap-10">
            <span className="w-26 h-26 shrink-0 rounded-full flex items-center justify-center bg-[var(--lm-chip)] text-[var(--lm-ink)]">
              <t.icon className="w-13 h-13" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-[14px] font-medium truncate">{t.label}</span>
              <span className="block text-[12px] text-[var(--lm-ink-3)] truncate">{t.blurb}</span>
            </span>
          </span>
        </button>
      ))}
    </div>
  );
}
