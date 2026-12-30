'use client';

import InfoTip from '@/components/lovable/guide/InfoTip';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Check, Copy, ExternalLink, Globe, Image as ImageIcon, MonitorCheck, Network, PencilLine, Rocket } from 'lucide-react';
import { SearchPreview, SeoFields, useSeoDraft } from '@/components/lovable/SeoSettings';
import type { SiteSeo } from '@/lib/cloud/seo';
import { primaryUrl } from '@/lib/cloud/sites-client';
import { useMore } from './context';
import { HostingNotice, useAppSite } from './site';
import { Card, Loading, Page, Pill } from './ui';

const ASK_DETAILS = 'Update the page title and the meta description in index.html so they describe this app well on Google and in shared links. Keep the title under 60 characters and the description under 160.';
const ASK_ICON = 'Design a favicon for this app: a simple SVG icon that fits its style and stays clear at a small size. Save it as public/favicon.svg and use it in index.html.';

/** What the app's start page says about itself. Read again when its files change. */
function usePageDetails() {
  const { sandbox, building } = useMore();
  const [details, setDetails] = useState<SiteSeo | null>(null);
  useEffect(() => {
    let stop = false;
    if (!sandbox.id || building) return;
    fetch('/api/cloud/page-details')
      .then((r) => (r.ok ? r.json() : null))
      .then((r) => !stop && setDetails(r?.details ?? null))
      .catch(() => {});
    return () => {
      stop = true;
    };
  }, [sandbox.id, building]);
  return details;
}

interface Pages {
  written: string[];
  left: { page: string; why: string }[];
}

/** The pages the host wrote out the last time the site was published */
function useWrittenPages(url: string, publishedAt?: string | null) {
  const [pages, setPages] = useState<Pages | null>(null);
  useEffect(() => {
    let stop = false;
    setPages(null);
    if (!url || !publishedAt) return;
    fetch(`${url}/studio/pages.json?at=${encodeURIComponent(publishedAt)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((r) => !stop && Array.isArray(r?.written) && Array.isArray(r?.left) && setPages(r))
      .catch(() => {});
    return () => {
      stop = true;
    };
  }, [url, publishedAt]);
  return pages;
}

function Written({ pages }: { pages: Pages }) {
  const all = pages.written.length + pages.left.length;
  return (
    <details className="mt-14 rounded-12 border border-[var(--lm-line)] px-14 py-10 text-[13px]">
      <summary className="cursor-pointer text-[var(--lm-ink-2)]">
        <span className="text-[var(--lm-ink)] font-medium">{pages.written.length === all ? (all === 1 ? 'Your page was' : `All ${all} pages were`) : `${pages.written.length} of ${all} pages were`}</span> written out at the last publish
      </summary>
      <ul className="mt-8 flex flex-col gap-6 text-[12px] leading-[18px] max-h-[220px] overflow-y-auto lm-scroll">
        {pages.left.map((p) => (
          <li key={p.page}>
            <span className="font-mono">{p.page}</span> <span className="text-[var(--lm-ink-3)]">opens as usual, but its text only shows once the app runs. {p.why}</span>
          </li>
        ))}
        {pages.written.map((p) => (
          <li key={p} className="font-mono text-[var(--lm-ink-2)]">
            {p}
          </li>
        ))}
      </ul>
    </details>
  );
}

function Step({ icon, title, children, action }: { icon: React.ReactNode; title: string; children: React.ReactNode; action: React.ReactNode }) {
  return (
    <li className="flex flex-wrap items-center gap-x-14 gap-y-10 py-16 first:pt-0 last:pb-0 border-b border-[var(--lm-line)] last:border-0">
      <span className="w-34 h-34 rounded-10 bg-[var(--lm-chip)] text-[var(--lm-ink-2)] flex items-center justify-center shrink-0" aria-hidden>
        {icon}
      </span>
      <div className="flex-1 min-w-[220px]">
        <h4 className="text-[14px] font-medium">{title}</h4>
        <div className="mt-2 text-[13px] leading-[19px] text-[var(--lm-ink-2)]">{children}</div>
      </div>
      <div className="flex items-center gap-8">{action}</div>
    </li>
  );
}

export default function SeoPage() {
  const { ask, projectName, publish } = useMore();
  const { site, reload, ensure, checking, ready } = useAppSite();
  const own = usePageDetails();
  const draft = useSeoDraft(site, { ensure, onSaved: reload });
  const url = site ? primaryUrl(site) : '';
  const pages = useWrittenPages(url, site?.last_deployed_at);
  const name = site?.name || projectName;
  const hidden = site?.seo?.noindex ?? !!own?.noindex;

  const copy = (text: string, what: string) =>
    navigator.clipboard.writeText(text).then(
      () => toast.success(`${what} copied`),
      () => toast.error('Your browser did not allow copying.'),
    );

  return (
    <Page title="SEO" guide="seo" sub="Help people find your site in Google and AI search, and decide how it looks when someone shares the link. A clear title and description are the best place to start." badge={hidden ? <Pill tone="warn">Hidden from search engines</Pill> : undefined}>
      <Card title={<>Pre-rendering is built in <InfoTip about="Pre-rendering">Pre-rendering saves each page as finished text and pictures. Search engines often can’t wait for an app to start, so without this they may see an empty page.</InfoTip></>} sub="Each time you publish, every page is also saved as finished HTML. Search engines and AI assistants read it without running your app.">
        <ul className="mt-12 flex flex-col gap-8 text-[13px] leading-[19px] text-[var(--lm-ink-2)]">
          {['Crawlers see your real text, not an empty page', 'Nothing to turn on, and no extra step when you publish', 'Every page has its own address in your sitemap'].map((t) => (
            <li key={t} className="flex items-start gap-8">
              <Check className="w-14 h-14 mt-3 shrink-0 text-[var(--lm-ok)]" aria-hidden /> {t}
            </li>
          ))}
        </ul>
        {pages && <Written pages={pages} />}
      </Card>

      <Card>
        {/* Side by side only where the card, not the screen, is wide enough for both */}
        <div className="grid grid-cols-[repeat(auto-fit,minmax(220px,1fr))] gap-18 items-start">
          <div>
            <h3 className="text-[14px] font-semibold leading-[20px]">How your site appears</h3>
            <p className="mt-2 text-[13px] leading-[19px] text-[var(--lm-ink-2)]">Ask AI to update your site details or icon, or fill them in below.</p>
            <div className="mt-14 flex flex-col items-start gap-8">
              <button type="button" className="lm-btn lm-btn-outline" onClick={() => ask(ASK_DETAILS)}>
                <PencilLine className="w-14 h-14" /> Ask AI to edit meta details
              </button>
              <button type="button" className="lm-btn lm-btn-outline" onClick={() => ask(ASK_ICON)}>
                <ImageIcon className="w-14 h-14" /> Ask AI to edit favicon
              </button>
            </div>
          </div>
          <SearchPreview seo={draft.seo} own={own} name={name} url={url} />
        </div>
        {(checking || ready) && (
          <div className="mt-18 pt-18 border-t border-[var(--lm-line)]">{checking ? <Loading label="Loading your site’s settings" /> : <SeoFields draft={draft} own={own} name={name} />}</div>
        )}
      </Card>
      {!checking && !ready && <HostingNotice what="Your own title, description and share image are saved with your published site." />}

      <section className="flex flex-col gap-12">
        <div>
          <h3 className="text-[16px] font-semibold tracking-tight">Improve your SEO</h3>
          <p className="mt-2 text-[13px] text-[var(--lm-ink-2)]">Complete these steps to improve your search engine visibility.</p>
        </div>
        <Card>
          <ul>
            <Step
              icon={<MonitorCheck className="w-16 h-16" />}
              title="Verify your site is live"
              action={
                url ? (
                  <button type="button" className="lm-btn lm-btn-outline" onClick={() => copy(url, 'Link')}>
                    <Copy className="w-14 h-14" /> Copy website link
                  </button>
                ) : (
                  <button type="button" className="lm-btn lm-btn-outline" onClick={publish}>
                    <Rocket className="w-14 h-14" /> Publish
                  </button>
                )
              }
            >
              {url ? 'Open it in a private window to check that everyone can see your site.' : 'Publish your app first, so search engines have something to find.'}
            </Step>
            <Step
              icon={<Network className="w-16 h-16" />}
              title="Submit sitemap to Search Console"
              action={
                <>
                  {url && !hidden && (
                    <button type="button" className="lm-btn lm-btn-outline" onClick={() => copy(`${url}/sitemap.xml`, 'Sitemap address')}>
                      <Copy className="w-14 h-14" /> Copy sitemap
                    </button>
                  )}
                  <a className="lm-btn lm-btn-ghost" href="https://support.google.com/webmasters/answer/7451001" target="_blank" rel="noopener noreferrer">
                    Learn how <ExternalLink className="w-14 h-14" />
                  </a>
                </>
              }
            >
              {hidden ? 'Your site is hidden from search engines, so it has no sitemap now.' : 'A sitemap is a list of your pages. Search Console is Google’s free tool for site owners. Google finds your pages sooner when you give it the list.'}
              {url && !hidden && (
                <span className="mt-4 flex items-center gap-6 text-[12px] text-[var(--lm-ink-3)] min-w-0">
                  <Globe className="w-12 h-12 shrink-0" aria-hidden /> <span className="truncate">{url.replace(/^https:\/\//, '')}/sitemap.xml</span>
                </span>
              )}
            </Step>
          </ul>
        </Card>
      </section>
    </Page>
  );
}
