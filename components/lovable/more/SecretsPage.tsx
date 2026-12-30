'use client';

import { brand } from '@/config/brand';
import { useState } from 'react';
import { toast } from 'sonner';
import { Info, KeyRound, Pencil, Plug, Plus, Sparkles, Trash2 } from 'lucide-react';
import { CONNECTORS, KEY_NAME, RESERVED_KEYS } from '@/lib/cloud/connectors';
import { cloudCall, syncPreviewEnv } from '@/lib/cloud/sites-client';
import { confirmDialog } from '@/lib/ui/confirm';
import { useMore } from './context';
import { HostingNotice, useAppSite } from './site';
import { Card, Empty, Loading, Note, Page, Pill, Spinner } from './ui';

interface Draft {
  name: string;
  value: string;
}

const KNOWN = new Set(CONNECTORS.flatMap((c) => c.fields.map((f) => f.key)));

/** More › Cloud › Secrets: keys for the app's server functions, kept with its site */
export default function SecretsPage() {
  const { go, ask } = useMore();
  const { site, loading, reload, ensure, checking, ready } = useAppSite();
  const [drafts, setDrafts] = useState<Draft[] | null>(null);
  const [saving, setSaving] = useState(false);
  const [removing, setRemoving] = useState('');
  const [error, setError] = useState('');

  const own = site?.site_connectors?.find((c) => c.connector === 'custom');
  const mine = [
    ...Object.entries(own?.secret_hints ?? {}).map(([name, hint]) => ({ name, shown: hint, open: false })),
    ...Object.entries(own?.public_values ?? {}).map(([name, value]) => ({ name, shown: value, open: true })),
  ].sort((a, b) => a.name.localeCompare(b.name));
  const theirs = (site?.site_connectors ?? [])
    .filter((c) => c.connector !== 'custom')
    .flatMap((c) => {
      const service = CONNECTORS.find((d) => d.id === c.connector)?.name ?? c.connector;
      return [...Object.entries(c.secret_hints ?? {}), ...Object.entries(c.public_values ?? {})].map(([name, shown]) => ({ name, shown, service }));
    })
    .sort((a, b) => a.name.localeCompare(b.name));

  const set = (i: number, change: Partial<Draft>) => setDrafts((d) => d!.map((x, j) => (j === i ? { ...x, ...change } : x)));
  const close = () => {
    setDrafts(null);
    setError('');
  };
  const filled = (drafts ?? []).filter((d) => d.name.trim() || d.value);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const values: Record<string, string> = {};
    for (const d of filled) {
      const name = d.name.trim();
      if (!KEY_NAME.test(name)) return setError(`“${name || 'A secret without a name'}” can’t be used. Names have capital letters, numbers and _, for example MY_API_KEY.`);
      if (RESERVED_KEYS.test(name)) return setError(`${name} starts with a word the hosting keeps for itself. Choose another name.`);
      if (KNOWN.has(name)) return setError(`${name} belongs to a service in Connectors. Connect it there, so ${brand.shortName} also knows how to use it.`);
      if (!d.value.trim()) return setError(`Enter a value for ${name}.`);
      if (name in values) return setError(`${name} is here twice.`);
      values[name] = d.value;
    }
    setSaving(true);
    setError('');
    try {
      const home = await ensure();
      const res = await cloudCall<{ public_values: Record<string, string>; needsRepublish: boolean }>('set_connector', { siteId: home.id, connector: 'custom', values });
      const open = Object.fromEntries(Object.entries(res.public_values).filter(([k]) => k.startsWith('VITE_') && k in values));
      if (Object.keys(open).length) void syncPreviewEnv(open); // the preview follows on its own
      const names = Object.keys(values);
      toast.success(names.length > 1 ? `${names.length} secrets saved` : `${names[0]} saved`, {
        description: res.needsRepublish ? 'Publish again to use it on your live site.' : 'It will be used when you publish.',
        action: { label: 'Use it', onClick: () => ask(`Use the secret ${names.join(', ')} in a server function of my app to `) },
      });
      await reload();
      close();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const remove = async (name: string, open: boolean) => {
    if (!site || !(await confirmDialog({ title: `Delete ${name}?`, message: 'Server functions that read it stop working after the next time you publish. Its value can’t be shown again.', confirmLabel: 'Delete', danger: true }))) return;
    setRemoving(name);
    try {
      await cloudCall('remove_secret', { siteId: site.id, key: name });
      if (open) void syncPreviewEnv({}, [name]);
      toast.success(`${name} deleted`);
      await reload();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setRemoving('');
    }
  };

  return (
    <Page
      title="Secrets"
      guide="secrets"
      sub="A safe place for the keys your app needs to use other services, such as email or maps. Only the server part of your app can read them. Visitors never can, so nobody can use a key at your cost."
      actions={
        ready && (
          <button type="button" className="lm-btn lm-btn-dark" onClick={() => setDrafts([{ name: '', value: '' }])} disabled={!!drafts}>
            <Plus className="w-14 h-14" /> Add secret
          </button>
        )
      }
    >
      {drafts && (
        <Card title={mine.some((m) => m.name === drafts[0]?.name) ? 'Change secret' : drafts.length > 1 ? 'Add secrets' : 'Add new secret'}>
          <form onSubmit={save} className="mt-12 flex flex-col gap-10">
            {drafts.map((d, i) => (
              <div key={i} className="flex flex-wrap sm:flex-nowrap items-center gap-8">
                <input
                  className="lm-input !h-36 font-mono !text-[12px] sm:flex-1"
                  placeholder="WEATHER_API_KEY"
                  aria-label="Name"
                  autoComplete="off"
                  spellCheck={false}
                  maxLength={64}
                  value={d.name}
                  onChange={(e) => set(i, { name: e.target.value.toUpperCase().replace(/[^A-Z0-9_]+/g, '_') })}
                  autoFocus={!d.name}
                />
                <input
                  className="lm-input !h-36 font-mono !text-[12px] sm:flex-1"
                  placeholder="Paste the key here"
                  aria-label={`Value of ${d.name || 'the secret'}`}
                  type={d.name.startsWith('VITE_') ? 'text' : 'password'}
                  autoComplete="new-password"
                  spellCheck={false}
                  maxLength={4000}
                  value={d.value}
                  onChange={(e) => set(i, { value: e.target.value })}
                  autoFocus={!!d.name}
                />
                <button type="button" className="lm-btn lm-btn-ghost !h-36 !w-36 !px-0" onClick={() => (drafts.length > 1 ? setDrafts(drafts.filter((_, j) => j !== i)) : close())} aria-label={`Leave out ${d.name || 'this secret'}`} title="Leave out">
                  <Trash2 className="w-14 h-14" />
                </button>
              </div>
            ))}
            <p className="text-[12px] leading-[18px] text-[var(--lm-ink-3)]">
              Use the name the service gives in its instructions, in capital letters, numbers and _. Server functions read it as <span className="font-mono">process.env.{drafts[0]?.name || 'NAME'}</span>. A name that starts with <span className="font-mono">VITE_</span> is public: everyone can see it in the browser.
            </p>
            {error && (
              <p role="alert" className="text-[13px] text-[var(--lm-danger-ink)]">
                {error}
              </p>
            )}
            <div className="flex flex-wrap items-center gap-8 pt-10 border-t border-[var(--lm-line)]">
              <button type="button" className="lm-btn lm-btn-ghost" onClick={() => setDrafts([...drafts, { name: '', value: '' }])} disabled={drafts.length >= 20}>
                <Plus className="w-14 h-14" /> Add another
              </button>
              <button type="button" className="lm-btn lm-btn-outline ml-auto" onClick={close}>
                Cancel
              </button>
              <button className="lm-btn lm-btn-dark" disabled={saving || !filled.length}>
                {saving && <Spinner />} Save
              </button>
            </div>
          </form>
        </Card>
      )}

      {checking || (loading && !site) ? (
        <Card>
          <Loading label="Loading secrets" />
        </Card>
      ) : !ready ? (
        <HostingNotice what="Secrets are kept with your app’s site, out of the code and out of the browser." />
      ) : (
        <>
          <Card>
            {mine.length ? (
              <ul className="divide-y divide-[var(--lm-line)] -my-8">
                {mine.map((m) => (
                  <li key={m.name} className="flex items-center gap-12 py-10">
                    <KeyRound className="w-14 h-14 shrink-0 text-[var(--lm-ink-3)]" aria-hidden />
                    <span className="min-w-0 flex-1 sm:flex sm:items-center sm:gap-16">
                      <span className="flex items-center gap-8 min-w-0 sm:w-1/2">
                        <span className="font-mono text-[12px] font-medium truncate">{m.name}</span>
                        {m.open && <Pill title="Everyone can see it in the browser">Public</Pill>}
                      </span>
                      <span className="block font-mono text-[12px] text-[var(--lm-ink-3)] truncate">{m.shown}</span>
                    </span>
                    <span className="shrink-0">
                      <button type="button" className="lm-btn lm-btn-ghost !h-28 !w-28 !px-0" onClick={() => setDrafts([{ name: m.name, value: m.open ? m.shown : '' }])} disabled={!!drafts || !!removing} aria-label={`Change ${m.name}`} title="Change">
                        <Pencil className="w-13 h-13" />
                      </button>
                      <button type="button" className="lm-btn lm-btn-ghost !h-28 !w-28 !px-0" onClick={() => remove(m.name, m.open)} disabled={!!removing} aria-label={`Delete ${m.name}`} title="Delete">
                        {removing === m.name ? <Spinner /> : <Trash2 className="w-13 h-13" />}
                      </button>
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <Empty icon={<KeyRound className="w-20 h-20" />} title="No secrets yet">
                Secrets are for keys that other services give you. If your app uses one, press Add secret, then ask the AI to use it by its name. Without such a service, you can leave this empty.
              </Empty>
            )}
          </Card>
          {theirs.length > 0 && (
            <Card
              title="From Connectors"
              sub="Your server functions can read these too."
              right={
                <button type="button" className="lm-btn lm-btn-outline" onClick={() => go('connectors')}>
                  <Plug className="w-14 h-14" /> Manage
                </button>
              }
            >
              <ul className="mt-10 divide-y divide-[var(--lm-line)] -mb-8">
                {theirs.map((t) => (
                  <li key={t.name} className="flex items-center gap-12 py-10">
                    <span className="min-w-0 flex-1 font-mono text-[12px] truncate">{t.name}</span>
                    <span className="font-mono text-[12px] text-[var(--lm-ink-3)] truncate max-w-[40%]">{t.shown}</span>
                    <Pill>{t.service}</Pill>
                  </li>
                ))}
              </ul>
            </Card>
          )}
          <Note icon={<Info className="w-13 h-13" />}>
            Values are stored encrypted with your site and can’t be read back: {brand.shortName} keeps only the last 4 characters. Changes reach your live site the next time you publish.{' '}
            <button type="button" className="underline underline-offset-2 hover:text-[var(--lm-ink)]" onClick={() => ask('Add a server function to my app that ')}>
              <Sparkles className="inline w-11 h-11 -mt-2" /> Ask AI to use one
            </button>
          </Note>
        </>
      )}
    </Page>
  );
}
