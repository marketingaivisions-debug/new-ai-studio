-- The builder's More area: analytics, forms, chat, payments, backups, file buckets, MCP servers and Git.
-- These tables are reached only through the lumen-app function (service role). Row level security is on
-- and there are no policies, so nobody else can read or write them.

-- ---------------------------------------------------------------- apps, visitors' accounts, records

alter table public.app_backends
  add column settings jsonb not null default '{}'::jsonb,
  add column paused_at timestamptz,
  add constraint app_backends_settings_check check (jsonb_typeof(settings) = 'object' and octet_length(settings::text) <= 20000);

-- Guest accounts have no email or password until the visitor signs up
alter table public.app_users
  alter column email drop not null,
  alter column password_hash drop not null,
  add column is_guest boolean not null default false,
  add constraint app_users_identity_check check (is_guest or (email is not null and password_hash is not null));

-- Where a record was added: the published site, the preview, or AI Studio itself
alter table public.app_records
  add column source text,
  add constraint app_records_source_check check (source in ('site', 'preview', 'studio'));
create index app_records_forms on public.app_records (app_id, created_at desc) where collection like 'inbox\_%';

-- Connected-app activity: what happened and how long it took
alter table public.app_action_runs
  add column toolkit text,
  add column status text,
  add column duration_ms integer,
  add constraint app_action_runs_status_check check (status in ('succeeded', 'not_completed', 'failed', 'blocked'));
update public.app_action_runs set status = case when ok then 'succeeded' else 'failed' end where status is null;
create index app_action_runs_time on public.app_action_runs (app_id, created_at desc);

-- ---------------------------------------------------------------- analytics

create table public.app_visits (
  id bigint generated always as identity primary key,
  app_id uuid not null references public.app_backends(id) on delete cascade,
  view_id text not null check (view_id ~ '^[A-Za-z0-9]{8,32}$'),
  session_id text not null check (session_id ~ '^[A-Za-z0-9]{8,32}$'),
  path text not null check (char_length(path) between 1 and 300),
  source text not null check (char_length(source) between 1 and 120),
  channel text not null check (char_length(channel) between 1 and 40),
  device text not null check (device in ('Desktop', 'Mobile', 'Tablet')),
  browser text not null check (char_length(browser) between 1 and 40),
  country text check (country ~ '^[A-Z]{2}$'),
  region text check (char_length(region) <= 80),
  city text check (char_length(city) <= 80),
  -- Shortened before it is stored (the last part is dropped), so it doesn't point at one person
  ip text check (char_length(ip) <= 45),
  seconds integer not null default 0 check (seconds between 0 and 7200),
  created_at timestamptz not null default now()
);
create unique index app_visits_view on public.app_visits (app_id, view_id);
create index app_visits_time on public.app_visits (app_id, created_at desc);
alter table public.app_visits enable row level security;

-- Adds one page view. Answers 'limit' when an app or one address sends too many.
create function public.app_visit_add(
  p_app uuid, p_view text, p_session text, p_path text, p_source text, p_channel text,
  p_device text, p_browser text, p_country text, p_region text, p_city text, p_ip text
) returns text
language plpgsql security definer set search_path to ''
as $$
declare
  v_app bigint;
  v_ip bigint;
begin
  select count(*), count(*) filter (where ip = p_ip) into v_app, v_ip
  from public.app_visits where app_id = p_app and created_at > now() - interval '1 minute';
  if v_app >= 1200 or v_ip >= 120 then
    return 'limit';
  end if;
  insert into public.app_visits (app_id, view_id, session_id, path, source, channel, device, browser, country, region, city, ip)
  values (p_app, p_view, p_session, p_path, p_source, p_channel, p_device, p_browser, p_country, p_region, p_city, p_ip)
  on conflict do nothing;
  return 'ok';
end $$;

-- Time on page, sent again as it grows: the largest value counts
create function public.app_visit_time(p_app uuid, p_view text, p_seconds integer) returns void
language sql security definer set search_path to ''
as $$
  update public.app_visits set seconds = greatest(seconds, least(greatest(p_seconds, 0), 7200))
  where app_id = p_app and view_id = p_view and created_at > now() - interval '1 day';
$$;

create function public.app_analytics(p_app uuid, p_from date, p_to date, p_tz text) returns jsonb
language sql stable security definer set search_path to ''
as $$
  with b as (
    select p_from::timestamp at time zone p_tz as a, (p_to + 1)::timestamp at time zone p_tz as z
  ),
  v as materialized (
    select x.session_id, x.path, x.source, x.channel, x.device, x.browser, x.country, x.region, x.city, x.ip, x.seconds,
           (x.created_at at time zone p_tz)::date as day
    from public.app_visits x, b
    where x.app_id = p_app and x.created_at >= b.a and x.created_at < b.z
  ),
  s as materialized (
    select session_id, min(day) as day, sum(seconds) as seconds, min(source) as source, min(channel) as channel from v group by session_id
  ),
  -- Opt-ins: forms sent on the published site
  o as (
    select (r.created_at at time zone p_tz)::date as day
    from public.app_records r, b
    where r.app_id = p_app and r.collection like 'inbox\_%' and r.source = 'site' and r.created_at >= b.a and r.created_at < b.z
  ),
  d as (select g::date as day from generate_series(p_from::timestamp, p_to::timestamp, interval '1 day') g),
  by_day as (select day, count(*) as views, count(distinct (session_id, path)) as uniq from v group by day),
  time_day as (select day, round(avg(seconds)) as seconds from s group by day),
  opt_day as (select day, count(*) as n from o group by day),
  top_sources as (select source as name from s group by source order by count(*) desc, source limit 5),
  top_channels as (select channel as name from s group by channel order by count(*) desc, channel limit 5)
  select jsonb_build_object(
    'views', (select count(*) from v),
    'unique', (select count(*) from (select distinct session_id, path from v) u),
    'sessions', (select count(*) from s),
    'optins', (select count(*) from o),
    'avgSeconds', (select coalesce(round(avg(seconds)), 0) from s),
    'shortExits', (select count(*) from s where seconds < 30),
    'days', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'day', d.day, 'views', coalesce(bd.views, 0), 'unique', coalesce(bd.uniq, 0),
        'optins', coalesce(od.n, 0), 'seconds', coalesce(td.seconds, 0)) order by d.day), '[]'::jsonb)
      from d left join by_day bd using (day) left join time_day td using (day) left join opt_day od using (day)
    ),
    'pages', (
      select coalesce(jsonb_agg(jsonb_build_object('path', t.path, 'views', t.views, 'sessions', t.sessions, 'seconds', t.seconds) order by t.views desc, t.path), '[]'::jsonb)
      from (select path, count(*) as views, count(distinct session_id) as sessions, round(avg(seconds)) as seconds from v group by path order by views desc, path limit 100) t
    ),
    'devices', (select coalesce(jsonb_agg(jsonb_build_object('name', t.name, 'count', t.n) order by t.n desc, t.name), '[]'::jsonb) from (select device as name, count(*) as n from v group by 1) t),
    'browsers', (select coalesce(jsonb_agg(jsonb_build_object('name', t.name, 'count', t.n) order by t.n desc, t.name), '[]'::jsonb) from (select browser as name, count(*) as n from v group by 1 order by n desc, name limit 8) t),
    'ips', (select coalesce(jsonb_agg(jsonb_build_object('name', t.name, 'count', t.n) order by t.n desc, t.name), '[]'::jsonb) from (select ip as name, count(*) as n from v where ip is not null group by 1 order by n desc, name limit 8) t),
    'countries', (select coalesce(jsonb_agg(jsonb_build_object('name', t.name, 'count', t.n) order by t.n desc, t.name), '[]'::jsonb) from (select coalesce(country, '') as name, count(*) as n from v group by 1 order by n desc, name limit 60) t),
    'regions', (select coalesce(jsonb_agg(jsonb_build_object('name', t.name, 'count', t.n) order by t.n desc, t.name), '[]'::jsonb) from (select concat_ws(', ', region, country) as name, count(*) as n from v where region is not null group by 1 order by n desc, name limit 60) t),
    'cities', (select coalesce(jsonb_agg(jsonb_build_object('name', t.name, 'count', t.n) order by t.n desc, t.name), '[]'::jsonb) from (select concat_ws(', ', city, country) as name, count(*) as n from v where city is not null group by 1 order by n desc, name limit 60) t),
    'sources', (
      select coalesce(jsonb_agg(jsonb_build_object('day', t.day, 'name', t.name, 'count', t.n) order by t.day, t.name), '[]'::jsonb)
      from (
        select x.day, x.name, count(*) as n
        from (select s.day, case when exists (select 1 from top_sources k where k.name = s.source) then s.source else 'Other' end as name from s) x
        group by x.day, x.name
      ) t
    ),
    'channels', (
      select coalesce(jsonb_agg(jsonb_build_object('day', t.day, 'name', t.name, 'count', t.n) order by t.day, t.name), '[]'::jsonb)
      from (
        select x.day, x.name, count(*) as n
        from (select s.day, case when exists (select 1 from top_channels k where k.name = s.channel) then s.channel else 'Other' end as name from s) x
        group by x.day, x.name
      ) t
    )
  );
$$;

-- What visitors sent through the app's forms (collections that start with inbox_)
create function public.app_submissions(p_app uuid, p_form text, p_from date, p_to date, p_tz text, p_search text, p_limit integer, p_offset integer) returns jsonb
language sql stable security definer set search_path to ''
as $$
  with b as (
    select p_from::timestamp at time zone p_tz as a, (p_to + 1)::timestamp at time zone p_tz as z
  ),
  r as materialized (
    select x.id, x.collection as form, x.data, x.source, x.created_at
    from public.app_records x, b
    where x.app_id = p_app and x.collection like 'inbox\_%' and x.created_at >= b.a and x.created_at < b.z
      and (p_form = '' or x.collection = p_form)
      and (p_search = '' or exists (select 1 from jsonb_each_text(x.data) e where strpos(lower(e.value), lower(p_search)) > 0))
  )
  select jsonb_build_object(
    'total', (select count(*) from r),
    'forms', (select coalesce(jsonb_agg(distinct collection order by collection), '[]'::jsonb) from public.app_records where app_id = p_app and collection like 'inbox\_%'),
    'items', (select coalesce(jsonb_agg(to_jsonb(p) order by p.created_at desc, p.id), '[]'::jsonb) from (select * from r order by created_at desc, id limit p_limit offset p_offset) p)
  );
$$;

-- ---------------------------------------------------------------- workflows: what happens after a form or a chat

create table public.app_workflows (
  id uuid primary key default gen_random_uuid(),
  app_id uuid not null references public.app_backends(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 80),
  event text not null default 'form' check (event in ('form', 'chat')),
  -- One form, or every form when empty
  form text check (form ~ '^inbox_[a-z0-9_]{1,42}$'),
  kind text not null check (kind in ('webhook', 'email', 'slack')),
  config jsonb not null default '{}'::jsonb check (jsonb_typeof(config) = 'object' and octet_length(config::text) <= 4000),
  enabled boolean not null default true,
  runs integer not null default 0,
  last_run_at timestamptz,
  last_status text check (last_status in ('ok', 'failed')),
  last_error text check (char_length(last_error) <= 500),
  created_at timestamptz not null default now()
);
create index app_workflows_app on public.app_workflows (app_id);
alter table public.app_workflows enable row level security;

-- Notes how a run went. Counted in the database, so runs at the same moment are all counted.
create function public.app_workflow_ran(p_id uuid, p_error text) returns void
language sql security definer set search_path to ''
as $$
  update public.app_workflows set runs = runs + 1, last_run_at = now(),
    last_status = case when p_error is null then 'ok' else 'failed' end, last_error = left(p_error, 500)
  where id = p_id;
$$;

-- ---------------------------------------------------------------- chat widgets

create table public.app_chat_widgets (
  id uuid primary key default gen_random_uuid(),
  app_id uuid not null references public.app_backends(id) on delete cascade,
  kind text not null check (kind in ('live', 'message')),
  name text not null check (char_length(name) between 1 and 60),
  settings jsonb not null default '{}'::jsonb check (jsonb_typeof(settings) = 'object' and octet_length(settings::text) <= 4000),
  enabled boolean not null default true,
  created_at timestamptz not null default now()
);
create index app_chat_widgets_app on public.app_chat_widgets (app_id);
alter table public.app_chat_widgets enable row level security;

create table public.app_chat_stats (
  widget_id uuid not null references public.app_chat_widgets(id) on delete cascade,
  day date not null,
  loaded integer not null default 0,
  opened integer not null default 0,
  primary key (widget_id, day)
);
alter table public.app_chat_stats enable row level security;

create table public.app_chats (
  id uuid primary key default gen_random_uuid(),
  app_id uuid not null references public.app_backends(id) on delete cascade,
  widget_id uuid not null references public.app_chat_widgets(id) on delete cascade,
  token_hash text not null,
  name text check (char_length(name) <= 120),
  email text check (char_length(email) <= 254),
  phone text check (char_length(phone) <= 40),
  status text not null default 'open' check (status in ('open', 'closed')),
  rating smallint check (rating between 1 and 5),
  feedback text check (char_length(feedback) <= 1000),
  page text check (char_length(page) <= 300),
  country text check (country ~ '^[A-Z]{2}$'),
  source text check (source in ('site', 'preview')),
  -- Messages from the visitor the owner hasn't opened yet
  unread integer not null default 0,
  messages integer not null default 0,
  last_message_at timestamptz,
  created_at timestamptz not null default now()
);
create index app_chats_app on public.app_chats (app_id, created_at desc);
create index app_chats_widget on public.app_chats (widget_id);
create index app_chats_unread on public.app_chats (app_id) where unread > 0;
alter table public.app_chats enable row level security;

create table public.app_chat_messages (
  id bigint generated always as identity primary key,
  chat_id uuid not null references public.app_chats(id) on delete cascade,
  sender text not null check (sender in ('visitor', 'owner', 'system')),
  body text not null check (char_length(body) between 1 and 4000),
  created_at timestamptz not null default now()
);
create index app_chat_messages_chat on public.app_chat_messages (chat_id, id);
alter table public.app_chat_messages enable row level security;

create function public.app_chat_count(p_widgets uuid[], p_what text) returns void
language sql security definer set search_path to ''
as $$
  insert into public.app_chat_stats as c (widget_id, day, loaded, opened)
  select w, (now() at time zone 'utc')::date, (p_what = 'loaded')::int, (p_what = 'opened')::int from unnest(p_widgets) w
  on conflict (widget_id, day) do update set loaded = c.loaded + excluded.loaded, opened = c.opened + excluded.opened;
$$;

-- Saves a message and keeps the chat's counters right, in one step
create function public.app_chat_say(p_chat uuid, p_sender text, p_body text) returns jsonb
language plpgsql security definer set search_path to ''
as $$
declare
  v public.app_chat_messages;
begin
  insert into public.app_chat_messages (chat_id, sender, body) values (p_chat, p_sender, p_body) returning * into v;
  update public.app_chats set
    messages = messages + 1,
    last_message_at = v.created_at,
    unread = case when p_sender = 'visitor' then unread + 1 else unread end,
    -- Writing again opens a finished chat
    status = case when p_sender = 'visitor' then 'open' else status end
  where id = p_chat;
  return jsonb_build_object('id', v.id, 'sender', v.sender, 'body', v.body, 'created_at', v.created_at);
end $$;

create function public.app_chat_leads(p_app uuid, p_widget uuid, p_from date, p_to date, p_tz text, p_search text, p_limit integer, p_offset integer) returns jsonb
language sql stable security definer set search_path to ''
as $$
  with b as (
    select p_from::timestamp at time zone p_tz as a, (p_to + 1)::timestamp at time zone p_tz as z
  ),
  w as (select id, name, kind from public.app_chat_widgets where app_id = p_app and (p_widget is null or id = p_widget)),
  c as (
    select x.id, x.widget_id, w.name as widget, w.kind, x.name, x.email, x.phone, x.status, x.rating, x.feedback, x.page, x.country, x.source, x.unread, x.messages, x.created_at, x.last_message_at
    from public.app_chats x join w on w.id = x.widget_id cross join b
    where x.app_id = p_app and x.created_at >= b.a and x.created_at < b.z
  ),
  f as (
    select * from c where p_search = '' or strpos(lower(concat_ws(' ', c.name, c.email, c.phone)), lower(p_search)) > 0
  ),
  t as (
    select coalesce(sum(st.loaded), 0) as loaded, coalesce(sum(st.opened), 0) as opened
    from public.app_chat_stats st join w on w.id = st.widget_id where st.day between p_from and p_to
  )
  select jsonb_build_object(
    'loaded', (select loaded from t),
    'opened', (select opened from t),
    'rated', (select count(rating) from c),
    'rating', (select round(avg(rating), 1) from c),
    'total', (select count(*) from f),
    'items', (select coalesce(jsonb_agg(to_jsonb(p) order by p.created_at desc, p.id), '[]'::jsonb) from (select * from f order by created_at desc, id limit p_limit offset p_offset) p)
  );
$$;

-- ---------------------------------------------------------------- payments

-- Keys an owner saved for one app. The key itself is in Vault, encrypted; here is only what may be shown.
create table public.app_secrets (
  app_id uuid not null references public.app_backends(id) on delete cascade,
  name text not null check (name ~ '^[a-z0-9_]{1,60}$'),
  secret_id uuid not null,
  hint text check (char_length(hint) <= 40),
  public_value text check (char_length(public_value) <= 200),
  created_at timestamptz not null default now(),
  primary key (app_id, name)
);
alter table public.app_secrets enable row level security;

create function public.app_secret_set(p_app uuid, p_name text, p_secret text, p_hint text, p_public text) returns void
language plpgsql security definer set search_path to ''
as $$
declare
  v_id uuid;
begin
  select s.secret_id into v_id from public.app_secrets s where s.app_id = p_app and s.name = p_name for update;
  if v_id is null then
    v_id := vault.create_secret(p_secret, 'app:' || p_app::text || ':' || p_name, 'Key saved by an app owner in AI Studio');
    insert into public.app_secrets (app_id, name, secret_id, hint, public_value) values (p_app, p_name, v_id, p_hint, p_public);
  else
    perform vault.update_secret(v_id, p_secret);
    update public.app_secrets set hint = p_hint, public_value = p_public, created_at = now() where app_id = p_app and name = p_name;
  end if;
end $$;

create function public.app_secret_get(p_app uuid, p_name text) returns text
language sql stable security definer set search_path to ''
as $$
  select d.decrypted_secret from public.app_secrets s join vault.decrypted_secrets d on d.id = s.secret_id
  where s.app_id = p_app and s.name = p_name;
$$;

-- Removing a key (or the whole app) also removes it from Vault
create function public.app_secrets_forget() returns trigger
language plpgsql security definer set search_path to ''
as $$
begin
  delete from vault.secrets where id = old.secret_id;
  return old;
end $$;
create trigger app_secrets_forget after delete on public.app_secrets for each row execute function public.app_secrets_forget();

create table public.app_products (
  id uuid primary key default gen_random_uuid(),
  app_id uuid not null references public.app_backends(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 120),
  description text check (char_length(description) <= 500),
  image_url text check (char_length(image_url) <= 500),
  price_minor bigint not null check (price_minor between 1 and 99999999999),
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index app_products_app on public.app_products (app_id, created_at);
alter table public.app_products enable row level security;

create table public.app_orders (
  id uuid primary key default gen_random_uuid(),
  app_id uuid not null references public.app_backends(id) on delete cascade,
  product_id uuid references public.app_products(id) on delete set null,
  user_id uuid references public.app_users(id) on delete set null,
  product_name text not null check (char_length(product_name) <= 120),
  quantity integer not null default 1 check (quantity between 1 and 999),
  amount_minor bigint not null check (amount_minor > 0),
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  provider text not null check (provider in ('stripe', 'razorpay')),
  mode text not null check (mode in ('test', 'live')),
  status text not null default 'pending' check (status in ('pending', 'paid', 'failed', 'expired')),
  provider_ref text check (char_length(provider_ref) <= 200),
  customer_email text check (char_length(customer_email) <= 254),
  customer_name text check (char_length(customer_name) <= 120),
  created_at timestamptz not null default now(),
  paid_at timestamptz
);
create index app_orders_app on public.app_orders (app_id, created_at desc);
create index app_orders_product on public.app_orders (product_id);
create index app_orders_user on public.app_orders (user_id);
alter table public.app_orders enable row level security;

create function public.app_paid_totals(p_app uuid, p_mode text) returns jsonb
language sql stable security definer set search_path to ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object('currency', t.currency, 'amount_minor', t.amount, 'count', t.n) order by t.n desc, t.currency), '[]'::jsonb)
  from (select currency, sum(amount_minor) as amount, count(*) as n from public.app_orders where app_id = p_app and mode = p_mode and status = 'paid' group by currency) t;
$$;

-- ---------------------------------------------------------------- database pages

-- One filter on one record. Missing values never match, except "is empty" and "is not".
create function public.app_row_matches(r public.app_records, f jsonb) returns boolean
language sql stable set search_path to ''
as $$
  select coalesce(
    case f->>'op'
      when 'is' then v.t = (f->>'value')
      when 'is_not' then v.t is distinct from (f->>'value')
      when 'contains' then strpos(lower(v.t), lower(f->>'value')) > 0
      when 'empty' then coalesce(v.t, '') = ''
      when 'not_empty' then coalesce(v.t, '') <> ''
      when 'more' then case when v.t ~ '^-?[0-9]{1,30}(\.[0-9]{1,30})?$' and (f->>'value') ~ '^-?[0-9]{1,30}(\.[0-9]{1,30})?$' then v.t::numeric > (f->>'value')::numeric else v.t > (f->>'value') end
      when 'less' then case when v.t ~ '^-?[0-9]{1,30}(\.[0-9]{1,30})?$' and (f->>'value') ~ '^-?[0-9]{1,30}(\.[0-9]{1,30})?$' then v.t::numeric < (f->>'value')::numeric else v.t < (f->>'value') end
      else true
    end, false)
  from (
    select case f->>'field'
      when 'id' then r.id::text
      when 'created_at' then r.created_at::text
      when 'updated_at' then r.updated_at::text
      when 'created_by' then r.created_by::text
      else r.data ->> (f->>'field')
    end as t
  ) v;
$$;

create function public.app_rows(p_app uuid, p_collection text, p_filters jsonb, p_sort text, p_desc boolean, p_limit integer, p_offset integer) returns jsonb
language sql stable security definer set search_path to ''
as $$
  with m as materialized (
    select r.id, r.data, r.created_at, r.updated_at, r.created_by, r.source
    from public.app_records r
    where r.app_id = p_app and r.collection = p_collection
      and not exists (select 1 from jsonb_array_elements(p_filters) f where not public.app_row_matches(r, f))
  )
  select jsonb_build_object(
    'total', (select count(*) from m),
    'fields', (
      select coalesce(jsonb_agg(k.k order by k.n desc, k.k), '[]'::jsonb)
      from (
        select e.k, count(*) as n
        from (select data from public.app_records where app_id = p_app and collection = p_collection order by created_at desc limit 500) s,
             lateral jsonb_object_keys(s.data) e(k)
        group by e.k order by n desc, e.k limit 60
      ) k
    ),
    'items', (
      select coalesce(jsonb_agg(to_jsonb(p) - 'n' order by p.n), '[]'::jsonb)
      from (
        select q.*, row_number() over () as n
        from (
          select * from m
          order by
            case when p_sort = 'created_at' and not p_desc then m.created_at end asc,
            case when p_sort = 'created_at' and p_desc then m.created_at end desc,
            case when p_sort = 'updated_at' and not p_desc then m.updated_at end asc,
            case when p_sort = 'updated_at' and p_desc then m.updated_at end desc,
            case when p_sort not in ('created_at', 'updated_at') and not p_desc then m.data -> p_sort end asc nulls last,
            case when p_sort not in ('created_at', 'updated_at') and p_desc then m.data -> p_sort end desc nulls last,
            m.created_at desc, m.id
          limit p_limit offset p_offset
        ) q
      ) p
    )
  );
$$;

create function public.app_signups(p_app uuid, p_from date, p_to date, p_tz text) returns jsonb
language sql stable security definer set search_path to ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object('day', d.day, 'count', coalesce(u.n, 0)) order by d.day), '[]'::jsonb)
  from (select g::date as day from generate_series(p_from::timestamp, p_to::timestamp, interval '1 day') g) d
  left join (
    select (created_at at time zone p_tz)::date as day, count(*) as n from public.app_users
    where app_id = p_app and not is_guest
      and created_at >= p_from::timestamp at time zone p_tz and created_at < (p_to + 1)::timestamp at time zone p_tz
    group by 1
  ) u using (day);
$$;

-- What an app takes up. Files are in two storage buckets: one public, one private.
create or replace function public.app_file_bytes(p_app uuid) returns bigint
language sql stable security definer set search_path to ''
as $$
  select coalesce(sum((o.metadata->>'size')::bigint), 0)::bigint from storage.objects o
  where o.bucket_id in ('app-files', 'app-private') and (storage.foldername(o.name))[1] = p_app::text;
$$;

create function public.app_bucket_files(p_app uuid) returns table(bucket text, files bigint, bytes bigint)
language sql stable security definer set search_path to ''
as $$
  select coalesce((storage.foldername(o.name))[2], ''), count(*), coalesce(sum((o.metadata->>'size')::bigint), 0)::bigint
  from storage.objects o
  where o.bucket_id in ('app-files', 'app-private') and (storage.foldername(o.name))[1] = p_app::text
  group by 1;
$$;

create function public.app_usage(p_app uuid) returns jsonb
language sql stable security definer set search_path to ''
as $$
  select jsonb_build_object(
    'records', (select count(*) from public.app_records where app_id = p_app),
    'recordBytes', (select coalesce(sum(pg_column_size(data)), 0) from public.app_records where app_id = p_app),
    'users', (select count(*) from public.app_users where app_id = p_app),
    'files', (select coalesce(sum(files), 0) from public.app_bucket_files(p_app)),
    'fileBytes', public.app_file_bytes(p_app),
    'version', split_part(current_setting('server_version'), ' ', 1)
  );
$$;

-- What "Optimize" finds and, when asked, clears: sign-ins that ran out and guests who never came back
create function public.app_optimize(p_app uuid, p_run boolean) returns jsonb
language plpgsql security definer set search_path to ''
as $$
declare
  v_sessions bigint;
  v_guests bigint;
begin
  select count(*) into v_sessions from public.app_sessions where app_id = p_app and expires_at < now();
  select count(*) into v_guests from public.app_users u
  where u.app_id = p_app and u.is_guest and u.created_at < now() - interval '30 days'
    and not exists (select 1 from public.app_records r where r.created_by = u.id);
  if p_run then
    delete from public.app_sessions where app_id = p_app and expires_at < now();
    delete from public.app_users u
    where u.app_id = p_app and u.is_guest and u.created_at < now() - interval '30 days'
      and not exists (select 1 from public.app_records r where r.created_by = u.id);
  end if;
  return jsonb_build_object(
    'sessions', v_sessions,
    'guests', v_guests,
    'large', (
      select coalesce(jsonb_agg(jsonb_build_object('collection', t.collection, 'records', t.n, 'average', t.avg) order by t.avg desc), '[]'::jsonb)
      from (select collection, count(*) as n, round(avg(pg_column_size(data))) as avg from public.app_records where app_id = p_app group by collection having avg(pg_column_size(data)) > 8000) t
    ),
    'full', (
      select coalesce(jsonb_agg(jsonb_build_object('collection', t.collection, 'records', t.n) order by t.n desc), '[]'::jsonb)
      from (select collection, count(*) as n from public.app_records where app_id = p_app group by collection having count(*) > 5000) t
    ),
    'records', (select count(*) from public.app_records where app_id = p_app)
  );
end $$;

-- ---------------------------------------------------------------- backups

create table public.app_backups (
  id uuid primary key default gen_random_uuid(),
  app_id uuid not null references public.app_backends(id) on delete cascade,
  kind text not null check (kind in ('daily', 'manual', 'safety')),
  records integer not null,
  users integer not null,
  bytes bigint not null,
  digest text not null,
  content jsonb not null,
  created_at timestamptz not null default now()
);
create index app_backups_app on public.app_backups (app_id, created_at desc);
alter table public.app_backups enable row level security;

-- Copies an app's records, accounts and products. Answers { id } or why nothing was copied.
create function public.app_backup_take(p_app uuid, p_kind text) returns jsonb
language plpgsql security definer set search_path to ''
as $$
declare
  v_records bigint;
  v_users bigint;
  v_products bigint;
  v_bytes bigint;
  v_digest text;
  v_id uuid;
begin
  select count(*), coalesce(sum(octet_length(data::text)), 0) into v_records, v_bytes from public.app_records where app_id = p_app;
  select count(*) into v_users from public.app_users where app_id = p_app;
  select count(*) into v_products from public.app_products where app_id = p_app;
  if v_records + v_users + v_products = 0 then
    return jsonb_build_object('skipped', 'empty');
  end if;
  if v_bytes > 40 * 1024 * 1024 then
    return jsonb_build_object('skipped', 'too_large');
  end if;
  select md5(concat_ws('|',
    (select md5(coalesce(string_agg(r.id::text || r.updated_at::text, ',' order by r.id), '')) from public.app_records r where r.app_id = p_app),
    (select md5(coalesce(string_agg(u.id::text || u.is_admin::text || coalesce(u.email, '') || coalesce(u.name, '') || coalesce(u.password_hash, ''), ',' order by u.id), '')) from public.app_users u where u.app_id = p_app),
    (select md5(coalesce(string_agg(p.id::text || p.updated_at::text, ',' order by p.id), '')) from public.app_products p where p.app_id = p_app)
  )) into v_digest;
  -- A day without changes keeps the copy from before
  if p_kind = 'daily' and v_digest = (select b.digest from public.app_backups b where b.app_id = p_app order by b.created_at desc limit 1) then
    return jsonb_build_object('skipped', 'unchanged');
  end if;
  insert into public.app_backups (app_id, kind, records, users, bytes, digest, content)
  values (p_app, p_kind, v_records, v_users, v_bytes, v_digest, jsonb_build_object(
    'records', (select coalesce(jsonb_agg(to_jsonb(r) - 'app_id'), '[]'::jsonb) from public.app_records r where r.app_id = p_app),
    'users', (select coalesce(jsonb_agg(to_jsonb(u) - 'app_id' - 'failed_attempts' - 'locked_until'), '[]'::jsonb) from public.app_users u where u.app_id = p_app),
    'products', (select coalesce(jsonb_agg(to_jsonb(p) - 'app_id'), '[]'::jsonb) from public.app_products p where p.app_id = p_app)
  )) returning id into v_id;
  -- Seven daily copies, three made by hand and three made before a restore
  delete from public.app_backups where id in (
    select x.id from (
      select b.id, b.kind, row_number() over (partition by b.kind order by b.created_at desc, b.id) as n from public.app_backups b where b.app_id = p_app
    ) x where x.n > case x.kind when 'daily' then 7 else 3 end
  );
  return jsonb_build_object('id', v_id);
end $$;

-- Puts an app's data back as it was. Accounts made since then stay; records are replaced.
create function public.app_backup_restore(p_app uuid, p_backup uuid) returns jsonb
language plpgsql security definer set search_path to ''
as $$
declare
  v public.app_backups;
  v_safety jsonb;
begin
  select * into v from public.app_backups where id = p_backup and app_id = p_app;
  if not found then
    raise exception 'This backup no longer exists.' using errcode = 'P0002';
  end if;
  v_safety := public.app_backup_take(p_app, 'safety');
  if v_safety->>'skipped' = 'too_large' then
    raise exception 'This app has grown too large for a safety copy, so nothing was restored.' using errcode = 'P0001';
  end if;

  insert into public.app_users (id, app_id, email, name, password_hash, is_admin, is_guest, created_at, last_sign_in_at)
  select (u->>'id')::uuid, p_app, u->>'email', u->>'name', u->>'password_hash', coalesce((u->>'is_admin')::boolean, false), coalesce((u->>'is_guest')::boolean, false),
         (u->>'created_at')::timestamptz, (u->>'last_sign_in_at')::timestamptz
  from jsonb_array_elements(v.content->'users') u
  on conflict do nothing;

  delete from public.app_records where app_id = p_app;
  insert into public.app_records (id, app_id, collection, data, created_by, created_at, updated_at, source)
  select (r->>'id')::uuid, p_app, r->>'collection', r->'data',
         (select u.id from public.app_users u where u.id = (r->>'created_by')::uuid and u.app_id = p_app),
         (r->>'created_at')::timestamptz, (r->>'updated_at')::timestamptz, r->>'source'
  from jsonb_array_elements(v.content->'records') r;

  insert into public.app_products (id, app_id, name, description, image_url, price_minor, currency, active, created_at, updated_at)
  select (p->>'id')::uuid, p_app, p->>'name', p->>'description', p->>'image_url', (p->>'price_minor')::bigint, p->>'currency', (p->>'active')::boolean,
         (p->>'created_at')::timestamptz, (p->>'updated_at')::timestamptz
  from jsonb_array_elements(v.content->'products') p
  on conflict (id) do update set name = excluded.name, description = excluded.description, image_url = excluded.image_url,
    price_minor = excluded.price_minor, currency = excluded.currency, active = excluded.active, updated_at = now();

  return jsonb_build_object('records', v.records, 'users', v.users, 'safety', v_safety->>'id');
end $$;

-- Every night: copy each app's data and clear what is past its keeping time
create function public.app_nightly() returns void
language plpgsql security definer set search_path to ''
as $$
declare
  a record;
begin
  for a in select id from public.app_backends loop
    begin
      perform public.app_backup_take(a.id, 'daily');
    exception when others then
      raise warning 'Backup of app % failed: %', a.id, sqlerrm;
    end;
  end loop;
  delete from public.app_visits where created_at < now() - interval '13 months';
  delete from public.app_action_runs where created_at < now() - interval '180 days';
  delete from public.app_sessions where expires_at < now() - interval '7 days';
  update public.app_orders set status = 'expired' where status = 'pending' and created_at < now() - interval '7 days';
end $$;

-- ---------------------------------------------------------------- file buckets

create table public.app_buckets (
  id uuid primary key default gen_random_uuid(),
  app_id uuid not null references public.app_backends(id) on delete cascade,
  name text not null check (name ~ '^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$'),
  is_public boolean not null default true,
  created_at timestamptz not null default now(),
  unique (app_id, name)
);
alter table public.app_buckets enable row level security;

-- Files of private buckets: opened only with short-lived links
insert into storage.buckets (id, name, public, file_size_limit) values ('app-private', 'app-private', false, 5242880) on conflict (id) do nothing;

-- ---------------------------------------------------------------- connectors: MCP servers and activity

create table public.app_mcp_servers (
  id uuid primary key default gen_random_uuid(),
  app_id uuid not null references public.app_backends(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 60),
  slug text not null check (slug ~ '^[A-Z0-9]{1,20}$'),
  url text not null check (char_length(url) <= 500 and url like 'https://%'),
  tools jsonb not null default '[]'::jsonb check (jsonb_typeof(tools) = 'array' and octet_length(tools::text) <= 500000),
  status text not null default 'ok' check (status in ('ok', 'error')),
  error text check (char_length(error) <= 300),
  checked_at timestamptz,
  created_at timestamptz not null default now(),
  unique (app_id, slug)
);
alter table public.app_mcp_servers enable row level security;

create function public.app_activity(p_app uuid, p_since timestamptz, p_toolkit text, p_status text, p_search text, p_limit integer, p_offset integer) returns jsonb
language sql stable security definer set search_path to ''
as $$
  with r as (
    select id, coalesce(toolkit, '') as toolkit, tool_slug, coalesce(status, case when ok then 'succeeded' else 'failed' end) as status, duration_ms, created_at
    from public.app_action_runs where app_id = p_app and created_at >= p_since
  ),
  s as (select * from r where p_toolkit = '' or toolkit = p_toolkit),
  f as (select * from s where (p_status = '' or status = p_status) and (p_search = '' or strpos(lower(tool_slug), lower(p_search)) > 0))
  select jsonb_build_object(
    'total', (select count(*) from s),
    'counts', jsonb_build_object(
      'succeeded', (select count(*) from s where status = 'succeeded'),
      'not_completed', (select count(*) from s where status = 'not_completed'),
      'failed', (select count(*) from s where status = 'failed'),
      'blocked', (select count(*) from s where status = 'blocked')),
    'medianMs', (select round((percentile_cont(0.5) within group (order by duration_ms))::numeric) from s where duration_ms is not null and status <> 'blocked'),
    'connections', (select coalesce(jsonb_agg(distinct toolkit order by toolkit), '[]'::jsonb) from r where toolkit <> ''),
    'matching', (select count(*) from f),
    'items', (select coalesce(jsonb_agg(to_jsonb(p) order by p.created_at desc, p.id desc), '[]'::jsonb) from (select * from f order by created_at desc, id desc limit p_limit offset p_offset) p)
  );
$$;

-- ---------------------------------------------------------------- Git

create table public.project_git (
  project_id uuid primary key references public.projects(id) on delete cascade,
  owner_id uuid not null references public.profiles(id) on delete cascade,
  repo text not null check (repo ~ '^[A-Za-z0-9_.-]{1,100}/[A-Za-z0-9_.-]{1,100}$'),
  url text not null check (char_length(url) <= 300),
  branch text not null default 'main' check (char_length(branch) <= 100),
  is_private boolean not null default true,
  auto_sync boolean not null default true,
  last_commit text,
  -- File fingerprints at the last sync: path → blob id, to see which side changed a file
  last_files jsonb not null default '{}'::jsonb,
  last_synced_at timestamptz,
  last_error text check (char_length(last_error) <= 500),
  created_at timestamptz not null default now()
);
create index project_git_owner on public.project_git (owner_id);
alter table public.project_git enable row level security;

-- ---------------------------------------------------------------- only the lumen-app function may use these

do $$
declare
  t text;
  f record;
begin
  foreach t in array array['app_visits', 'app_workflows', 'app_chat_widgets', 'app_chat_stats', 'app_chats', 'app_chat_messages', 'app_secrets',
    'app_products', 'app_orders', 'app_backups', 'app_buckets', 'app_mcp_servers', 'project_git'] loop
    execute format('revoke all on table public.%I from public, anon, authenticated', t);
    execute format('grant all on table public.%I to service_role', t);
  end loop;
  for f in
    select p.oid::regprocedure as sig from pg_proc p
    where p.pronamespace = 'public'::regnamespace and p.proname in ('app_visit_add', 'app_visit_time', 'app_analytics', 'app_submissions', 'app_workflow_ran',
      'app_chat_count', 'app_chat_say', 'app_chat_leads', 'app_secret_set', 'app_secret_get', 'app_secrets_forget', 'app_paid_totals', 'app_row_matches', 'app_rows',
      'app_signups', 'app_file_bytes', 'app_bucket_files', 'app_usage', 'app_optimize', 'app_backup_take', 'app_backup_restore', 'app_nightly', 'app_activity')
  loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
    execute format('grant execute on function %s to service_role', f.sig);
  end loop;
end $$;
