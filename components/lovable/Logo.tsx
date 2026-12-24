import Image from 'next/image';
import Link from 'next/link';
import { brand } from '@/config/brand';
import companyLogo from './brand/marketing-ai-os.webp';

/*
 * AI Studio mark (chat replies and loading screens): the four-pointed star of the company's logo inside its neon line.
 *
 * Drawn on a 32x32 grid. The neon line is the tile's background in styles/lumen.css (.lm-mark), so the SVG needs no ids
 * and any number of copies can share a page. The browser tab's picture is brandIcon in config/brand.ts.
 */
const STAR = 'M16 5.5L18.3 13.7L26.5 16L18.3 18.3L16 26.5L13.7 18.3L5.5 16L13.7 13.7Z';

export function LogoMark({ size = 24 }: { size?: number }) {
  return (
    <span aria-hidden className="lm-mark" style={{ width: size, height: size }}>
      <svg width={size} height={size} viewBox="0 0 32 32">
        <rect x={2} y={2} width={28} height={28} rx={8.2} fill="var(--brand-bg)" />
        <path d={STAR} fill="#ffffff" />
      </svg>
    </span>
  );
}

/** The product name, in the colours of the company's neon line. */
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
