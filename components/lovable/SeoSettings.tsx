'use client';

import { useState } from 'react';
import { toast } from 'sonner';
import { Loader2 } from 'lucide-react';
import type { SiteSeo } from '@/lib/cloud/seo';
import { Field } from './more/ui';
import { hostOf, primaryUrl, saveSeo, type Site } from '@/lib/cloud/sites-client';

/** How a site appears in search and when it is shared. Used in More, SEO and on the Sites page. */

/** The site's saved settings with what is being typed on top, so reloading the site keeps the typing */
export function useSeoDraft(site: Site | null, { ensure, onSaved }: { ensure?: () => Promise<Site>; onSaved: () => unknown }) {
  const [draft, setDraft] = useState<SiteSeo>({});
  const [saving, setSaving] = useState(false);
  const saved: SiteSeo = site?.seo ?? {};
  const dirty = (Object.keys(draft) as (keyof SiteSeo)[]).some((k) => draft[k] !== (saved[k] ?? (k === 'noindex' ? undefined : '')));

  async function save() {
    setSaving(true);
    try {
      const target = site ?? (await ensure?.());
      if (!target) return;
      await saveSeo(target.id, { ...(target.seo ?? {}), ...draft });
      await onSaved();
      setDraft({});
      toast.success('SEO saved', { description: 'It goes live the next time you publish.' });
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return { seo: { ...saved, ...draft } as SiteSeo, set: (k: keyof SiteSeo, v: string | boolean) => setDraft((d) => ({ ...d, [k]: v })), dirty, saving, save };
}

/** The app as a search result. `own` is what its start page says where a setting is empty. */
export function SearchPreview({ seo, own, name, url, className = '' }: { seo: SiteSeo; own?: SiteSeo | null; name: string; url: string; className?: string }) {
  return (
    <div className={`rounded-14 border border-[var(--lm-line)] p-14 min-w-0 ${className}`}>
      <div className="text-[11px] text-[var(--lm-ink-3)] font-medium">Search preview</div>
      <div className="mt-8 flex items-center gap-10 min-w-0">
        <span className="w-28 h-28 rounded-full bg-[var(--lm-chip)] flex items-center justify-center shrink-0 text-[12px] font-semibold uppercase" aria-hidden>
          {name.trim().slice(0, 1) || 'A'}
        </span>
        <span className="min-w-0">
          <span className="block text-[13px] leading-[17px] truncate">{name}</span>
          <span className="block text-[12px] leading-[16px] lm-serp-url truncate">{hostOf(url) || 'your-site.vercel.app'}</span>
        </span>
      </div>
      <div className="mt-8 text-[18px] leading-[24px] lm-serp-title truncate">{seo.title || own?.title || name}</div>
      <div className="mt-2 text-[13px] leading-[19px] lm-serp-url line-clamp-2">{seo.description || own?.description || 'Add a description to tell people what your site is about.'}</div>
    </div>
  );
}

export function SeoFields({ draft, own, name }: { draft: ReturnType<typeof useSeoDraft>; own?: SiteSeo | null; name: string }) {
  const { seo, set, dirty, saving, save } = draft;
  return (
    <form
      className="flex flex-col gap-12"
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
    >
      <label className="block">
        <span className="text-[13px] font-medium">Page title</span>
        <span className="block mt-2 text-[12px] leading-[17px] text-[var(--lm-ink-3)]">The blue line people click in Google, and the name on the browser tab. Say what you offer and where.</span>
        <input className="lm-input mt-6" maxLength={70} value={seo.title ?? ''} onChange={(e) => set('title', e.target.value)} placeholder={own?.title || name} />
        <span className="text-[11px] text-[var(--lm-ink-3)]">{(seo.title ?? '').length}/60 recommended</span>
      </label>
      <label className="block">
        <span className="text-[13px] font-medium">Description</span>
        <span className="block mt-2 text-[12px] leading-[17px] text-[var(--lm-ink-3)]">The short text under the title in Google. Give people a reason to click.</span>
        <textarea
          className="lm-input mt-6 !h-[84px] py-8 resize-none"
          maxLength={300}
          value={seo.description ?? ''}
          onChange={(e) => set('description', e.target.value)}
          placeholder={own?.description || 'One or two sentences about your site'}
        />
        <span className="text-[11px] text-[var(--lm-ink-3)]">{(seo.description ?? '').length}/160 recommended</span>
      </label>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-12">
        <Field label="Share image URL" tip="The picture shown when someone shares your link on WhatsApp, Facebook or LinkedIn. Use a wide one, 1200 by 630 pixels, and paste its web address.">
          <input className="lm-input" value={seo.image ?? ''} onChange={(e) => set('image', e.target.value)} placeholder={own?.image || 'https://… (1200×630)'} />
        </Field>
        <Field label="Favicon" tip="The tiny picture on the browser tab, usually your logo. Give a square picture’s address, or ask the AI to make one.">
          <input className="lm-input" value={seo.favicon ?? ''} onChange={(e) => set('favicon', e.target.value)} placeholder={own?.favicon?.startsWith('data:') ? 'From your app' : own?.favicon || '/favicon.png or https://…'} />
        </Field>
        <Field label="Language" tip="The short code of the language your site is written in: en for English, hi for Hindi, gu for Gujarati. It helps Google show your site to the right people.">
          <input className="lm-input" value={seo.language ?? ''} onChange={(e) => set('language', e.target.value)} placeholder={own?.language || 'en'} maxLength={5} />
        </Field>
        <label className="flex items-center gap-8 sm:mt-24 text-[13px]">
          <input type="checkbox" className="accent-[var(--brand-main)]" checked={seo.noindex ?? !!own?.noindex} onChange={(e) => set('noindex', e.target.checked)} />
          Hide from search engines
        </label>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-12">
        <p className="flex-1 min-w-[220px] text-[12px] leading-[18px] text-[var(--lm-ink-3)]">
          Empty fields use what your app says. Every publish also adds social sharing cards, <span className="font-mono">robots.txt</span> and <span className="font-mono">sitemap.xml</span>.
        </p>
        <button className="lm-btn lm-btn-dark !h-36 !px-16" disabled={saving || !dirty}>
          {saving && <Loader2 className="w-14 h-14 animate-spin" />} Save SEO
        </button>
      </div>
    </form>
  );
}

/** The preview and the fields of one site, for the Sites page */
export function SeoSection({ site, onSaved }: { site: Site; onSaved: () => unknown }) {
  const draft = useSeoDraft(site, { onSaved });
  return (
    <div className="flex flex-col gap-14">
      <SearchPreview seo={draft.seo} name={site.name} url={primaryUrl(site)} />
      <SeoFields draft={draft} name={site.name} />
    </div>
  );
}
