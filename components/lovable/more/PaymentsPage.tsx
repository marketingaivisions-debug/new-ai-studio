'use client';

import { useRef, useState } from 'react';
import { toast } from 'sonner';
import { CreditCard, ExternalLink, Pencil, Plug, Plus, Settings2, ShoppingBag, Sparkles, Trash2, Upload } from 'lucide-react';
import { BackendError, notifyBackendChanged, ownerCall } from '@/lib/cloud/backend-client';
import { CONNECTORS } from '@/lib/cloud/connectors';
import { dateTime, minorFactor, money, num, readPrice, useOwner, type Order, type Payments, type PayMode, type PayProvider, type Product } from '@/lib/cloud/more-client';
import { confirmDialog } from '@/lib/ui/confirm';
import { TurnOnCloud, useMore } from './context';
import { Card, Empty, ErrorNote, Field, Loading, Modal, Note, Page, Pager, Pill, RefreshButton, Spinner, Switch, SwitchRow, Table, TD, TH } from './ui';

const PROVIDERS: Record<PayProvider, { name: string; text: string; test: string; link: string }> = {
  stripe: {
    name: 'Stripe',
    text: 'Cards and wallets, for businesses in many countries.',
    test: 'Pay with card 4242 4242 4242 4242, any later date and any three digits.',
    link: CONNECTORS.find((c) => c.id === 'stripe')?.docsUrl ?? 'https://dashboard.stripe.com/apikeys',
  },
  razorpay: {
    name: 'Razorpay',
    text: 'UPI, cards and net banking, for businesses in India.',
    test: 'Choose a test payment on Razorpay’s page; no money moves.',
    link: CONNECTORS.find((c) => c.id === 'razorpay')?.docsUrl ?? 'https://dashboard.razorpay.com/',
  },
};
const STATUS: Record<Order['status'], { label: string; tone: 'ok' | 'warn' | 'bad' | 'off' }> = {
  paid: { label: 'Paid', tone: 'ok' },
  pending: { label: 'Not paid yet', tone: 'warn' },
  failed: { label: 'Failed', tone: 'bad' },
  expired: { label: 'Expired', tone: 'off' },
};

/** More › Payments: products people can buy in the app, through the owner's own Stripe or Razorpay account */
export default function PaymentsPage() {
  const { backendId, ownSupabase, go, ask } = useMore();
  const on = ownSupabase ? null : backendId;
  const { data, error, reload, setData } = useOwner<Payments>('payments', on ? { appId: on } : null);
  const [keys, setKeys] = useState<'' | 'manage' | 'enable' | 'live'>('');
  const [editing, setEditing] = useState<Product | 'new' | null>(null);
  const [busy, setBusy] = useState('');

  if (ownSupabase || !backendId) {
    return (
      <Page title="Payments" guide="payments" sub="Sell products in your app and get paid on your own Stripe or Razorpay account. Buyers pay on their secure page, so you never handle card details. Try it in test mode first, then go live.">
        {ownSupabase ? (
          <Card>
            <Empty
              icon={<CreditCard className="w-20 h-20" />}
              title="This app uses your own Supabase project"
              action={
                <button type="button" className="lm-btn lm-btn-dark" onClick={() => go('connectors', 'keys')}>
                  <Plug className="w-14 h-14" /> Open Connectors
                </button>
              }
            >
              Products and orders on this page are kept in Studio Cloud. With your own project, connect Stripe or Razorpay under Connectors and ask the AI to add checkout.
            </Empty>
          </Card>
        ) : (
          <TurnOnCloud what="Products, prices and orders are kept there, so a visitor can’t change what they pay." />
        )}
      </Page>
    );
  }

  const has = (provider: PayProvider | null, mode: PayMode) => !!data?.keys.some((k) => k.provider === provider && k.mode === mode);
  const set = async (change: { enabled?: boolean; mode?: PayMode; provider?: PayProvider }, name: string) => {
    setBusy(name);
    try {
      await ownerCall('payments_set', { appId: backendId, ...change });
      await reload();
      notifyBackendChanged();
      return true;
    } catch (e) {
      if ((e as BackendError).code === 'key_needed') setKeys('live');
      else toast.error((e as Error).message);
      return false;
    } finally {
      setBusy('');
    }
  };
  const enable = async () => {
    if (!data!.keys.length) return setKeys('enable');
    const first = data!.keys[0];
    const ok = await set({ enabled: true, ...(has(data!.provider, data!.mode) ? {} : { provider: first.provider, mode: first.mode }) }, 'enabled');
    if (ok) toast.success('Payments is on');
  };
  const disable = async () => {
    if (await confirmDialog({ title: 'Turn payments off?', message: 'Nobody can buy in your app until you turn it on again. Products, orders and keys stay here.', confirmLabel: 'Turn off', danger: true })) set({ enabled: false }, 'enabled');
  };
  const toggle = async (p: Product) => {
    setData((d) => ({ ...d, products: d.products.map((x) => (x.id === p.id ? { ...x, active: !p.active } : x)) }));
    try {
      await ownerCall('save_product', { appId: backendId, id: p.id, name: p.name, description: p.description ?? '', price: p.price_minor / minorFactor(p.currency), currency: p.currency, image: p.image_url ?? '', active: !p.active });
    } catch (e) {
      toast.error((e as Error).message);
    }
    reload();
  };
  const remove = async (p: Product) => {
    if (!(await confirmDialog({ title: `Delete ${p.name}?`, message: 'It can’t be bought in your app any more. Orders people already placed stay.', confirmLabel: 'Delete', danger: true }))) return;
    try {
      await ownerCall('delete_product', { appId: backendId, id: p.id });
      reload();
    } catch (e) {
      toast.error((e as Error).message);
    }
  };
  const using = data?.provider ? PROVIDERS[data.provider] : null;
  const key = data?.keys.find((k) => k.provider === data.provider && k.mode === data.mode);

  return (
    <Page title="Payments" guide="payments" sub="Sell products in your app and get paid on your own Stripe or Razorpay account. Buyers pay on their secure page, so you never handle card details. Try it in test mode first, then go live.">
      {error && <ErrorNote text={error} onRetry={reload} />}
      {!data ? (
        !error && (
          <Card>
            <Loading label="Loading payments" />
          </Card>
        )
      ) : (
        <>
          <section className="lm-card overflow-hidden">
            <div className="p-18 flex flex-wrap items-center gap-14">
              <span className={`w-36 h-36 rounded-10 flex items-center justify-center shrink-0 ${data.enabled ? 'bg-[var(--lm-ok-bg)] text-[var(--lm-ok)]' : 'bg-[var(--lm-chip)] text-[var(--lm-ink-2)]'}`} aria-hidden>
                <CreditCard className="w-18 h-18" />
              </span>
              <div className="min-w-0 flex-1 basis-[260px]">
                <h3 className="text-[14px] font-semibold">{data.enabled ? 'Payments is enabled' : 'Payments is off'}</h3>
                <p className="mt-2 text-[13px] leading-[19px] text-[var(--lm-ink-2)]">
                  {data.enabled ? 'People can buy the products below in your app. Checkout always charges the price saved here.' : 'Turn it on to sell products. People pay on Stripe’s or Razorpay’s own page, and the money goes to your account there.'}
                </p>
              </div>
              <button type="button" className={`lm-btn ${data.enabled ? 'lm-btn-outline' : 'lm-btn-dark'}`} onClick={data.enabled ? disable : enable} disabled={!!busy}>
                {busy === 'enabled' && <Spinner />} {data.enabled ? 'Disable' : 'Enable'}
              </button>
            </div>
            {(data.enabled || data.keys.length > 0) && (
              // Side by side where both fit; the line between them is the grid's own colour showing through
              <div className="grid gap-px grid-cols-[repeat(auto-fit,minmax(min(270px,100%),1fr))] border-t border-[var(--lm-line)] bg-[var(--lm-line)]">
                <div className="p-18 flex items-center justify-between gap-12 bg-[var(--lm-surface)]">
                  <div className="min-w-0">
                    <div className="text-[13px] font-medium">Mode</div>
                    <div className="mt-2 text-[12px] leading-[17px] text-[var(--lm-ink-3)]">{data.mode === 'live' ? 'Real payments.' : 'No real money. Use test cards.'}</div>
                  </div>
                  <div className="lm-seg shrink-0" role="group" aria-label="Mode">
                    {(['test', 'live'] as const).map((m) => (
                      <button key={m} type="button" data-active={data.mode === m} aria-pressed={data.mode === m} disabled={!!busy} onClick={() => data.mode !== m && set({ mode: m }, 'mode')}>
                        {m === 'test' ? 'Test' : 'Live'}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="p-18 flex items-center justify-between gap-12 bg-[var(--lm-surface)]">
                  <div className="min-w-0">
                    <div className="text-[13px] font-medium">Payment method</div>
                    <div className="mt-2 flex items-center gap-6 text-[12px] text-[var(--lm-ink-3)] min-w-0">
                      <span className={`w-7 h-7 rounded-full shrink-0 ${key ? 'bg-[var(--lm-ok)]' : 'bg-[var(--lm-warn)]'}`} aria-hidden />
                      <span className="truncate">
                        {using?.name ?? 'Not chosen'} {key ? <span className="font-mono">{key.hint}</span> : using ? `· no ${data.mode} key yet` : ''}
                      </span>
                    </div>
                  </div>
                  <button type="button" className="lm-btn lm-btn-outline shrink-0" onClick={() => setKeys('manage')}>
                    <Settings2 className="w-14 h-14" /> Manage
                  </button>
                </div>
              </div>
            )}
          </section>
          {data.enabled && data.mode === 'test' && key && using && <Note>To try it: {using.test}</Note>}

          <Card
            title={
              <span className="inline-flex items-center gap-8">
                Payment products <Pill>{num(data.products.length)}</Pill>
              </span>
            }
            sub="What people can buy in your app."
            right={
              <button type="button" className="lm-btn lm-btn-dark" onClick={() => setEditing('new')}>
                <Plus className="w-14 h-14" /> Add product
              </button>
            }
          >
            {data.products.length ? (
              <>
                <ul className="mt-10 divide-y divide-[var(--lm-line)]">
                  {data.products.map((p) => (
                    <li key={p.id} className="flex items-center gap-12 py-10">
                      <Picture url={p.image_url} />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-8">
                          <span className="truncate text-[14px] font-medium">{p.name}</span>
                          {!p.active && <Pill>Hidden</Pill>}
                        </div>
                        {p.description && <div className="truncate text-[12px] text-[var(--lm-ink-3)]">{p.description}</div>}
                      </div>
                      <span className="shrink-0 text-[13px] font-medium tabular-nums">{money(p.price_minor, p.currency)}</span>
                      <Switch on={p.active} onChange={() => toggle(p)} label={`Sell ${p.name}`} />
                      <span className="shrink-0">
                        <button type="button" className="lm-btn lm-btn-ghost !h-28 !w-28 !px-0" onClick={() => setEditing(p)} aria-label={`Change ${p.name}`} title="Change">
                          <Pencil className="w-13 h-13" />
                        </button>
                        <button type="button" className="lm-btn lm-btn-ghost !h-28 !w-28 !px-0" onClick={() => remove(p)} aria-label={`Delete ${p.name}`} title="Delete">
                          <Trash2 className="w-13 h-13" />
                        </button>
                      </span>
                    </li>
                  ))}
                </ul>
                <div className="mt-8 flex flex-wrap items-center gap-10">
                  <button type="button" className="lm-btn lm-btn-outline" onClick={() => ask('Show my payment products in the app, each with a Buy button that opens checkout, and add a thank-you page for after paying.')}>
                    <Sparkles className="w-14 h-14" /> Ask AI to sell them in the app
                  </button>
                  <span className="text-[12px] text-[var(--lm-ink-3)]">Changes to products show in your app right away.</span>
                </div>
              </>
            ) : (
              <Empty
                icon={<ShoppingBag className="w-20 h-20" />}
                title="No products yet"
                action={
                  <button type="button" className="lm-btn lm-btn-dark" onClick={() => setEditing('new')}>
                    <Plus className="w-14 h-14" /> Add your first product
                  </button>
                }
              >
                <ol className="mt-6 text-left list-decimal pl-18 flex flex-col gap-4">
                  <li>Add a product here, with its price.</li>
                  <li>Ask the AI to sell it in your app.</li>
                  <li>People pay on {using?.name ?? 'Stripe'}’s page, and the order appears below.</li>
                </ol>
              </Empty>
            )}
          </Card>

          {(data.enabled || data.paid.length > 0) && <Orders appId={backendId} mode={data.mode} paid={data.paid} onFresh={reload} />}
        </>
      )}

      {editing && data && (
        <ProductDialog
          product={editing === 'new' ? null : editing}
          currencies={data.currencies}
          currency={data.products[data.products.length - 1]?.currency ?? (data.provider === 'razorpay' ? 'INR' : 'USD')}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            reload();
          }}
        />
      )}
      {keys && data && (
        <Keys
          why={keys}
          data={data}
          onClose={() => setKeys('')}
          onChanged={reload}
          onUse={async (provider) => {
            await set({ provider }, 'provider');
          }}
          onAdded={async (provider, mode) => {
            if (keys === 'enable') {
              if (await set({ enabled: true, provider, mode }, 'enabled')) toast.success('Payments is on', { description: 'Add a product, then ask the AI to sell it in your app.' });
              setKeys('');
            } else if (keys === 'live' && mode === 'live') {
              await set({ provider, mode }, 'mode');
              setKeys('');
            } else {
              await reload();
              notifyBackendChanged();
            }
          }}
        />
      )}
    </Page>
  );
}

function Picture({ url }: { url: string | null }) {
  const [broken, setBroken] = useState(false);
  return url && !broken ? (
    // The owner chooses the address; next/image would need a list of allowed hosts
    // eslint-disable-next-line @next/next/no-img-element
    <img src={url} alt="" className="w-40 h-40 rounded-8 object-cover bg-[var(--lm-chip)] shrink-0" referrerPolicy="no-referrer" onError={() => setBroken(true)} />
  ) : (
    <span className="w-40 h-40 rounded-8 bg-[var(--lm-chip)] inline-flex items-center justify-center shrink-0" aria-hidden>
      <ShoppingBag className="w-16 h-16 text-[var(--lm-ink-3)]" />
    </span>
  );
}

// ---------------------------------------------------------------- orders

function Orders({ appId, mode, paid, onFresh }: { appId: string; mode: PayMode; paid: Payments['paid']; onFresh: () => void }) {
  const [page, setPage] = useState(1);
  const { data, error, loading, reload } = useOwner<{ orders: Order[]; total: number }>('orders', { appId, mode, page, size: 10 });
  return (
    <Card
      title={mode === 'live' ? 'Orders' : 'Test orders'}
      sub={paid.length ? paid.map((p) => `${money(Number(p.amount_minor), p.currency)} from ${num(Number(p.count))} paid ${Number(p.count) === 1 ? 'order' : 'orders'}`).join(' · ') : 'Nothing has been paid yet.'}
      right={
        <RefreshButton
          loading={loading}
          onClick={async () => {
            await reload();
            onFresh();
          }}
        />
      }
    >
      {error && (
        <div className="mt-12">
          <ErrorNote text={error} onRetry={reload} />
        </div>
      )}
      {!data ? (
        !error && <Loading label="Loading orders" />
      ) : !data.orders.length ? (
        <p className="mt-12 text-[13px] text-[var(--lm-ink-3)]">{mode === 'live' ? 'Orders people place in your app appear here.' : 'Buy something in the preview with a test card, and it appears here.'}</p>
      ) : (
        <div className={`mt-6 transition-opacity ${loading ? 'opacity-60' : ''}`}>
          <Table label="Orders" minWidth={620}>
            <thead>
              <tr>
                {['Product', 'Customer', 'Amount', 'Status', 'Date'].map((h) => (
                  <th key={h} scope="col" className={TH}>
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.orders.map((o) => (
                <tr key={o.id}>
                  <td className={`${TD} max-w-[200px] truncate font-medium`}>
                    {o.quantity > 1 && `${o.quantity} × `}
                    {o.product_name}
                  </td>
                  <td className={`${TD} max-w-[200px]`}>
                    <div className="truncate">{o.customer_name || o.customer_email || <span className="text-[var(--lm-ink-3)]">—</span>}</div>
                    {o.customer_name && o.customer_email && <div className="truncate text-[12px] text-[var(--lm-ink-3)]">{o.customer_email}</div>}
                  </td>
                  <td className={`${TD} whitespace-nowrap tabular-nums`}>{money(Number(o.amount_minor), o.currency)}</td>
                  <td className={TD}>
                    <Pill tone={STATUS[o.status].tone}>{STATUS[o.status].label}</Pill>
                  </td>
                  <td className={`${TD} whitespace-nowrap text-[var(--lm-ink-2)]`}>{dateTime(o.paid_at ?? o.created_at)}</td>
                </tr>
              ))}
            </tbody>
          </Table>
          <Pager page={page} size={10} total={data.total} onPage={setPage} noun={data.total === 1 ? 'order' : 'orders'} />
        </div>
      )}
    </Card>
  );
}

// ---------------------------------------------------------------- one product

function ProductDialog({ product, currencies, currency: usual, onClose, onSaved }: { product: Product | null; currencies: string[]; currency: string; onClose: () => void; onSaved: () => void }) {
  const { backendId } = useMore();
  const [name, setName] = useState(product?.name ?? '');
  const [description, setDescription] = useState(product?.description ?? '');
  const [currency, setCurrency] = useState(product?.currency ?? usual);
  const [price, setPrice] = useState(product ? (product.price_minor / minorFactor(product.currency)).toFixed(minorFactor(product.currency) === 1 ? 0 : 2) : '');
  const minor = readPrice(price, currency);
  const [image, setImage] = useState(product?.image_url ?? '');
  const [active, setActive] = useState(product?.active ?? true);
  const [saving, setSaving] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const input = useRef<HTMLInputElement>(null);

  const upload = async (file: File | undefined) => {
    if (input.current) input.current.value = '';
    if (!file) return;
    setSending(true);
    setError('');
    try {
      const base64 = await new Promise<string>((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => resolve(String(r.result).split(',')[1] ?? '');
        r.onerror = () => reject(new Error('The picture could not be read.'));
        r.readAsDataURL(file);
      });
      const saved = await ownerCall<{ url: string }>('upload_file', { appId: backendId, bucket: 'uploads', name: file.name, type: file.type, base64 });
      setImage(saved.url);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSending(false);
    }
  };
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (minor === null) return;
    setSaving(true);
    setError('');
    try {
      await ownerCall('save_product', { appId: backendId, id: product?.id, name, description, price: minor / minorFactor(currency), currency, image, active });
      toast.success(product ? 'Product saved' : 'Product added');
      onSaved();
    } catch (err) {
      setError((err as Error).message);
      setSaving(false);
    }
  };

  return (
    <Modal open onClose={onClose} title={product ? 'Change product' : 'Add product'} sub={product ? 'A new price counts for the next checkout. Orders already placed keep theirs.' : undefined}>
      <form onSubmit={save} className="flex flex-col gap-14">
        <Field label="Name" hint="What people see on the page and on their receipt.">
          <input className="lm-input" placeholder="Yoga class, 10 sessions" required maxLength={120} value={name} onChange={(e) => setName(e.target.value)} autoFocus />
        </Field>
        <div className="flex gap-10">
          <div className="flex-1">
            <Field label="Price" hint={minor === null ? (price ? `Write it like ${money(149950, currency)}.` : '') : `People pay ${money(minor, currency)}.`}>
              <input className="lm-input tabular-nums" required inputMode="decimal" placeholder="19.00" maxLength={20} value={price} onChange={(e) => setPrice(e.target.value.replace(/[^\d.,\s]/g, ''))} />
            </Field>
          </div>
          <Field label="Currency">
            <select className="lm-input !w-[104px]" value={currency} onChange={(e) => setCurrency(e.target.value)}>
              {currencies.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          </Field>
        </div>
        <Field label="Description" optional>
          <textarea className="lm-input !h-auto py-8" placeholder="What is included, in one or two sentences" rows={2} maxLength={500} value={description} onChange={(e) => setDescription(e.target.value)} />
        </Field>
        <Field label="Picture" optional hint="Its address, or upload one.">
          <span className="flex gap-8">
            <input className="lm-input !text-[13px]" inputMode="url" placeholder="https://" maxLength={500} value={image} onChange={(e) => setImage(e.target.value)} />
            <button type="button" className="lm-btn lm-btn-outline !h-38" onClick={() => input.current?.click()} disabled={sending}>
              {sending ? <Spinner /> : <Upload className="w-14 h-14" />} Upload
            </button>
          </span>
        </Field>
        <input ref={input} type="file" accept="image/png,image/jpeg,image/webp,image/gif,image/avif" className="hidden" aria-label="Picture to upload" onChange={(e) => upload(e.target.files?.[0])} />
        <SwitchRow title="Sell it in the app" hint="Turn this off to hide the product without deleting it." on={active} onChange={setActive} />
        {error && (
          <p role="alert" className="text-[13px] text-[var(--lm-danger-ink)]">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-8">
          <button type="button" className="lm-btn lm-btn-outline" onClick={onClose}>
            Cancel
          </button>
          <button className="lm-btn lm-btn-dark" disabled={saving || sending || !name.trim() || minor === null}>
            {saving && <Spinner />} {product ? 'Save' : 'Add product'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

// ---------------------------------------------------------------- the owner's account at Stripe or Razorpay

function Keys({ why, data, onClose, onChanged, onUse, onAdded }: { why: 'manage' | 'enable' | 'live'; data: Payments; onClose: () => void; onChanged: () => void; onUse: (p: PayProvider) => Promise<void>; onAdded: (p: PayProvider, m: PayMode) => Promise<void> }) {
  const { backendId } = useMore();
  const [provider, setProvider] = useState<PayProvider>(data.provider ?? 'stripe');
  const [secret, setSecret] = useState('');
  const [keyId, setKeyId] = useState('');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const p = PROVIDERS[provider];
  const saved = (mode: PayMode) => data.keys.find((k) => k.provider === provider && k.mode === mode);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy('save');
    setError('');
    try {
      const r = await ownerCall<{ provider: PayProvider; mode: PayMode }>('payments_key', { appId: backendId, provider, secret: secret.trim(), keyId: keyId.trim() });
      setSecret('');
      setKeyId('');
      toast.success(`${p.name} ${r.mode} key added`);
      await onAdded(r.provider, r.mode);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy('');
    }
  };
  const remove = async (mode: PayMode) => {
    if (!(await confirmDialog({ title: `Remove the ${p.name} ${mode} key?`, message: data.provider === provider && data.mode === mode && data.enabled ? 'Checkout in your app stops working until you add another one.' : 'You can add it again at any time.', confirmLabel: 'Remove', danger: true }))) return;
    setBusy(mode);
    try {
      await ownerCall('payments_remove_key', { appId: backendId, provider, mode });
      onChanged();
      notifyBackendChanged();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy('');
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      width={520}
      title="Payment method"
      guide="payments"
      sub={why === 'enable' ? 'Choose where people pay. Start with a test key: you can try everything without real money.' : why === 'live' ? `Add your live ${p.name} key to take real payments.` : 'People pay on its page, and the money goes to your own account there.'}
    >
      <div className="grid sm:grid-cols-2 gap-8" role="radiogroup" aria-label="Payment method">
        {(Object.keys(PROVIDERS) as PayProvider[]).map((id) => (
          <label key={id} className={`rounded-12 border p-12 cursor-pointer ${provider === id ? 'border-[var(--brand-main)]' : 'border-[var(--lm-line)] hover:border-[var(--lm-line-2)]'}`}>
            <input
              type="radio"
              name="provider"
              className="lm-sr-only"
              checked={provider === id}
              onChange={() => {
                setProvider(id);
                setError('');
              }}
            />
            <span className="flex items-center gap-8 text-[14px] font-medium">
              {PROVIDERS[id].name} {data.provider === id && <Pill tone="ok">In use</Pill>}
            </span>
            <span className="block mt-2 text-[12px] leading-[17px] text-[var(--lm-ink-3)]">{PROVIDERS[id].text}</span>
          </label>
        ))}
      </div>

      <ul className="mt-14 rounded-12 border border-[var(--lm-line)] divide-y divide-[var(--lm-line)]">
        {(['test', 'live'] as const).map((mode) => {
          const k = saved(mode);
          return (
            <li key={mode} className="flex items-center gap-10 px-12 h-42 text-[13px]">
              <span className="w-[70px]">{mode === 'test' ? 'Test key' : 'Live key'}</span>
              <span className={`flex-1 truncate ${k ? 'font-mono text-[12px]' : 'text-[var(--lm-ink-3)]'}`}>{k?.hint ?? 'Not added'}</span>
              {k && (
                <button type="button" className="lm-btn lm-btn-ghost !h-28 !w-28 !px-0" onClick={() => remove(mode)} disabled={!!busy} aria-label={`Remove the ${mode} key`} title="Remove">
                  {busy === mode ? <Spinner /> : <Trash2 className="w-13 h-13" />}
                </button>
              )}
            </li>
          );
        })}
      </ul>

      <form onSubmit={save} className="mt-16 flex flex-col gap-12">
        {provider === 'razorpay' && (
          <Field label="Key id" tip="Like a user name for your Razorpay account. Find it in Razorpay under Account and settings, API keys. A key with rzp_test never moves real money.">
            <input className="lm-input font-mono !text-[13px]" placeholder="rzp_test_… or rzp_live_…" autoComplete="off" spellCheck={false} maxLength={100} value={keyId} onChange={(e) => setKeyId(e.target.value)} />
          </Field>
        )}
        <Field
          label={provider === 'stripe' ? 'Secret key' : 'Key secret'}
          error={error || undefined}
          hint={
            <>
              Stored encrypted, and never shown again or put in your app.{' '}
              <a className="inline-flex items-center gap-3 text-[var(--lm-accent-2)] hover:underline" href={p.link} target="_blank" rel="noopener noreferrer">
                Where do I find it? <ExternalLink className="w-11 h-11" />
              </a>
            </>
          }
        >
          <input className="lm-input font-mono !text-[13px]" type="password" placeholder={provider === 'stripe' ? 'sk_test_… or sk_live_…' : ''} autoComplete="new-password" spellCheck={false} maxLength={300} value={secret} onChange={(e) => setSecret(e.target.value)} />
        </Field>
        <div className="flex flex-wrap justify-end gap-8">
          {data.provider !== provider && (saved('test') || saved('live')) && (
            <button
              type="button"
              className="lm-btn lm-btn-outline mr-auto"
              disabled={!!busy}
              onClick={async () => {
                setBusy('use');
                await onUse(provider);
                setBusy('');
              }}
            >
              {busy === 'use' && <Spinner />} Use {p.name}
            </button>
          )}
          <button type="button" className="lm-btn lm-btn-outline" onClick={onClose}>
            {why === 'manage' ? 'Close' : 'Cancel'}
          </button>
          <button className="lm-btn lm-btn-dark" disabled={!!busy || !secret.trim() || (provider === 'razorpay' && !keyId.trim())}>
            {busy === 'save' && <Spinner />} {saved('test') || saved('live') ? 'Save key' : 'Add key'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
