import Image from 'next/image';
import Link from 'next/link';
import { brand } from '@/config/brand';
import companyLogo from './brand/marketing-ai-os.webp';

/*
 * AI Studio mark (chat replies and loading screens): a compass-rose north star on a deep blue-to-violet tile.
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

/** The product name, "AI Studio", in the blue-to-violet gradient. */
export default function Logo({ href = '/' }: { href?: string }) {
  return (
    <Link href={href} className="lm-logo" aria-label={`${brand.name} home`}>
      <span className="lm-wordmark-name">{brand.name}</span>
    </Link>
  );
}

/**
 * The product and who makes it, for the sign-in pages: "AI Studio" large, "from" and the company's logo under it.
 * The picture is imported (not in /public) so it also loads before signing in.
 */
export function BrandLockup({ href = '/' }: { href?: string }) {
  return (
    <Link href={href} className="lm-logo lm-lockup" aria-label={`${brand.name} from ${brand.company}, home`}>
      <span className="lm-wordmark-name">{brand.name}</span>
      <span className="lm-lockup-from">
        from
        <Image src={companyLogo} alt="" className="lm-lockup-company" unoptimized priority />
      </span>
    </Link>
  );
}
