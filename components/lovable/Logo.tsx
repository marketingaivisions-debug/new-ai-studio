import Link from 'next/link';
import { brand } from '@/config/brand';

/*
 * Marketing AI Studio mark: a compass-rose north star on a deep blue-to-violet tile.
 * The long north-south rays make it a guiding star (a marketing team's "north star"),
 * the faceted rays catch light from the top left, and a soft glow sits behind them.
 *
 * Drawn on a 32x32 grid. The tile (gradient, sheen, glow) is CSS in styles/lumen.css (.lm-mark),
 * so the SVG needs no ids and any number of copies can share a page. app/icon.svg is the same
 * drawing as one file, for the browser tab.
 */
const DIAGONALS = 'M20.525 11.475L17.25 16L20.525 20.525L16 17.25L11.475 20.525L14.75 16L11.475 11.475L16 14.75Z';
const STAR = 'M16 4.8L17.626 14.374L24.2 16L17.626 17.626L16 27.2L14.374 17.626L7.8 16L14.374 14.374Z';
// The lit half of each ray: the left side of the vertical rays, the top side of the horizontal ones
const STAR_LIT = 'M16 4.8L14.374 14.374L16 16Z M24.2 16L17.626 14.374L16 16Z M16 27.2L16 16L14.374 17.626Z M7.8 16L16 16L14.374 14.374Z';

export function LogoMark({ size = 24 }: { size?: number }) {
  return (
    <span aria-hidden className="lm-mark" style={{ width: size, height: size }}>
      <svg width={size} height={size} viewBox="0 0 32 32">
        <path d={DIAGONALS} fill="#ffffff" fillOpacity={0.45} />
        <path d={STAR} fill="#d6d0ff" />
        <path d={STAR_LIT} fill="#ffffff" />
      </svg>
    </span>
  );
}

// "Marketing" from "Marketing AI Studio"; the short name gets the gradient
const kicker = brand.name.endsWith(brand.shortName) ? brand.name.slice(0, -brand.shortName.length).trim() : '';

/** The mark plus the name: "MARKETING" in spaced capitals, "AI Studio" in the blue-to-violet gradient. */
export default function Logo({ href = '/', showName = true }: { href?: string; showName?: boolean }) {
  return (
    <Link href={href} className="lm-logo" aria-label={`${brand.name} home`}>
      <LogoMark size={26} />
      {showName && (
        <span className="lm-wordmark">
          {kicker && <span className="lm-wordmark-kicker">{kicker}</span>}
          {kicker && ' '}
          <span className="lm-wordmark-name">{brand.shortName}</span>
        </span>
      )}
    </Link>
  );
}
