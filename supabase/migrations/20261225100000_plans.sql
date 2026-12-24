-- Plans: Core, Pro and Existing GoHighLevel User, with token limits, extra tokens and Razorpay payments.
--
-- * Everything here waits for one switch (plan_settings.enabled, Admin -> Plans & payments). While it is off, AI Studio
--   works exactly as before.
-- * With it on, every customer has a plan: the one an admin gave them or they paid for, Core during a free trial, or
--   none, and then they choose one before they can build. Admin roles have no plan and no plan rules.
-- * A plan sets the tokens for each month and for each usage window (a number of hours), which AI STUDIO models it has,
--   whether people may use their own AI key or subscription, and whether every connector is open. A person's own limits
--   (company_ai_limits) still win over their plan's.
-- * Extra tokens are paid up front, kept in token_balances, never expire, and are used once a limit is reached.
-- * Only the lumen-billing function (service role) can note a payment. Its Razorpay keys are in Vault.
-- * Money is in paise (100 paise = 1 rupee), and every price includes GST. Each payment gets a GST invoice with its own
--   number; the seller's and the buyer's details are copied into it, so later changes never alter an old invoice.

-- 1. Tables
create table if not exists public.plans (
  id text primary key check (id ~ '^[a-z][a-z0-9_]{1,30}$'),
  name text not null check (char_length(name) between 1 and 60),
  tagline text not null default '' check (char_length(tagline) <= 160),
  sort integer not null default 0,
  -- People can buy it themselves; otherwise only an admin gives it
  for_sale boolean not null default false,
  popular boolean not null default false,
  -- Charged on its own by Razorpay every month, 3 months, 6 months or year; 0: not offered for that period
  price_month integer not null default 0 check (price_month between 0 and 100000000),
  price_quarter integer not null default 0 check (price_quarter between 0 and 1000000000),
  price_half integer not null default 0 check (price_half between 0 and 1000000000),
  price_year integer not null default 0 check (price_year between 0 and 1000000000),
  monthly_tokens bigint check (monthly_tokens is null or monthly_tokens between 1000 and 100000000000),
  -- Tokens in each usage window, and how many hours the window is; empty tokens: no hourly limit
  window_tokens bigint check (window_tokens is null or window_tokens between 1000 and 10000000000),
  window_hours integer not null default 5 check (window_hours between 1 and 168),
  window_hours_year integer not null default 5 check (window_hours_year between 1 and 168),
  -- Price of a million extra tokens for people on a yearly plan, and for everyone else
  extra_month integer not null default 49900 check (extra_month between 100 and 10000000),
  extra_year integer not null default 49900 check (extra_year between 100 and 10000000),
  own_ai boolean not null default false,
  all_connectors boolean not null default false,
  tiers text[] not null default array['core'] check (tiers <@ array['core', 'pro'] and cardinality(tiers) > 0),
  year_perks text[] not null default '{}',
  updated_at timestamptz not null default now()
);

create table if not exists public.plan_settings (
  id boolean primary key default true check (id),
  enabled boolean not null default false,
  -- What people without every connector may use: names (letters and digits only), and words in a connector's category
  free_connectors text[] not null default '{}',
  free_categories text[] not null default '{}',
  razorpay_key_id text,
  razorpay_secret uuid,
  razorpay_webhook uuid,
  -- Our own business, as printed on invoices: name, address, state (2-digit GST code), gstin, sac, rate, prefix, email
  seller jsonb,
  updated_at timestamptz not null default now()
);

create table if not exists public.plan_members (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  plan_id text not null references public.plans(id),
  period text not null default 'month' check (period in ('month', 'quarter', 'half', 'year')),
  started_at timestamptz not null default now(),
  -- Paid (or given) until; empty: no end
  until timestamptz,
  source text not null default 'admin' check (source in ('admin', 'razorpay')),
  subscription_id text,
  cancel_at_end boolean not null default false,
  -- The plan they go back to when a paid one ends
  fallback_plan text references public.plans(id),
  set_by uuid references public.profiles(id) on delete set null,
  updated_at timestamptz not null default now()
);
create index if not exists plan_members_plan on public.plan_members (plan_id);
create unique index if not exists plan_members_subscription on public.plan_members (subscription_id) where subscription_id is not null;

create table if not exists public.billing_payments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  kind text not null check (kind in ('plan', 'tokens')),
  plan_id text references public.plans(id),
  period text check (period in ('month', 'quarter', 'half', 'year')),
  tokens bigint check (tokens is null or tokens > 0),
  amount integer not null check (amount > 0),
  test boolean not null default false,
  status text not null default 'created' check (status in ('created', 'paid', 'failed')),
  order_id text unique,
  subscription_id text,
  payment_id text unique,
  created_at timestamptz not null default now(),
  paid_at timestamptz,
  invoice_no text unique,
  invoice jsonb
);
create index if not exists billing_payments_user on public.billing_payments (user_id, created_at desc);
create index if not exists billing_payments_newest on public.billing_payments (created_at desc);
create index if not exists billing_payments_subscription on public.billing_payments (subscription_id) where subscription_id is not null;

-- Razorpay's own copy of a plan at a price, made the first time someone buys it
create table if not exists public.billing_razorpay_plans (
  key_id text not null,
  plan_id text not null references public.plans(id),
  period text not null check (period in ('month', 'quarter', 'half', 'year')),
  amount integer not null,
  razorpay_plan_id text not null,
  primary key (key_id, plan_id, period, amount)
);

create table if not exists public.token_balances (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  tokens bigint not null default 0 check (tokens >= 0),
  updated_at timestamptz not null default now()
);

-- What a customer wants on their invoices. Without a GST number it is an ordinary invoice.
create table if not exists public.billing_details (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 120),
  address text not null check (char_length(address) between 1 and 300),
  state text not null check (state ~ '^[0-9]{2}$'),
  gstin text check (gstin is null or (gstin ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$' and left(gstin, 2) = state)),
  updated_at timestamptz not null default now()
);

-- The last invoice number used in each financial year (April to March, India time), without gaps
create table if not exists public.billing_invoice_counters (
  series text primary key,
  last integer not null
);

alter table public.billing_details enable row level security;
alter table public.billing_invoice_counters enable row level security;
revoke all on public.billing_details, public.billing_invoice_counters from anon, authenticated;
grant all on public.billing_details, public.billing_invoice_counters to service_role;
alter table public.plans enable row level security;
alter table public.plan_settings enable row level security;
alter table public.plan_members enable row level security;
alter table public.billing_payments enable row level security;
alter table public.billing_razorpay_plans enable row level security;
alter table public.token_balances enable row level security;
revoke all on public.plans, public.plan_settings, public.plan_members, public.billing_payments,
  public.billing_razorpay_plans, public.token_balances from anon, authenticated;
grant all on public.plans, public.plan_settings, public.plan_members, public.billing_payments,
  public.billing_razorpay_plans, public.token_balances to service_role;

-- A person's own window length, next to their own limits (empty: their plan's)
alter table public.company_ai_limits add column if not exists window_hours integer
  check (window_hours is null or window_hours between 1 and 168);
-- A connected app's categories, to know which plans include it
alter table public.integration_connections add column if not exists categories text[] not null default '{}';

insert into public.plans (id, name, tagline, sort, for_sale, popular, price_month, price_quarter, price_half, price_year, monthly_tokens, window_tokens,
                          window_hours, window_hours_year, extra_month, extra_year, own_ai, all_connectors, tiers, year_perks)
values
  ('core', 'Core', 'Get started with powerful AI.', 1, true, false, 100000, 300000, 600000, 1000000, 5000000, 500000, 5, 3, 49900, 39900,
   false, false, array['core'], array['3-hour usage window', '₹399 per million extra tokens', '2 months free', 'Special gift, delivered to your home']),
  ('pro', 'Pro', 'Maximum flexibility. No hourly limits.', 2, true, true, 150000, 450000, 900000, 1500000, 8000000, null, 5, 5, 39900, 29900,
   true, true, array['core', 'pro'], array['Premium ready-made app templates (coming soon)', '₹299 per million extra tokens', '2 months free', 'Exclusive special gift']),
  ('existing', 'Existing GoHighLevel User', 'For customers who already use our GoHighLevel platform.', 3, false, false, 0, 0, 0, 0, 5000000, 500000, 5, 5, 49900, 49900,
   true, true, array['core', 'pro'], '{}')
on conflict (id) do nothing;

insert into public.plan_settings (id, free_connectors, free_categories) values (true,
  array['gmail','googlesheets','googlecalendar','googlemeet','googlemaps','googleanalytics','outlook','youtube','figma','cal','calcom','calendly',
        'shopify','docusign','semrush','miro','facebook','canva','webflow','todoist','cloudflare','intercom','rocketreach','zohomail','zohoinvoice',
        'twitch','airtable','airtablemcp','railway','supabase','vercel',
        'stripe','razorpay','flutterwave','square','gumroad','paypal','paystack','paddle','lemonsqueezy','braintree','mollie','payu','cashfree',
        'brevo','klaviyo','mailchimp','sendgrid','mailerlite','resend','postmark','mailgun','kit','convertkit','activecampaign','constantcontact','campaignmonitor','omnisend','beehiiv',
        'whatsapp','twilio','plivo','messagebird','vonage','textmagic','wati','interakt',
        'hubspot','salesforce','zoho','zohocrm','zohobigin','pipedrive','highlevel','gohighlevel','close','attio','copper','freshsales','capsulecrm','folk','keap'],
  array['crm','payment','sms','newsletter','drip','transactional email','email marketing','marketing automation'])
on conflict (id) do nothing;

-- Everyone who is a customer today: the Existing GoHighLevel User plan, with no end. Not people whose newest free
-- trial is still running or has ended: they choose a plan after it (an admin can give them one).
insert into public.plan_members (user_id, plan_id, started_at)
select id, 'existing', date_trunc('month', now() at time zone 'utc') at time zone 'utc'
  from public.profiles p where role = 'customer'
   and coalesce((select t.status from public.trials t where t.user_id = p.id order by t.created_at desc limit 1), 'converted') = 'converted'
on conflict (user_id) do nothing;

-- 2. Which plan someone has right now (internal). No row: plans are off, or an admin role.
-- state: active, trial, grace (3 days after a renewal that failed), ended, none
create or replace function public.plan_now(p_user uuid)
returns table(plan_id text, period text, state text, started_at timestamptz, until timestamptz)
language plpgsql
stable security definer
set search_path = ''
as $$
declare
  m public.plan_members;
  t public.trials;
begin
  if not coalesce((select s.enabled from public.plan_settings s where s.id), false) then return; end if;
  if (select p.role from public.profiles p where p.id = p_user) is distinct from 'customer' then return; end if;
  select * into m from public.plan_members x where x.user_id = p_user;
  if found then
    if m.until is null or now() < m.until then
      return query select m.plan_id, m.period, 'active'::text, m.started_at, m.until;
    elsif m.source = 'razorpay' and not m.cancel_at_end and now() < m.until + interval '3 days' then
      return query select m.plan_id, m.period, 'grace'::text, m.started_at, m.until;
    elsif m.fallback_plan is not null then
      return query select m.fallback_plan, 'month'::text, 'active'::text, m.until, null::timestamptz;
    else
      return query select m.plan_id, m.period, 'ended'::text, m.started_at, m.until;
    end if;
    return;
  end if;
  select * into t from public.trials x where x.user_id = p_user and x.status = 'active' and x.expires_at > now() limit 1;
  if found then
    return query select 'core'::text, 'month'::text, 'trial'::text, t.starts_at, t.expires_at;
    return;
  end if;
  return query select null::text, null::text, 'none'::text, null::timestamptz, null::timestamptz;
end $$;

-- When this person's current month of tokens began: each month from the day their plan started, or the 1st (UTC)
create or replace function public.plan_month_start(p_user uuid)
returns timestamptz
language plpgsql
stable security definer
set search_path = ''
as $$
declare
  v record;
  v_at timestamptz;
  v_age interval;
  k integer;
begin
  select * into v from public.plan_now(p_user);
  if v.started_at is null then
    return date_trunc('month', now() at time zone 'utc') at time zone 'utc';
  end if;
  -- A renewal that hasn't been paid brings no new tokens
  v_at := case when v.state in ('grace', 'ended') and v.until > v.started_at then v.until - interval '1 second' else now() end;
  if v_at <= v.started_at then return v.started_at; end if;
  v_age := age(v_at, v.started_at);
  k := (extract(year from v_age) * 12 + extract(month from v_age))::integer;
  while v.started_at + make_interval(months => k + 1) <= v_at loop k := k + 1; end loop;
  while k > 0 and v.started_at + make_interval(months => k) > v_at loop k := k - 1; end loop;
  return v.started_at + make_interval(months => k);
end $$;

create or replace function public.company_ai_window_hours(p_user uuid)
returns integer
language sql
stable security definer
set search_path = ''
as $$
  select coalesce(
    (select l.window_hours from public.company_ai_limits l where l.user_id = p_user),
    (select case when n.period = 'year' then p.window_hours_year else p.window_hours end
       from public.plan_now(p_user) n join public.plans p on p.id = n.plan_id),
    8);
$$;

-- What the plan of a person allows, for the app and the AI Studio server; null: no plan rules for them
create or replace function public.plan_info(p_user uuid)
returns jsonb
language sql
stable security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'id', n.plan_id, 'name', p.name, 'period', n.period, 'state', n.state, 'until', n.until,
    'own_ai', coalesce(p.own_ai, false), 'all_connectors', coalesce(p.all_connectors, false),
    'tiers', coalesce(to_jsonb(p.tiers), '[]'::jsonb))
  from public.plan_now(p_user) n left join public.plans p on p.id = n.plan_id;
$$;

-- Whether someone's plan includes a connector, by its name or one of its categories
create or replace function public.plan_connector_ok(p_owner uuid, p_slug text, p_categories text[] default '{}')
returns boolean
language plpgsql
stable security definer
set search_path = ''
as $$
declare
  v jsonb := public.plan_info(p_owner);
  s public.plan_settings;
begin
  if v is null then return true; end if;
  if v ->> 'state' in ('none', 'ended') then return false; end if;
  if (v ->> 'all_connectors')::boolean then return true; end if;
  select * into s from public.plan_settings where id;
  return regexp_replace(lower(coalesce(p_slug, '')), '[^a-z0-9]', '', 'g') = any (s.free_connectors)
      or exists (select 1 from unnest(coalesce(p_categories, '{}')) c, unnest(s.free_categories) w
                  where position(w in regexp_replace(lower(c), '[^a-z0-9]+', ' ', 'g')) > 0);
end $$;

-- 3. Token limits: the person's own, else their plan's, else everyone's
create or replace function public.company_ai_limits_for(p_user uuid)
returns table(window_tokens bigint, monthly_tokens bigint, custom boolean)
language plpgsql
stable security definer
set search_path = ''
as $$
declare
  v public.company_ai;
  v_own public.company_ai_limits;
  v_plan public.plans;
  v_role text;
begin
  select role into v_role from public.profiles where id = p_user;
  if v_role = 'super_admin' then
    return query select null::bigint, null::bigint, false;
    return;
  end if;
  select * into v_own from public.company_ai_limits where user_id = p_user;
  if found then
    return query select v_own.window_tokens, v_own.monthly_tokens, true;
    return;
  end if;
  select p.* into v_plan from public.plan_now(p_user) n join public.plans p on p.id = n.plan_id;
  if found then
    return query select v_plan.window_tokens, v_plan.monthly_tokens, false;
    return;
  end if;
  select * into v from public.company_ai where id;
  return query select v.window_tokens, v.monthly_tokens, false;
end $$;

create or replace function public.company_ai_window_used(p_user uuid)
returns bigint
language sql
stable security definer
set search_path = ''
as $$
  select coalesce(sum(input_tokens + output_tokens), 0)::bigint
    from public.company_ai_log
   where user_id = p_user and not payg and at > now() - make_interval(hours => public.company_ai_window_hours(p_user));
$$;

create or replace function public.company_ai_month_used(p_user uuid)
returns bigint
language sql
stable security definer
set search_path = ''
as $$
  select coalesce(sum(input_tokens + output_tokens), 0)::bigint
    from public.company_ai_log
   where user_id = p_user and not payg and at >= (select public.plan_month_start(p_user));
$$;

create or replace function public.admin_company_ai_people()
returns jsonb
language plpgsql
stable security definer
set search_path = ''
as $$
declare
  v_month date := date_trunc('month', now() at time zone 'utc')::date;
begin
  perform public.require_permission('ai.manage');
  return coalesce((
    select jsonb_agg(row_to_json(t) order by t.tokens_window desc, t.tokens_month desc, t.email)
    from (
      select p.id, p.email, p.full_name, p.role,
             public.company_ai_window_used(p.id) as tokens_window,
             public.company_ai_window_hours(p.id) as window_hours,
             public.company_ai_month_used(p.id) as tokens_month,
             coalesce((select sum(u.payg_tokens) from public.company_ai_usage u where u.user_id = p.id and u.day >= v_month), 0) as payg_tokens_month,
             coalesce((select sum(u.payg_amount_usd) from public.company_ai_usage u where u.user_id = p.id and u.day >= v_month), 0) as payg_month,
             coalesce((select sum(u.cost_usd) from public.company_ai_usage u where u.user_id = p.id and u.day >= v_month), 0) as cost_month,
             public.company_ai_owed(p.id) as owed,
             coalesce((select sum(u.builds) from public.company_ai_usage u where u.user_id = p.id and u.day >= v_month), 0) as builds_month,
             (select max(u.last_used_at) from public.company_ai_usage u where u.user_id = p.id) as last_used_at,
             l.window_tokens, l.monthly_tokens, l.custom,
             x.user_id is not null as payg_allowed,
             x.cap_usd as payg_cap_usd
        from public.profiles p
        cross join lateral public.company_ai_limits_for(p.id) l
        left join public.company_ai_payg_people x on x.user_id = p.id
       where exists (select 1 from public.company_ai_limits c where c.user_id = p.id)
          or x.user_id is not null
          or exists (select 1 from public.company_ai_usage u where u.user_id = p.id and u.day >= v_month and (u.tokens > 0 or u.builds > 0))
          or public.company_ai_owed(p.id) > 0
       limit 500
    ) t
  ), '[]'::jsonb);
end $$;

-- 4. For the signed-in person
create or replace function public.my_ai_access()
returns jsonb
language sql
stable security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'role', p.role,
    'status', p.status,
    'ai_paused', p.ai_paused,
    'ai_paused_reason', p.ai_paused_reason,
    'assigned_email', p.assigned_ai_email,
    'require_claude_code', coalesce(s.require_claude_code, true),
    'require_assigned_ai', false,
    'auto_link_ai', true,
    'blocked_models', case
                        when p.role = 'super_admin' then '[]'::jsonb
                        else coalesce(s.blocked_models -> p.role, '[]'::jsonb)
                      end,
    'claude', (select jsonb_build_object('state', c.state, 'email', c.account_email, 'plan', c.plan, 'checked_at', c.checked_at)
                 from public.claude_connections c where c.user_id = p.id),
    'workspace_ai', public.workspace_ai_for(p.id),
    'plan', public.plan_info(p.id),
    'trial', (select public.trial_json(t) || jsonb_build_object('blocked', public.trial_blocks(p.id))
                from public.trials t where t.user_id = p.id order by t.created_at desc limit 1)
  )
  from public.profiles p
  left join public.app_settings s on s.id
  where p.id = auth.uid();
$$;

create or replace function public.my_company_ai()
returns jsonb
language plpgsql
stable security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_profile public.profiles;
  v public.company_ai;
  v_lim record;
  v_payg boolean;
begin
  if v_uid is null then return jsonb_build_object('available', false); end if;
  select * into v_profile from public.profiles where id = v_uid;
  select * into v from public.company_ai where id;
  select * into v_lim from public.company_ai_limits_for(v_uid);
  v_payg := exists (select 1 from public.company_ai_payg_people x where x.user_id = v_uid) and coalesce(v.payg_enabled, false);
  return jsonb_build_object(
    'available', coalesce(v.enabled, false) and (v.deepseek_ciphertext is not null or v.backup_ciphertext is not null)
                 and v_profile.status = 'approved' and not coalesce(v_profile.ai_paused, false),
    'window_tokens', v_lim.window_tokens,
    'window_hours', public.company_ai_window_hours(v_uid),
    'monthly_tokens', v_lim.monthly_tokens,
    'used_window', public.company_ai_window_used(v_uid),
    'used_month', public.company_ai_month_used(v_uid),
    'month_ends', public.plan_month_start(v_uid) + interval '1 month',
    'extra_tokens', coalesce((select b.tokens from public.token_balances b where b.user_id = v_uid), 0),
    'plan', public.plan_info(v_uid),
    'payg_allowed', v_payg,
    'payg_price_per_million', v.payg_price_per_million,
    'payg_price_pro', coalesce(v.payg_price_pro, v.payg_price_per_million),
    'payg_cap_usd', (select cap_usd from public.company_ai_payg_people where user_id = v_uid),
    'owed', public.company_ai_owed(v_uid),
    'blocked', case when v_profile.role = 'super_admin' then null else public.company_ai_team_block() end
  );
end $$;

-- Before each request. Once a limit is reached, extra tokens the person paid for are used first, then pay-per-use.
create or replace function public.use_company_ai(p_count boolean default true)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_profile public.profiles;
  v public.company_ai;
  v_plan jsonb;
  v_lim record;
  v_window bigint;
  v_month bigint;
  v_block text;
  v_own_over boolean;
  v_credit boolean := false;
  v_payg boolean := false;
  v_cap numeric;
  v_owed numeric;
begin
  if v_uid is null then return jsonb_build_object('ok', false, 'reason', 'signed_out'); end if;
  select * into v_profile from public.profiles where id = v_uid;
  if not found or v_profile.status <> 'approved' then return jsonb_build_object('ok', false, 'reason', 'not_approved'); end if;
  if v_profile.ai_paused then return jsonb_build_object('ok', false, 'reason', 'ai_paused'); end if;
  select * into v from public.company_ai where id;
  if not coalesce(v.enabled, false) or (v.deepseek_ciphertext is null and v.backup_ciphertext is null) then
    return jsonb_build_object('ok', false, 'reason', 'company_ai_off');
  end if;
  v_plan := public.plan_info(v_uid);
  if v_plan ->> 'state' in ('none', 'ended') then return jsonb_build_object('ok', false, 'reason', 'plan_needed'); end if;
  select * into v_lim from public.company_ai_limits_for(v_uid);
  v_window := public.company_ai_window_used(v_uid);
  v_month := public.company_ai_month_used(v_uid);

  if v_profile.role <> 'super_admin' then
    v_block := public.company_ai_team_block();
    if v_block = 'budget' then
      return jsonb_build_object('ok', false, 'reason', 'budget_reached');
    end if;
    v_own_over := (v_lim.window_tokens is not null and v_window >= v_lim.window_tokens)
               or (v_lim.monthly_tokens is not null and v_month >= v_lim.monthly_tokens);
    if v_own_over or v_block is not null then
      if exists (select 1 from public.token_balances b where b.user_id = v_uid and b.tokens > 0) then
        v_credit := true;
      elsif coalesce(v.payg_enabled, false) and v.payg_price_per_million > 0
         and exists (select 1 from public.company_ai_payg_people x where x.user_id = v_uid) then
        select cap_usd into v_cap from public.company_ai_payg_people where user_id = v_uid;
        v_owed := public.company_ai_owed(v_uid);
        if v_cap is not null and v_owed >= v_cap then
          return jsonb_build_object('ok', false, 'reason', 'payg_cap', 'cap', v_cap, 'owed', v_owed);
        end if;
        v_payg := true;
      -- The monthly limit first: waiting for the next window would not help
      elsif v_lim.monthly_tokens is not null and v_month >= v_lim.monthly_tokens then
        return jsonb_build_object('ok', false, 'reason', 'limit_reached', 'period', 'month', 'used', v_month, 'limit', v_lim.monthly_tokens,
                                  'plan', v_plan ->> 'name', 'month_ends', public.plan_month_start(v_uid) + interval '1 month');
      elsif v_lim.window_tokens is not null and v_window >= v_lim.window_tokens then
        return jsonb_build_object('ok', false, 'reason', 'limit_reached', 'period', 'window', 'used', v_window, 'limit', v_lim.window_tokens,
                                  'plan', v_plan ->> 'name', 'hours', public.company_ai_window_hours(v_uid));
      else
        return jsonb_build_object('ok', false, 'reason', 'team_limit', 'period', case when v_block = 'team_window' then 'window' else 'month' end);
      end if;
    end if;
  end if;

  if coalesce(p_count, true) then
    insert into public.company_ai_usage as u (user_id, day, builds, last_used_at)
    values (v_uid, (now() at time zone 'utc')::date, 1, now())
    on conflict (user_id, day) do update set builds = u.builds + 1, last_used_at = now();
  end if;
  return jsonb_build_object(
    'ok', true,
    'payg', v_payg,
    'credit', v_credit,
    'price_per_million', v.payg_price_per_million,
    'price_pro', coalesce(v.payg_price_pro, v.payg_price_per_million),
    'deepseek_ciphertext', v.deepseek_ciphertext,
    'backup_ciphertext', v.backup_ciphertext,
    'used_window', v_window, 'used_month', v_month,
    'window_tokens', v_lim.window_tokens, 'monthly_tokens', v_lim.monthly_tokens
  );
end $$;

-- After each request. p_credit: it ran on extra tokens paid up front. Those are taken from the balance, and kept out
-- of the monthly and window counts like pay-per-use tokens, but nothing is owed for them.
drop function if exists public.record_company_ai_tokens(bigint, bigint, boolean, boolean, numeric, text);
create or replace function public.record_company_ai_tokens(p_input bigint, p_output bigint, p_backup boolean default false,
                                                           p_payg boolean default false, p_cost numeric default 0,
                                                           p_tier text default null, p_credit boolean default false)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_day date := (now() at time zone 'utc')::date;
  v public.company_ai;
  v_in bigint := least(greatest(coalesce(p_input, 0), 0), 5000000);
  v_out bigint := least(greatest(coalesce(p_output, 0), 0), 5000000);
  v_cost numeric := least(greatest(coalesce(p_cost, 0), 0), 1000);
  v_tier text := case when p_tier in ('core', 'pro') then p_tier end;
  v_extra boolean := coalesce(p_payg, false) or coalesce(p_credit, false);
  v_amount numeric := 0;
begin
  if v_uid is null or v_in + v_out <= 0 then return; end if;
  select * into v from public.company_ai where id;
  if coalesce(p_credit, false) then
    update public.token_balances set tokens = greatest(0, tokens - (v_in + v_out)), updated_at = now() where user_id = v_uid;
  elsif coalesce(p_payg, false) then
    v_amount := (v_in + v_out)
      * (case when v_tier = 'pro' then coalesce(v.payg_price_pro, v.payg_price_per_million) else v.payg_price_per_million end)
      / 1000000.0;
  end if;
  insert into public.company_ai_log (user_id, input_tokens, output_tokens, backup, cost_usd, payg, amount_usd, tier)
  values (v_uid, v_in, v_out, coalesce(p_backup, false), v_cost, v_extra, v_amount, v_tier);
  insert into public.company_ai_usage as u (user_id, day, tokens, input_tokens, output_tokens, cost_usd, payg_tokens, payg_amount_usd, last_used_at)
  values (v_uid, v_day, v_in + v_out, v_in, v_out, v_cost, case when v_extra then v_in + v_out else 0 end, v_amount, now())
  on conflict (user_id, day) do update set tokens = u.tokens + excluded.tokens, input_tokens = u.input_tokens + excluded.input_tokens,
    output_tokens = u.output_tokens + excluded.output_tokens, cost_usd = u.cost_usd + excluded.cost_usd,
    payg_tokens = u.payg_tokens + excluded.payg_tokens, payg_amount_usd = u.payg_amount_usd + excluded.payg_amount_usd,
    last_used_at = now();
  if random() < 0.01 then
    delete from public.company_ai_log where at < now() - interval '120 days';
  end if;
end $$;

-- The plan page: every plan, mine, what I used, and what I paid
create or replace function public.my_plan()
returns jsonb
language plpgsql
stable security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_plan jsonb;
  s public.plan_settings;
  m public.plan_members;
begin
  if v_uid is null then return null; end if;
  select * into s from public.plan_settings where id;
  v_plan := public.plan_info(v_uid);
  select * into m from public.plan_members where user_id = v_uid;
  return jsonb_build_object(
    'enabled', s.enabled,
    'plan', v_plan,
    'subscribed', m.subscription_id is not null and not m.cancel_at_end and coalesce(m.until > now() - interval '3 days', false),
    'cancel_at_end', coalesce(m.cancel_at_end, false),
    'extra_price', (select case when v_plan ->> 'period' = 'year' then p.extra_year else p.extra_month end
                      from public.plans p where p.id = v_plan ->> 'id' and v_plan ->> 'state' in ('active', 'grace')),
    'usage', public.my_company_ai() - 'plan',
    'plans', coalesce((select jsonb_agg(to_jsonb(p) - 'updated_at' order by p.sort) from public.plans p
                        where p.for_sale or p.id = v_plan ->> 'id'), '[]'::jsonb),
    'free_connectors', to_jsonb(s.free_connectors),
    'free_categories', to_jsonb(s.free_categories),
    'payments', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'kind', x.kind, 'plan', x.plan_id, 'period', x.period,
                                  'tokens', x.tokens, 'amount', x.amount, 'test', x.test, 'at', x.paid_at, 'reference', x.payment_id, 'invoice_no', x.invoice_no, 'invoice', x.invoice) order by x.paid_at desc)
                            from (select * from public.billing_payments where user_id = v_uid and status = 'paid' order by paid_at desc limit 24) x), '[]'::jsonb),
    'billing', (select to_jsonb(d) - 'user_id' - 'updated_at' from public.billing_details d where d.user_id = v_uid),
    'can_pay', s.razorpay_key_id is not null and (s.seller is not null or s.razorpay_key_id like 'rzp_test_%')
               and (s.razorpay_key_id not like 'rzp_test_%' or (select role from public.profiles where id = v_uid) <> 'customer'),
    'test', coalesce(s.razorpay_key_id like 'rzp_test_%', false)
  );
end $$;

-- 5. For the lumen-billing function only
create or replace function public.billing_audit(p_user uuid, p_action text, p_details jsonb)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.audit_logs (actor_id, actor_email, action, target_user_id, target_email, details)
  select p.id, p.email, p_action, p.id, p.email, p_details from public.profiles p where p.id = p_user;
$$;

create or replace function public.billing_keys()
returns jsonb
language sql
stable security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'key_id', s.razorpay_key_id,
    'secret', (select d.decrypted_secret from vault.decrypted_secrets d where d.id = s.razorpay_secret),
    'webhook', (select d.decrypted_secret from vault.decrypted_secrets d where d.id = s.razorpay_webhook),
    'enabled', s.enabled)
  from public.plan_settings s where s.id;
$$;

-- Saves the keys (p_key_id null: removes them). An empty webhook secret keeps the one there is for the same key.
create or replace function public.billing_set_keys(p_actor uuid, p_key_id text, p_secret text, p_webhook text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  s public.plan_settings;
  v_secret uuid;
  v_webhook uuid;
begin
  if not exists (select 1 from public.profiles p join public.role_permissions r on r.role = p.role
                  where p.id = p_actor and p.status = 'approved' and r.permission = 'settings.manage') then
    raise exception 'Only a Super Admin can change the payment keys.' using errcode = '42501';
  end if;
  select * into s from public.plan_settings where id for update;
  v_webhook := case when p_key_id is not null and p_key_id = s.razorpay_key_id then s.razorpay_webhook end;
  if p_key_id is not null then
    v_secret := vault.create_secret(p_secret, 'billing:razorpay:' || gen_random_uuid(), 'Razorpay secret saved in AI Studio');
    if nullif(p_webhook, '') is not null then
      v_webhook := vault.create_secret(p_webhook, 'billing:razorpay-webhook:' || gen_random_uuid(), 'Razorpay webhook secret saved in AI Studio');
    end if;
  end if;
  update public.plan_settings set razorpay_key_id = p_key_id, razorpay_secret = v_secret, razorpay_webhook = v_webhook, updated_at = now() where id;
  delete from vault.secrets where id in (s.razorpay_secret, s.razorpay_webhook) and id is distinct from v_webhook;
  insert into public.audit_logs (actor_id, actor_email, action, details)
  select p.id, p.email, 'settings.razorpay', jsonb_build_object('connected', p_key_id is not null, 'test', p_key_id like 'rzp_test_%')
    from public.profiles p where p.id = p_actor;
end $$;

-- What someone would pay: a plan for a period, or extra tokens (millions)
create or replace function public.billing_quote(p_user uuid, p_kind text, p_plan text, p_period text, p_millions integer)
returns jsonb
language plpgsql
stable security definer
set search_path = ''
as $$
declare
  p public.plans;
  v jsonb;
  v_role text;
  s public.plan_settings;
  v_price integer;
begin
  select * into s from public.plan_settings where id;
  select role into v_role from public.profiles where id = p_user;
  if s.razorpay_key_id is null then raise exception 'Payments are not set up yet. Contact our team.' using errcode = '22023'; end if;
  if s.seller is null and s.razorpay_key_id not like 'rzp_test_%' then
    raise exception 'Payments are not open yet. Contact our team.' using errcode = '22023';
  end if;
  if v_role = 'customer' and not s.enabled then raise exception 'Plans are not open yet.' using errcode = '22023'; end if;
  if v_role = 'customer' and s.razorpay_key_id like 'rzp_test_%' then
    raise exception 'Payments are in test mode, so only admins can try them.' using errcode = '22023';
  end if;
  if p_kind = 'plan' then
    select * into p from public.plans where id = p_plan and for_sale;
    v_price := case p_period when 'month' then p.price_month when 'quarter' then p.price_quarter when 'half' then p.price_half when 'year' then p.price_year end;
    if v_price is null or v_price = 0 then raise exception 'Choose a plan first.' using errcode = '22023'; end if;
    if exists (select 1 from public.plan_members m where m.user_id = p_user and m.plan_id = p_plan and m.period = p_period
                and m.source = 'razorpay' and not m.cancel_at_end and m.until > now()) then
      raise exception 'You already have this plan.' using errcode = '22023';
    end if;
    return jsonb_build_object('plan', p.id, 'name', p.name, 'period', p_period,
                              'amount', v_price);
  end if;
  if p_millions is null or p_millions not between 1 and 100 then
    raise exception 'Choose between 1 and 100 million tokens.' using errcode = '22023';
  end if;
  v := public.plan_info(p_user);
  if v_role = 'customer' and (v is null or v ->> 'state' not in ('active', 'grace')) then
    raise exception 'Choose a plan first. Then you can add tokens.' using errcode = '22023';
  end if;
  select * into p from public.plans where id = coalesce(v ->> 'id', 'core');
  return jsonb_build_object('tokens', p_millions * 1000000::bigint,
                            'amount', p_millions * case when v ->> 'period' = 'year' then p.extra_year else p.extra_month end);
end $$;

-- Gives a paid payment its invoice: the next number of the financial year, both sides' details, and the GST inside the
-- price. Same state as ours: half CGST, half SGST; another state: IGST. Without the buyer's state, the sale counts
-- in our own state. Payments made with test keys get no real number.
create or replace function public.billing_make_invoice(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  x public.billing_payments;
  s jsonb := (select seller from public.plan_settings where id);
  b public.billing_details;
  v_buyer jsonb;
  v_day date;
  v_year integer;
  v_series text;
  v_no integer;
  v_half integer;
  v_rate numeric;
  v_state text;
begin
  select * into x from public.billing_payments where id = p_id and status = 'paid' and invoice_no is null for update;
  if not found or s is null then return; end if;
  v_day := (x.paid_at at time zone 'Asia/Kolkata')::date;
  v_year := extract(year from v_day)::integer - case when extract(month from v_day) < 4 then 1 else 0 end;
  v_rate := (s ->> 'rate')::numeric;
  v_series := case when x.test then 'TEST' else s ->> 'prefix' end || '/' || lpad((v_year % 100)::text, 2, '0') || '-' || lpad(((v_year + 1) % 100)::text, 2, '0');
  insert into public.billing_invoice_counters as c (series, last) values (v_series, 1)
  on conflict (series) do update set last = c.last + 1 returning last into v_no;
  select * into b from public.billing_details where user_id = x.user_id;
  select jsonb_build_object('name', coalesce(b.name, nullif(trim(p.full_name), ''), p.email), 'email', p.email,
                            'address', b.address, 'state', b.state, 'gstin', b.gstin) into v_buyer
    from public.profiles p where p.id = x.user_id;
  v_state := coalesce(b.state, s ->> 'state');
  -- The two halves are always equal, and the three parts always add up to what was paid
  v_half := round(x.amount * v_rate / (2 * (100 + v_rate)));
  update public.billing_payments set invoice_no = v_series || '/' || lpad(v_no::text, 5, '0'), invoice = jsonb_build_object(
    'date', v_day, 'seller', s, 'buyer', v_buyer, 'place', v_state, 'sac', s ->> 'sac', 'rate', v_rate,
    'item', case when x.kind = 'tokens' then 'AI Studio extra tokens: ' || (x.tokens / 1000000) || ' million'
                 else 'AI Studio ' || (select name from public.plans where id = x.plan_id) || ' plan, ' || case x.period when 'year' then '1 year' when 'half' then '6 months' when 'quarter' then '3 months' else '1 month' end end,
    'total', x.amount, 'taxable', x.amount - 2 * v_half,
    'cgst', case when v_state = s ->> 'state' then v_half else 0 end,
    'sgst', case when v_state = s ->> 'state' then v_half else 0 end,
    'igst', case when v_state = s ->> 'state' then 0 else 2 * v_half end,
    'payment', x.payment_id, 'test', x.test)
   where id = x.id;
end $$;

-- Extra tokens were paid. Counts once, however often it is told.
create or replace function public.billing_tokens_paid(p_order text, p_payment text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  x public.billing_payments;
begin
  update public.billing_payments set status = 'paid', payment_id = p_payment, paid_at = now()
   where order_id = p_order and kind = 'tokens' and status <> 'paid' returning * into x;
  if not found then return false; end if;
  insert into public.token_balances as b (user_id, tokens) values (x.user_id, x.tokens)
  on conflict (user_id) do update set tokens = b.tokens + excluded.tokens, updated_at = now();
  perform public.billing_make_invoice(x.id);
  perform public.billing_audit(x.user_id, 'billing.tokens_bought', jsonb_build_object('tokens', x.tokens, 'amount', x.amount, 'test', x.test, 'payment', p_payment));
  return true;
end $$;

-- A plan is paid until p_until (first payment or a renewal), as Razorpay says. Returns the subscription it replaces.
create or replace function public.billing_plan_paid(p_subscription text, p_payment text, p_until timestamptz)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  x public.billing_payments;
  m public.plan_members;
  v_old text;
  v_paid uuid;
begin
  -- The checkout that made this subscription says whose it is, and which plan
  select * into x from public.billing_payments where subscription_id = p_subscription and kind = 'plan' order by created_at limit 1 for update;
  if not found then return jsonb_build_object('known', false); end if;
  select * into m from public.plan_members where user_id = x.user_id for update;

  if p_payment is not null and not exists (select 1 from public.billing_payments where payment_id = p_payment) then
    if x.status <> 'paid' then
      update public.billing_payments set status = 'paid', payment_id = p_payment, paid_at = now() where id = x.id returning id into v_paid;
    else
      insert into public.billing_payments (user_id, kind, plan_id, period, amount, test, status, subscription_id, payment_id, paid_at)
      values (x.user_id, 'plan', x.plan_id, x.period, x.amount, x.test, 'paid', p_subscription, p_payment, now()) returning id into v_paid;
    end if;
    perform public.billing_make_invoice(v_paid);
    perform public.billing_audit(x.user_id, 'billing.plan_paid', jsonb_build_object('plan', x.plan_id, 'period', x.period, 'amount', x.amount,
                                 'test', x.test, 'until', p_until, 'payment', p_payment));
  end if;

  if m.subscription_id = p_subscription then
    update public.plan_members set until = greatest(until, p_until), updated_at = now() where user_id = x.user_id;
    return jsonb_build_object('known', true);
  end if;
  -- Late news about a subscription that was already replaced or given up changes nothing
  if x.status = 'paid' then return jsonb_build_object('known', true, 'stale', true); end if;

  v_old := case when m.source = 'razorpay' and not m.cancel_at_end then m.subscription_id end;
  insert into public.plan_members as pm (user_id, plan_id, period, started_at, until, source, subscription_id, cancel_at_end, fallback_plan, set_by, updated_at)
  values (x.user_id, x.plan_id, x.period, now(), p_until, 'razorpay', p_subscription, false,
          coalesce(m.fallback_plan, case when m.source = 'admin' and m.until is null then m.plan_id end), null, now())
  on conflict (user_id) do update set plan_id = excluded.plan_id, period = excluded.period, started_at = excluded.started_at,
    until = excluded.until, source = 'razorpay', subscription_id = excluded.subscription_id, cancel_at_end = false,
    fallback_plan = excluded.fallback_plan, set_by = null, updated_at = now();
  -- Someone who pays isn't on a free trial any more
  update public.trials set status = 'converted', ended_at = coalesce(ended_at, now()), updated_at = now()
   where user_id = x.user_id and status <> 'converted';
  return jsonb_build_object('known', true, 'replaces', v_old);
end $$;

-- A subscription won't renew: the person cancelled it, or it stopped at Razorpay
create or replace function public.billing_plan_cancelled(p_subscription text, p_by_person boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  m public.plan_members;
begin
  update public.plan_members set cancel_at_end = true, updated_at = now()
   where subscription_id = p_subscription and not cancel_at_end returning * into m;
  if found then
    perform public.billing_audit(m.user_id, 'billing.plan_cancelled', jsonb_build_object('plan', m.plan_id, 'until', m.until, 'by', case when p_by_person then 'customer' else 'razorpay' end));
  end if;
end $$;

-- 6. For admins
create or replace function public.admin_plans()
returns jsonb
language plpgsql
stable security definer
set search_path = ''
as $$
declare
  s public.plan_settings;
  v_month timestamptz := date_trunc('month', now() at time zone 'utc') at time zone 'utc';
begin
  perform public.require_permission('settings.manage');
  select * into s from public.plan_settings where id;
  return jsonb_build_object(
    'enabled', s.enabled,
    'free_connectors', to_jsonb(s.free_connectors),
    'free_categories', to_jsonb(s.free_categories),
    'plans', (select jsonb_agg(to_jsonb(p) - 'updated_at' || jsonb_build_object(
                'people', (select count(*) from public.plan_members m where m.plan_id = p.id)) order by p.sort) from public.plans p),
    'without_plan', (select count(*) from public.profiles p where p.role = 'customer' and p.status = 'approved'
                      and not exists (select 1 from public.plan_members m where m.user_id = p.id)),
    'key_id', s.razorpay_key_id,
    'test', coalesce(s.razorpay_key_id like 'rzp_test_%', false),
    'webhook', s.razorpay_webhook is not null,
    'seller', s.seller,
    'company_ai', coalesce((select c.enabled and (c.deepseek_ciphertext is not null or c.backup_ciphertext is not null) from public.company_ai c where c.id), false),
    'paid_month', (select coalesce(sum(amount), 0) from public.billing_payments where status = 'paid' and not test and paid_at >= v_month),
    'payments', coalesce((select jsonb_agg(row_to_json(t)) from (
        select x.id, p.email, x.kind, x.plan_id, x.period, x.tokens, x.amount, x.test, x.paid_at, x.payment_id, x.invoice_no, x.invoice
          from public.billing_payments x join public.profiles p on p.id = x.user_id
         where x.status = 'paid' order by x.paid_at desc limit 50) t), '[]'::jsonb)
  );
end $$;

create or replace function public.admin_set_plans_on(p_on boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.require_permission('settings.manage');
  update public.plan_settings set enabled = coalesce(p_on, false), updated_at = now() where id;
  perform public.write_audit('settings.plans', null, jsonb_build_object('on', coalesce(p_on, false)));
end $$;

-- Our own business details for invoices. Invoices already made keep the details they had.
create or replace function public.admin_save_seller(p_seller jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v jsonb;
  v_gstin text := upper(regexp_replace(coalesce(p_seller ->> 'gstin', ''), '\s', '', 'g'));
  v_prefix text := upper(trim(coalesce(p_seller ->> 'prefix', '')));
  v_sac text := trim(coalesce(p_seller ->> 'sac', ''));
  v_rate text := trim(coalesce(p_seller ->> 'rate', ''));
begin
  perform public.require_permission('settings.manage');
  if char_length(trim(coalesce(p_seller ->> 'name', ''))) not between 1 and 120 or char_length(trim(coalesce(p_seller ->> 'address', ''))) not between 1 and 300 then
    raise exception 'Enter your business name and address.' using errcode = '22023';
  end if;
  if v_gstin !~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$' then raise exception 'This GST number is not complete. It has 15 letters and digits.' using errcode = '22023'; end if;
  if v_prefix !~ '^[A-Z0-9]{1,4}$' or v_prefix = 'TEST' then raise exception 'The start of the invoice number is 1 to 4 letters or digits, and not TEST.' using errcode = '22023'; end if;
  if v_sac !~ '^[0-9]{4,8}$' then raise exception 'The SAC code has 4 to 8 digits.' using errcode = '22023'; end if;
  if v_rate !~ '^[0-9]{1,2}(\.[0-9]{1,2})?$' then raise exception 'Enter the GST rate, for example 18.' using errcode = '22023'; end if;
  v := jsonb_build_object('name', trim(p_seller ->> 'name'), 'address', trim(p_seller ->> 'address'), 'gstin', v_gstin, 'state', left(v_gstin, 2),
                          'sac', v_sac, 'rate', v_rate::numeric, 'prefix', v_prefix, 'email', left(trim(coalesce(p_seller ->> 'email', '')), 200));
  update public.plan_settings set seller = v, updated_at = now() where id;
  perform public.write_audit('settings.invoice_details', null, v);
end $$;

create or replace function public.admin_save_plan(p_plan jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.plans;
  n public.plans;
begin
  perform public.require_permission('settings.manage');
  select * into v from public.plans where id = p_plan ->> 'id' for update;
  if not found then raise exception 'This plan does not exist.' using errcode = '22023'; end if;
  n := jsonb_populate_record(v, p_plan - 'id' - 'sort' - 'updated_at' - 'people');
  if coalesce(trim(n.name), '') = '' then raise exception 'The plan needs a name.' using errcode = '22023'; end if;
  if n.for_sale and greatest(n.price_month, n.price_quarter, n.price_half, n.price_year) = 0 then
    raise exception 'A plan people can buy needs at least one price.' using errcode = '22023';
  end if;
  if exists (select 1 from unnest(array[n.price_month, n.price_quarter, n.price_half, n.price_year]) x where x between 1 and 99) then
    raise exception 'A price is at least ₹1. Leave it empty to not offer that period.' using errcode = '22023';
  end if;
  if coalesce(n.extra_month, 0) < 100 or coalesce(n.extra_year, 0) < 100 then
    raise exception 'Set a price of at least ₹1 per million extra tokens.' using errcode = '22023';
  end if;
  if n.window_tokens > n.monthly_tokens then
    raise exception 'The tokens for one usage window can''t be more than the tokens for a month.' using errcode = '22023';
  end if;
  begin
    update public.plans set name = trim(n.name), tagline = trim(coalesce(n.tagline, '')), for_sale = n.for_sale, popular = n.popular,
      price_month = n.price_month, price_quarter = n.price_quarter, price_half = n.price_half, price_year = n.price_year, monthly_tokens = n.monthly_tokens, window_tokens = n.window_tokens,
      window_hours = n.window_hours, window_hours_year = n.window_hours_year, extra_month = n.extra_month, extra_year = n.extra_year,
      own_ai = n.own_ai, all_connectors = n.all_connectors, tiers = n.tiers, year_perks = n.year_perks, updated_at = now()
     where id = v.id;
  exception when check_violation or not_null_violation then
    raise exception 'One of the numbers is too small, too large or missing. Tokens start at 1,000 and a window is 1 to 168 hours.' using errcode = '22023';
  end;
  perform public.write_audit('settings.plan', null, jsonb_build_object('plan', v.id, 'before', to_jsonb(v) - 'updated_at',
    'after', (select to_jsonb(p) - 'updated_at' from public.plans p where p.id = v.id)));
end $$;

create or replace function public.admin_set_free_connectors(p_names text[])
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v text[];
begin
  perform public.require_permission('settings.manage');
  select coalesce(array_agg(distinct x), '{}') into v
    from (select regexp_replace(lower(u), '[^a-z0-9]', '', 'g') as x from unnest(coalesce(p_names, '{}')) u) t where x <> '';
  if cardinality(v) > 500 then raise exception 'That is too many connectors.' using errcode = '22023'; end if;
  update public.plan_settings set free_connectors = v, updated_at = now() where id;
  perform public.write_audit('settings.plan_connectors', null, jsonb_build_object('count', cardinality(v)));
end $$;

-- Customers with their plan, limits, use and extra tokens. p_plan: a plan's id, or 'none'
create or replace function public.admin_plan_people(p_search text default null, p_plan text default null)
returns jsonb
language plpgsql
stable security definer
set search_path = ''
as $$
begin
  perform public.require_permission('settings.manage');
  return coalesce((
    select jsonb_agg(row_to_json(t) order by t.email) from (
      select p.id, p.email, p.full_name, m.plan_id, m.period, m.started_at, m.until, m.source, m.cancel_at_end,
             m.subscription_id is not null and not m.cancel_at_end as renews, m.fallback_plan,
             l.window_tokens, l.monthly_tokens, l.custom, public.company_ai_window_hours(p.id) as window_hours,
             public.company_ai_window_used(p.id) as used_window, public.company_ai_month_used(p.id) as used_month,
             coalesce(b.tokens, 0) as extra_tokens
        from public.profiles p
        left join public.plan_members m on m.user_id = p.id
        left join public.token_balances b on b.user_id = p.id
        cross join lateral public.company_ai_limits_for(p.id) l
       where p.role = 'customer' and p.status = 'approved'
         and (coalesce(p_search, '') = '' or position(lower(p_search) in lower(p.email || ' ' || coalesce(p.full_name, ''))) > 0)
         and (coalesce(p_plan, '') = '' or m.plan_id = p_plan or (p_plan = 'none' and m.user_id is null))
       order by p.email limit 500
    ) t
  ), '[]'::jsonb);
end $$;

-- Gives several people a plan at once (p_until null: no end), or takes it away (p_plan null).
-- Someone paying through Razorpay is refused: their payments would go on for a plan they don't have.
create or replace function public.admin_set_people_plan(p_users uuid[], p_plan text, p_period text default 'month', p_until timestamptz default null)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid;
  v_paying text;
  n integer := 0;
begin
  perform public.require_permission('settings.manage');
  if coalesce(cardinality(p_users), 0) not between 1 and 500 then raise exception 'Choose between 1 and 500 people.' using errcode = '22023'; end if;
  if p_plan is not null and not exists (select 1 from public.plans where id = p_plan) then raise exception 'Choose a plan.' using errcode = '22023'; end if;
  if p_until is not null and p_until <= now() then raise exception 'The end date must be in the future.' using errcode = '22023'; end if;
  select string_agg(p.email, ', ') into v_paying from public.plan_members m join public.profiles p on p.id = m.user_id
   where m.user_id = any (p_users) and m.source = 'razorpay' and not m.cancel_at_end and m.until > now() - interval '3 days';
  if v_paying is not null then
    raise exception 'Still paying through Razorpay: %. Cancel their subscription in Razorpay first.', v_paying using errcode = '22023';
  end if;
  for v_user in select p.id from public.profiles p where p.id = any (p_users) and p.role = 'customer' loop
    if p_plan is null then
      delete from public.plan_members where user_id = v_user;
    else
      insert into public.plan_members as m (user_id, plan_id, period, started_at, until, set_by)
      values (v_user, p_plan, coalesce(p_period, 'month'), now(), p_until, auth.uid())
      on conflict (user_id) do update set plan_id = excluded.plan_id, period = excluded.period,
        -- The same plan with a new end date keeps the month of tokens it is in
        started_at = case when m.plan_id = excluded.plan_id and (m.until is null or m.until > now()) then m.started_at else now() end,
        until = excluded.until, source = 'admin', subscription_id = null, cancel_at_end = false, fallback_plan = null,
        set_by = auth.uid(), updated_at = now();
      update public.trials set status = 'converted', ended_at = coalesce(ended_at, now()), ended_by = auth.uid(), updated_at = now()
       where user_id = v_user and status <> 'converted';
    end if;
    perform public.write_audit('user.plan', v_user, jsonb_build_object('plan', p_plan, 'period', p_period, 'until', p_until));
    n := n + 1;
  end loop;
  return n;
end $$;

-- Own token limits for several people at once; p_custom false: back to their plan's
create or replace function public.admin_set_people_limits(p_users uuid[], p_custom boolean, p_window_tokens bigint default null,
                                                          p_monthly_tokens bigint default null, p_window_hours integer default null)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid;
  n integer := 0;
begin
  perform public.require_permission('settings.manage');
  if coalesce(cardinality(p_users), 0) not between 1 and 500 then raise exception 'Choose between 1 and 500 people.' using errcode = '22023'; end if;
  if coalesce(p_custom, false) then
    if p_window_tokens is not null and p_window_tokens not between 1000 and 10000000000
       or p_monthly_tokens is not null and p_monthly_tokens not between 1000 and 100000000000 then
      raise exception 'Limits start at 1,000 tokens. Leave a box empty for no limit.' using errcode = '22023';
    end if;
    if p_window_hours is not null and p_window_hours not between 1 and 168 then raise exception 'A usage window is 1 to 168 hours.' using errcode = '22023'; end if;
    if p_window_tokens > p_monthly_tokens then
      raise exception 'The tokens for one usage window can''t be more than the tokens for a month.' using errcode = '22023';
    end if;
  end if;
  for v_user in select p.id from public.profiles p where p.id = any (p_users) and p.role = 'customer' loop
    if coalesce(p_custom, false) then
      insert into public.company_ai_limits (user_id, window_tokens, monthly_tokens, window_hours, set_by, set_at)
      values (v_user, p_window_tokens, p_monthly_tokens, p_window_hours, auth.uid(), now())
      on conflict (user_id) do update set window_tokens = excluded.window_tokens, monthly_tokens = excluded.monthly_tokens,
        window_hours = excluded.window_hours, set_by = auth.uid(), set_at = now();
    else
      delete from public.company_ai_limits where user_id = v_user;
    end if;
    perform public.write_audit('user.company_ai_limit', v_user, jsonb_build_object('custom', coalesce(p_custom, false),
      'window_tokens', p_window_tokens, 'monthly_tokens', p_monthly_tokens, 'window_hours', p_window_hours));
    n := n + 1;
  end loop;
  return n;
end $$;

-- Gives extra tokens without a payment, or takes some back (a negative number, for example after a refund)
create or replace function public.admin_add_tokens(p_users uuid[], p_tokens bigint, p_note text default null)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid;
  n integer := 0;
begin
  perform public.require_permission('settings.manage');
  if coalesce(cardinality(p_users), 0) not between 1 and 500 then raise exception 'Choose between 1 and 500 people.' using errcode = '22023'; end if;
  if p_tokens is null or p_tokens = 0 or abs(p_tokens) > 1000000000 then raise exception 'Enter up to 1,000 million tokens.' using errcode = '22023'; end if;
  for v_user in select p.id from public.profiles p where p.id = any (p_users) and p.role = 'customer' loop
    insert into public.token_balances as b (user_id, tokens) values (v_user, greatest(0, p_tokens))
    on conflict (user_id) do update set tokens = greatest(0, b.tokens + p_tokens), updated_at = now();
    perform public.write_audit('user.extra_tokens', v_user, jsonb_build_object('tokens', p_tokens, 'note', nullif(left(trim(coalesce(p_note, '')), 200), '')));
    n := n + 1;
  end loop;
  return n;
end $$;

-- 7. Permissions
do $$
declare f text;
begin
  -- Used inside other functions, or by AI Studio's own server functions
  foreach f in array array['plan_now(uuid)', 'plan_month_start(uuid)', 'company_ai_window_hours(uuid)', 'plan_info(uuid)',
    'plan_connector_ok(uuid, text, text[])', 'company_ai_limits_for(uuid)', 'company_ai_window_used(uuid)', 'company_ai_month_used(uuid)',
    'billing_audit(uuid, text, jsonb)', 'billing_make_invoice(uuid)', 'billing_keys()', 'billing_set_keys(uuid, text, text, text)',
    'billing_quote(uuid, text, text, text, integer)', 'billing_tokens_paid(text, text)', 'billing_plan_paid(text, text, timestamptz)',
    'billing_plan_cancelled(text, boolean)'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
  -- For signed-in people; the admin ones check the role themselves
  foreach f in array array['my_plan()', 'my_ai_access()', 'my_company_ai()', 'use_company_ai(boolean)',
    'record_company_ai_tokens(bigint, bigint, boolean, boolean, numeric, text, boolean)', 'admin_company_ai_people()', 'admin_plans()',
    'admin_set_plans_on(boolean)', 'admin_save_plan(jsonb)', 'admin_save_seller(jsonb)', 'admin_set_free_connectors(text[])', 'admin_plan_people(text, text)',
    'admin_set_people_plan(uuid[], text, text, timestamptz)', 'admin_set_people_limits(uuid[], boolean, bigint, bigint, integer)',
    'admin_add_tokens(uuid[], bigint, text)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;
