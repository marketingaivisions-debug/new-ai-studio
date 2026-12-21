-- Company AI: everyone can build on the company's DeepSeek key, with the company's OpenRouter key as a backup.
--
-- A Super Admin saves a DeepSeek API key and, if they like, a backup OpenRouter key in Admin -> Settings. Both are
-- encrypted by the AI Studio server first (like the workspace AI key and Free AI): these tables only ever hold
-- ciphertext. Each build goes to DeepSeek; when DeepSeek can't answer, it goes to OpenRouter instead.
--
-- Token limits: a daily and a monthly number of tokens for everyone (empty: no limit), and, for any person, their
-- own daily and monthly numbers instead. The AI Studio server adds each build's tokens (what the AI read and wrote)
-- after it finishes (record_company_ai_tokens); a build is refused once today's or this month's tokens are used up
-- (use_company_ai). Super Admins have no limit. Days and months are UTC.
--
-- Usage for admins: every request is also kept for 120 days with its time, tokens read and written, and its cost in
-- US dollars at the prices the admin entered (per million tokens, DeepSeek and the backup each), so Admin -> Settings
-- can show each person's tokens and cost for the last hour, today, the last 7 days and this month, by hour and by day.

create table if not exists public.company_ai (
  id boolean primary key default true check (id),
  deepseek_ciphertext text,
  deepseek_hint text,
  deepseek_model text not null default 'deepseek-chat',
  backup_ciphertext text,
  backup_hint text,
  backup_model text not null default 'deepseek/deepseek-chat',
  added_by uuid references public.profiles(id) on delete set null,
  added_at timestamptz,
  enabled boolean not null default false,
  daily_tokens bigint check (daily_tokens is null or daily_tokens between 1000 and 10000000000),
  monthly_tokens bigint check (monthly_tokens is null or monthly_tokens between 1000 and 100000000000),
  -- US dollars per million tokens: what the AI reads (input) and writes (output)
  deepseek_price_in numeric(10,4) not null default 0.28 check (deepseek_price_in between 0 and 1000),
  deepseek_price_out numeric(10,4) not null default 0.42 check (deepseek_price_out between 0 and 1000),
  backup_price_in numeric(10,4) not null default 0.28 check (backup_price_in between 0 and 1000),
  backup_price_out numeric(10,4) not null default 0.42 check (backup_price_out between 0 and 1000),
  updated_at timestamptz not null default now()
);

create table if not exists public.company_ai_usage (
  user_id uuid not null references public.profiles(id) on delete cascade,
  day date not null,
  tokens bigint not null default 0,
  input_tokens bigint not null default 0,
  output_tokens bigint not null default 0,
  cost_usd numeric(16,6) not null default 0,
  builds integer not null default 0,
  last_used_at timestamptz,
  primary key (user_id, day)
);

-- A person's own limits, in place of everyone's. Empty: no limit of that kind for them.
create table if not exists public.company_ai_limits (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  daily_tokens bigint check (daily_tokens is null or daily_tokens between 1000 and 10000000000),
  monthly_tokens bigint check (monthly_tokens is null or monthly_tokens between 1000 and 100000000000),
  set_by uuid references public.profiles(id) on delete set null,
  set_at timestamptz not null default now()
);

-- Each AI request with company AI, kept 120 days, for usage by hour
create table if not exists public.company_ai_log (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles(id) on delete cascade,
  at timestamptz not null default now(),
  input_tokens integer not null default 0,
  output_tokens integer not null default 0,
  backup boolean not null default false,
  cost_usd numeric(14,6) not null default 0
);
create index if not exists company_ai_log_user_at on public.company_ai_log (user_id, at desc);
create index if not exists company_ai_log_at on public.company_ai_log (at desc);

alter table public.company_ai enable row level security;
alter table public.company_ai_log enable row level security;
revoke all on public.company_ai_log from anon, authenticated;
alter table public.company_ai_usage enable row level security;
alter table public.company_ai_limits enable row level security;
revoke all on public.company_ai from anon, authenticated;
revoke all on public.company_ai_usage from anon, authenticated;
revoke all on public.company_ai_limits from anon, authenticated;

insert into public.company_ai (id) values (true) on conflict (id) do nothing;

-- One person's limits: their own when an admin set some, otherwise everyone's. Super Admins have none.
create or replace function public.company_ai_limits_for(p_user uuid)
returns table(daily_tokens bigint, monthly_tokens bigint, custom boolean)
language plpgsql
stable security definer
set search_path = ''
as $$
declare
  v public.company_ai;
  v_own public.company_ai_limits;
  v_role text;
begin
  select role into v_role from public.profiles where id = p_user;
  if v_role = 'super_admin' then
    return query select null::bigint, null::bigint, false;
    return;
  end if;
  select * into v_own from public.company_ai_limits where user_id = p_user;
  if found then
    return query select v_own.daily_tokens, v_own.monthly_tokens, true;
    return;
  end if;
  select * into v from public.company_ai where id;
  return query select v.daily_tokens, v.monthly_tokens, false;
end $$;

-- What admins see. Never a key itself; the encrypted keys only for Super Admins, for the AI Studio server to check them.
create or replace function public.admin_company_ai_status()
returns jsonb
language plpgsql
stable security definer
set search_path = ''
as $$
declare
  v public.company_ai;
  v_day date := (now() at time zone 'utc')::date;
  v_month date := date_trunc('month', now() at time zone 'utc')::date;
  v_super boolean;
begin
  perform public.require_permission('ai.manage');
  v_super := public.has_permission('settings.manage');
  select * into v from public.company_ai where id;
  return jsonb_build_object(
    'deepseek_connected', v.deepseek_ciphertext is not null,
    'deepseek_hint', v.deepseek_hint,
    'deepseek_model', v.deepseek_model,
    'backup_connected', v.backup_ciphertext is not null,
    'backup_hint', v.backup_hint,
    'backup_model', v.backup_model,
    'added_by', (select email from public.profiles where id = v.added_by),
    'added_at', v.added_at,
    'enabled', coalesce(v.enabled, false),
    'daily_tokens', v.daily_tokens,
    'monthly_tokens', v.monthly_tokens,
    'deepseek_price_in', v.deepseek_price_in, 'deepseek_price_out', v.deepseek_price_out,
    'backup_price_in', v.backup_price_in, 'backup_price_out', v.backup_price_out,
    'tokens_hour', (select coalesce(sum(input_tokens + output_tokens), 0) from public.company_ai_log where at > now() - interval '1 hour'),
    'cost_hour', (select coalesce(sum(cost_usd), 0) from public.company_ai_log where at > now() - interval '1 hour'),
    'cost_today', (select coalesce(sum(cost_usd), 0) from public.company_ai_usage where day = v_day),
    'cost_month', (select coalesce(sum(cost_usd), 0) from public.company_ai_usage where day >= v_month),
    'backup_requests_today', (select count(*) from public.company_ai_log where backup and at >= v_day::timestamp at time zone 'utc'),
    'tokens_today', (select coalesce(sum(tokens), 0) from public.company_ai_usage where day = v_day),
    'tokens_month', (select coalesce(sum(tokens), 0) from public.company_ai_usage where day >= v_month),
    'builds_month', (select coalesce(sum(builds), 0) from public.company_ai_usage where day >= v_month),
    'people_month', (select count(distinct user_id) from public.company_ai_usage where day >= v_month and (tokens > 0 or builds > 0)),
    'deepseek_ciphertext', case when v_super then v.deepseek_ciphertext end,
    'backup_ciphertext', case when v_super then v.backup_ciphertext end
  );
end $$;

-- p_which: 'deepseek' or 'backup' (OpenRouter). p_model: the model to use with it, checked by the AI Studio server first.
create or replace function public.admin_set_company_ai_key(p_which text, p_ciphertext text, p_hint text, p_model text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.company_ai;
begin
  perform public.require_permission('settings.manage');
  if p_which not in ('deepseek', 'backup') then
    raise exception 'Unknown key.' using errcode = '22023';
  end if;
  if p_ciphertext is null or char_length(p_ciphertext) not between 40 and 2000
     or p_ciphertext !~ '^v1:[A-Za-z0-9_-]+:[A-Za-z0-9_-]+:[A-Za-z0-9_-]+$' then
    raise exception 'The key must be encrypted by the AI Studio server before it is saved.' using errcode = '22023';
  end if;
  if p_hint is null or p_hint !~ '^[A-Za-z0-9_-]{4}$' then
    raise exception 'The key hint is not valid.' using errcode = '22023';
  end if;
  if p_model is null or p_model !~ '^[A-Za-z0-9._:/-]{1,120}$' then
    raise exception 'The model name is not valid.' using errcode = '22023';
  end if;
  select * into v from public.company_ai where id;
  if p_which = 'deepseek' then
    update public.company_ai set deepseek_ciphertext = p_ciphertext, deepseek_hint = p_hint, deepseek_model = p_model,
      added_by = auth.uid(), added_at = now(), updated_at = now() where id;
  else
    update public.company_ai set backup_ciphertext = p_ciphertext, backup_hint = p_hint, backup_model = p_model,
      added_by = auth.uid(), added_at = now(), updated_at = now() where id;
  end if;
  perform public.write_audit('settings.company_ai_key', null, jsonb_build_object(
    'key', p_which, 'hint', p_hint, 'model', p_model,
    'change', case when (case when p_which = 'deepseek' then v.deepseek_hint else v.backup_hint end) is null then 'connected' else 'replaced' end));
end $$;

create or replace function public.admin_remove_company_ai_key(p_which text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.company_ai;
begin
  perform public.require_permission('settings.manage');
  if p_which not in ('deepseek', 'backup') then
    raise exception 'Unknown key.' using errcode = '22023';
  end if;
  select * into v from public.company_ai where id;
  if p_which = 'deepseek' then
    update public.company_ai set deepseek_ciphertext = null, deepseek_hint = null, updated_at = now() where id;
  else
    update public.company_ai set backup_ciphertext = null, backup_hint = null, updated_at = now() where id;
  end if;
  -- With no key left, company AI turns off
  update public.company_ai set enabled = false where id and deepseek_ciphertext is null and backup_ciphertext is null;
  perform public.write_audit('settings.company_ai_key', null, jsonb_build_object(
    'key', p_which, 'change', 'removed', 'hint', case when p_which = 'deepseek' then v.deepseek_hint else v.backup_hint end));
end $$;

-- On or off, and everyone's limits (null: no limit of that kind)
create or replace function public.admin_set_company_ai(p_enabled boolean, p_daily_tokens bigint, p_monthly_tokens bigint)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.company_ai;
begin
  perform public.require_permission('settings.manage');
  if p_daily_tokens is not null and p_daily_tokens not between 1000 and 10000000000 then
    raise exception 'The daily limit must be between 1,000 and 10,000,000,000 tokens, or empty for no limit.' using errcode = '22023';
  end if;
  if p_monthly_tokens is not null and p_monthly_tokens not between 1000 and 100000000000 then
    raise exception 'The monthly limit must be between 1,000 and 100,000,000,000 tokens, or empty for no limit.' using errcode = '22023';
  end if;
  select * into v from public.company_ai where id;
  if coalesce(p_enabled, false) and v.deepseek_ciphertext is null and v.backup_ciphertext is null then
    raise exception 'Save the DeepSeek key or the backup OpenRouter key first.' using errcode = '22023';
  end if;
  update public.company_ai set enabled = coalesce(p_enabled, false), daily_tokens = p_daily_tokens,
    monthly_tokens = p_monthly_tokens, updated_at = now() where id;
  perform public.write_audit('settings.company_ai', null, jsonb_build_object(
    'enabled', coalesce(p_enabled, false), 'daily_tokens', p_daily_tokens, 'monthly_tokens', p_monthly_tokens,
    'was_enabled', v.enabled, 'was_daily_tokens', v.daily_tokens, 'was_monthly_tokens', v.monthly_tokens));
end $$;

-- People who used company AI this month or have their own limits, with today's and this month's tokens
create or replace function public.admin_company_ai_people()
returns jsonb
language plpgsql
stable security definer
set search_path = ''
as $$
declare
  v_day date := (now() at time zone 'utc')::date;
  v_month date := date_trunc('month', now() at time zone 'utc')::date;
begin
  perform public.require_permission('ai.manage');
  return coalesce((
    select jsonb_agg(row_to_json(t) order by t.tokens_month desc, t.email)
    from (
      select p.id, p.email, p.full_name, p.role,
             coalesce((select sum(g.input_tokens + g.output_tokens) from public.company_ai_log g where g.user_id = p.id and g.at > now() - interval '1 hour'), 0) as tokens_hour,
             coalesce((select sum(g.cost_usd) from public.company_ai_log g where g.user_id = p.id and g.at > now() - interval '1 hour'), 0) as cost_hour,
             coalesce((select sum(u.tokens) from public.company_ai_usage u where u.user_id = p.id and u.day = v_day), 0) as tokens_today,
             coalesce((select sum(u.cost_usd) from public.company_ai_usage u where u.user_id = p.id and u.day = v_day), 0) as cost_today,
             coalesce((select sum(u.tokens) from public.company_ai_usage u where u.user_id = p.id and u.day > v_day - 7), 0) as tokens_week,
             coalesce((select sum(u.cost_usd) from public.company_ai_usage u where u.user_id = p.id and u.day > v_day - 7), 0) as cost_week,
             coalesce((select sum(u.cost_usd) from public.company_ai_usage u where u.user_id = p.id and u.day >= v_month), 0) as cost_month,
             (select max(u.last_used_at) from public.company_ai_usage u where u.user_id = p.id) as last_used_at,
             coalesce((select sum(u.tokens) from public.company_ai_usage u where u.user_id = p.id and u.day >= v_month), 0) as tokens_month,
             coalesce((select sum(u.builds) from public.company_ai_usage u where u.user_id = p.id and u.day >= v_month), 0) as builds_month,
             l.daily_tokens, l.monthly_tokens, l.custom
        from public.profiles p
        cross join lateral public.company_ai_limits_for(p.id) l
       where exists (select 1 from public.company_ai_limits c where c.user_id = p.id)
          or exists (select 1 from public.company_ai_usage u where u.user_id = p.id and u.day > least(v_month, v_day - 7) and (u.tokens > 0 or u.builds > 0))
       limit 500
    ) t
  ), '[]'::jsonb);
end $$;

-- One person's own limits, found by their email. p_custom false: back to everyone's limits.
create or replace function public.admin_set_company_ai_person(p_email text, p_custom boolean, p_daily_tokens bigint, p_monthly_tokens bigint)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user public.profiles;
begin
  perform public.require_permission('settings.manage');
  select * into v_user from public.profiles where lower(email) = lower(trim(coalesce(p_email, ''))) limit 1;
  if not found then
    raise exception 'Nobody with that email has an AI Studio account.' using errcode = '22023';
  end if;
  if not coalesce(p_custom, false) then
    delete from public.company_ai_limits where user_id = v_user.id;
  else
    if p_daily_tokens is not null and p_daily_tokens not between 1000 and 10000000000 then
      raise exception 'The daily limit must be between 1,000 and 10,000,000,000 tokens, or empty for no limit.' using errcode = '22023';
    end if;
    if p_monthly_tokens is not null and p_monthly_tokens not between 1000 and 100000000000 then
      raise exception 'The monthly limit must be between 1,000 and 100,000,000,000 tokens, or empty for no limit.' using errcode = '22023';
    end if;
    insert into public.company_ai_limits as l (user_id, daily_tokens, monthly_tokens, set_by, set_at)
    values (v_user.id, p_daily_tokens, p_monthly_tokens, auth.uid(), now())
    on conflict (user_id) do update
      set daily_tokens = excluded.daily_tokens, monthly_tokens = excluded.monthly_tokens, set_by = auth.uid(), set_at = now();
  end if;
  perform public.write_audit('user.company_ai_limit', v_user.id, jsonb_build_object(
    'custom', coalesce(p_custom, false), 'daily_tokens', p_daily_tokens, 'monthly_tokens', p_monthly_tokens));
  return jsonb_build_object('id', v_user.id, 'email', v_user.email);
end $$;

-- Prices in US dollars per million tokens, for the cost estimates
create or replace function public.admin_set_company_ai_prices(p_deepseek_in numeric, p_deepseek_out numeric, p_backup_in numeric, p_backup_out numeric)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.require_permission('settings.manage');
  if least(p_deepseek_in, p_deepseek_out, p_backup_in, p_backup_out) < 0 or greatest(p_deepseek_in, p_deepseek_out, p_backup_in, p_backup_out) > 1000
     or p_deepseek_in is null or p_deepseek_out is null or p_backup_in is null or p_backup_out is null then
    raise exception 'Prices must be between 0 and 1000 dollars per million tokens.' using errcode = '22023';
  end if;
  update public.company_ai set deepseek_price_in = p_deepseek_in, deepseek_price_out = p_deepseek_out,
    backup_price_in = p_backup_in, backup_price_out = p_backup_out, updated_at = now() where id;
  perform public.write_audit('settings.company_ai_prices', null, jsonb_build_object(
    'deepseek_in', p_deepseek_in, 'deepseek_out', p_deepseek_out, 'backup_in', p_backup_in, 'backup_out', p_backup_out));
end $$;

-- One person's usage: each hour of the last 24 hours and each day of the last 31 days (UTC)
create or replace function public.admin_company_ai_person_usage(p_user uuid)
returns jsonb
language plpgsql
stable security definer
set search_path = ''
as $$
declare
  v_day date := (now() at time zone 'utc')::date;
begin
  perform public.require_permission('ai.manage');
  return jsonb_build_object(
    'hours', coalesce((
      select jsonb_agg(jsonb_build_object('hour', h.hour, 'requests', h.requests, 'input_tokens', h.input_tokens,
               'output_tokens', h.output_tokens, 'cost_usd', h.cost_usd, 'backup', h.backup) order by h.hour desc)
      from (
        select date_trunc('hour', at) as hour, count(*) as requests, sum(input_tokens) as input_tokens,
               sum(output_tokens) as output_tokens, sum(cost_usd) as cost_usd, count(*) filter (where backup) as backup
          from public.company_ai_log
         where user_id = p_user and at > now() - interval '24 hours'
         group by 1
      ) h
    ), '[]'::jsonb),
    'days', coalesce((
      select jsonb_agg(jsonb_build_object('day', u.day, 'builds', u.builds, 'tokens', u.tokens, 'input_tokens', u.input_tokens,
               'output_tokens', u.output_tokens, 'cost_usd', u.cost_usd) order by u.day desc)
        from public.company_ai_usage u
       where u.user_id = p_user and u.day > v_day - 31
    ), '[]'::jsonb)
  );
end $$;

-- What the signed-in person sees: whether company AI is open to them, their limits and what they used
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
  v_day date := (now() at time zone 'utc')::date;
  v_month date := date_trunc('month', now() at time zone 'utc')::date;
begin
  if v_uid is null then return jsonb_build_object('available', false); end if;
  select * into v_profile from public.profiles where id = v_uid;
  select * into v from public.company_ai where id;
  select * into v_lim from public.company_ai_limits_for(v_uid);
  return jsonb_build_object(
    'available', coalesce(v.enabled, false) and (v.deepseek_ciphertext is not null or v.backup_ciphertext is not null)
                 and v_profile.status = 'approved' and not coalesce(v_profile.ai_paused, false),
    'daily_tokens', v_lim.daily_tokens,
    'monthly_tokens', v_lim.monthly_tokens,
    'used_today', coalesce((select sum(tokens) from public.company_ai_usage where user_id = v_uid and day = v_day), 0),
    'used_month', coalesce((select sum(tokens) from public.company_ai_usage where user_id = v_uid and day >= v_month), 0)
  );
end $$;

-- Used by the AI Studio server for each request with company AI. p_count: this request is a new build.
-- Refused once today's or this month's tokens are used up.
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
  v_lim record;
  v_day date := (now() at time zone 'utc')::date;
  v_month date := date_trunc('month', now() at time zone 'utc')::date;
  v_today bigint;
  v_month_used bigint;
begin
  if v_uid is null then return jsonb_build_object('ok', false, 'reason', 'signed_out'); end if;
  select * into v_profile from public.profiles where id = v_uid;
  if not found or v_profile.status <> 'approved' then return jsonb_build_object('ok', false, 'reason', 'not_approved'); end if;
  if v_profile.ai_paused then return jsonb_build_object('ok', false, 'reason', 'ai_paused'); end if;
  select * into v from public.company_ai where id;
  if not coalesce(v.enabled, false) or (v.deepseek_ciphertext is null and v.backup_ciphertext is null) then
    return jsonb_build_object('ok', false, 'reason', 'company_ai_off');
  end if;
  select * into v_lim from public.company_ai_limits_for(v_uid);
  v_today := coalesce((select sum(tokens) from public.company_ai_usage where user_id = v_uid and day = v_day), 0);
  v_month_used := coalesce((select sum(tokens) from public.company_ai_usage where user_id = v_uid and day >= v_month), 0);
  if v_lim.daily_tokens is not null and v_today >= v_lim.daily_tokens then
    return jsonb_build_object('ok', false, 'reason', 'limit_reached', 'period', 'day', 'used', v_today, 'limit', v_lim.daily_tokens);
  end if;
  if v_lim.monthly_tokens is not null and v_month_used >= v_lim.monthly_tokens then
    return jsonb_build_object('ok', false, 'reason', 'limit_reached', 'period', 'month', 'used', v_month_used, 'limit', v_lim.monthly_tokens);
  end if;
  if coalesce(p_count, true) then
    insert into public.company_ai_usage as u (user_id, day, builds, last_used_at)
    values (v_uid, v_day, 1, now())
    on conflict (user_id, day) do update set builds = u.builds + 1, last_used_at = now();
  end if;
  return jsonb_build_object(
    'ok', true,
    'deepseek_ciphertext', v.deepseek_ciphertext, 'deepseek_model', v.deepseek_model,
    'backup_ciphertext', v.backup_ciphertext, 'backup_model', v.backup_model,
    'used_today', v_today, 'used_month', v_month_used,
    'daily_tokens', v_lim.daily_tokens, 'monthly_tokens', v_lim.monthly_tokens
  );
end $$;

-- Used by the AI Studio server after each AI request with company AI: the tokens it read and wrote, and whether the
-- backup answered. Only ever adds, and only to the signed-in person's own count. The cost uses today's prices.
create or replace function public.record_company_ai_tokens(p_input bigint, p_output bigint, p_backup boolean default false)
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
  v_cost numeric;
begin
  if v_uid is null or v_in + v_out <= 0 then return; end if;
  select * into v from public.company_ai where id;
  v_cost := case when coalesce(p_backup, false)
    then (v_in * v.backup_price_in + v_out * v.backup_price_out) / 1000000.0
    else (v_in * v.deepseek_price_in + v_out * v.deepseek_price_out) / 1000000.0 end;
  insert into public.company_ai_log (user_id, input_tokens, output_tokens, backup, cost_usd)
  values (v_uid, v_in, v_out, coalesce(p_backup, false), v_cost);
  insert into public.company_ai_usage as u (user_id, day, tokens, input_tokens, output_tokens, cost_usd, last_used_at)
  values (v_uid, v_day, v_in + v_out, v_in, v_out, v_cost, now())
  on conflict (user_id, day) do update set tokens = u.tokens + excluded.tokens, input_tokens = u.input_tokens + excluded.input_tokens,
    output_tokens = u.output_tokens + excluded.output_tokens, cost_usd = u.cost_usd + excluded.cost_usd, last_used_at = now();
  -- Now and then, forget requests older than 120 days (the daily totals stay)
  if random() < 0.01 then
    delete from public.company_ai_log where at < now() - interval '120 days';
  end if;
end $$;

revoke all on function public.company_ai_limits_for(uuid) from public, anon, authenticated;
revoke all on function public.admin_company_ai_status() from public, anon;
revoke all on function public.admin_set_company_ai_key(text, text, text, text) from public, anon;
revoke all on function public.admin_remove_company_ai_key(text) from public, anon;
revoke all on function public.admin_set_company_ai(boolean, bigint, bigint) from public, anon;
revoke all on function public.admin_company_ai_people() from public, anon;
revoke all on function public.admin_set_company_ai_person(text, boolean, bigint, bigint) from public, anon;
revoke all on function public.my_company_ai() from public, anon;
revoke all on function public.use_company_ai(boolean) from public, anon;
revoke all on function public.record_company_ai_tokens(bigint, bigint, boolean) from public, anon;
revoke all on function public.admin_set_company_ai_prices(numeric, numeric, numeric, numeric) from public, anon;
revoke all on function public.admin_company_ai_person_usage(uuid) from public, anon;
grant execute on function public.admin_company_ai_status() to authenticated;
grant execute on function public.admin_set_company_ai_key(text, text, text, text) to authenticated;
grant execute on function public.admin_remove_company_ai_key(text) to authenticated;
grant execute on function public.admin_set_company_ai(boolean, bigint, bigint) to authenticated;
grant execute on function public.admin_company_ai_people() to authenticated;
grant execute on function public.admin_set_company_ai_person(text, boolean, bigint, bigint) to authenticated;
grant execute on function public.my_company_ai() to authenticated;
grant execute on function public.use_company_ai(boolean) to authenticated;
grant execute on function public.record_company_ai_tokens(bigint, bigint, boolean) to authenticated;
grant execute on function public.admin_set_company_ai_prices(numeric, numeric, numeric, numeric) to authenticated;
grant execute on function public.admin_company_ai_person_usage(uuid) to authenticated;
