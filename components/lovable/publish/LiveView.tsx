'use client';

import { brand } from '@/config/brand';
import { ArrowLeft, ArrowUpRight, ChevronDown, Globe, Link2, Mail, MessageCircle, MoreHorizontal, Share2, TrendingUp, X } from 'lucide-react';
import { hostOf } from '@/lib/cloud/sites-client';
import { LogoMark } from '../Logo';
import { AppIcon, copyText, CopyIcon, IconButton, Menu, MenuItem } from './parts';

/** Pages of other services that open with the link filled in. Nothing is sent until the person sends it there. */
const shareLinks = (url: string, title: string) => {
  const u = encodeURIComponent(url);
  const t = encodeURIComponent(title);
  return [
    { name: 'WhatsApp', icon: <MessageCircle />, href: `https://wa.me/?text=${t}%20${u}` },
    { name: 'Email', icon: <Mail />, href: `mailto:?subject=${t}&body=${u}` },
    { name: 'Facebook', icon: <Share2 />, href: `https://www.facebook.com/sharer/sharer.php?u=${u}` },
    { name: 'LinkedIn', icon: <Share2 />, href: `https://www.linkedin.com/sharing/share-offsite/?url=${u}` },
    { name: 'X', icon: <Share2 />, href: `https://x.com/intent/post?url=${u}&text=${t}` },
  ];
};

/** Right after an app went online: its address, sharing it, and how it looks in search */
export default function LiveView({
  url,
  title,
  description,
  icon,
  iconBase,
  hidden,
  onBack,
  onClose,
  onEdit,
  onVisitors,
  onDomain,
}: {
  url: string;
  title: string;
  description: string;
  icon?: string;
  iconBase?: string | null;
  /** Kept out of search engines: the preview says so */
  hidden: boolean;
  onBack: () => void;
  onClose: () => void;
  onEdit: () => void;
  onVisitors: () => void;
  onDomain: () => void;
}) {
  const canShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';
  return (
    <>
      <div className="flex items-center justify-between -mx-6 -mt-4">
        <IconButton label="Back" onClick={onBack}>
          <ArrowLeft className="w-16 h-16" />
        </IconButton>
        <IconButton label="Close" onClick={onClose}>
          <X className="w-16 h-16" />
        </IconButton>
      </div>
      <div className="flex flex-col items-center text-center -mt-14 pb-6">
        <LogoMark size={44} />
        <h2 className="mt-14 text-[19px] leading-[24px] font-semibold tracking-tight" role="status">
          Your website is live
        </h2>
        <div className="mt-4 flex items-center justify-center gap-2 max-w-full">
          <span className="min-w-0 break-words text-[13px] text-[var(--lm-ink-2)]">{hostOf(url)}</span>
          <CopyIcon text={url} label="Copy link" />
        </div>
        <div className="mt-12 flex flex-wrap justify-center gap-8">
          <Menu
            label="Share it"
            align="left"
            className="lm-btn lm-btn-outline !h-36 !px-14"
            button={
              <>
                Share it <ChevronDown className="w-14 h-14" />
              </>
            }
          >
            {(close) => (
              <>
                <MenuItem
                  icon={<Link2 />}
                  onClick={() => {
                    close();
                    void copyText(url, 'Link copied');
                  }}
                >
                  Copy link
                </MenuItem>
                {shareLinks(url, title).map((s) => (
                  <MenuItem key={s.name} icon={s.icon} href={s.href} onClick={close}>
                    {s.name}
                  </MenuItem>
                ))}
                {canShare && (
                  <MenuItem
                    icon={<MoreHorizontal />}
                    onClick={() => {
                      close();
                      // Closing the share window without choosing anything is not a failure
                      navigator.share({ title, url }).catch(() => {});
                    }}
                  >
                    More…
                  </MenuItem>
                )}
              </>
            )}
          </Menu>
          <a className="lm-btn lm-btn-dark !h-36 !px-14" href={url} target="_blank" rel="noopener noreferrer">
            Visit site <ArrowUpRight className="w-14 h-14" />
          </a>
        </div>
      </div>

      <section className="-mx-18 -mb-18 rounded-b-20 bg-[var(--lm-chip)] border-t border-[var(--lm-line)] p-18">
        <h3 className="text-[14px] font-semibold">Get more visitors</h3>
        <p className="mt-2 text-[13px] leading-[19px] text-[var(--lm-ink-2)]">{brand.shortName} can help people find your website.</p>
        <div className="mt-12 rounded-14 border border-[var(--lm-line)] bg-[var(--lm-raised)] p-12">
          <div className="flex items-start gap-10">
            <AppIcon icon={icon} base={iconBase} name={title} />
            <div className="flex-1 min-w-0">
              <div className="text-[15px] leading-[20px] lm-serp-title line-clamp-2 break-words">{title}</div>
              <div className="text-[12px] leading-[17px] text-[var(--lm-ok)] truncate">{hostOf(url)}</div>
            </div>
            <button type="button" className="lm-btn lm-btn-outline !h-28 !px-10 !text-[12px] shrink-0" onClick={onEdit} aria-label="Edit how your site appears in search">
              Edit
            </button>
          </div>
          <p className="mt-6 text-[12px] leading-[18px] text-[var(--lm-ink-2)] line-clamp-3">{description || 'Add a description to tell people what your site is about.'}</p>
          {hidden && <p className="mt-6 text-[12px] leading-[18px] text-[var(--lm-warn-ink)]">Your site is hidden from search engines, as you chose.</p>}
        </div>
        <div className="mt-12 flex flex-wrap gap-8">
          <button type="button" className="lm-btn lm-btn-outline" onClick={onVisitors}>
            <TrendingUp className="w-14 h-14" /> Get visitors
          </button>
          <button type="button" className="lm-btn lm-btn-outline" onClick={onDomain}>
            <Globe className="w-14 h-14" /> Get custom domain
          </button>
        </div>
      </section>
    </>
  );
}
