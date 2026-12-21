-- Company AI v2 (on top of 20261221120000_company_ai.sql, already live).
--
-- Two models for everyone: AI STUDIO CORE (the newest fast model) and AI STUDIO PRO (the larger one). The provider's
-- names are never stored or shown here; the AI Studio server maps each one to its model.
--
-- Limits: a rolling 8-hour limit and a monthly limit of tokens per person (empty: no limit), for everyone, and any
-- person can have their own. The 8-hour limit replaces the daily one. Super Admins have no limit.
--
-- Pay-per-use: when someone uses up a limit, they can keep building if an admin allowed pay-per-use for them and it
-- is turned on with a price. Those tokens are billed to them at that price per million tokens, and the amount they
-- owe is kept here until an admin records a payment. Taking the money itself happens outside AI Studio.
--
-- The provider prices (what the company pays) are no longer typed in: the server works them out for each build.

-- 1. Drop the functions that change shape; they are created again below
drop function if exists public.company_ai_limits_for(uuid);
drop function if exists public.admin_company_ai_status();
drop function if exists public.admin_set_company_ai_key(text, text, text, text);
drop function if exists public.admin_remove_company_ai_key(text);
drop function if exists public.admin_set_company_ai(boolean, bigint, bigint);
drop function if exists public.admin_company_ai_people();
drop function if exists public.admin_set_company_ai_person(text, boolean, bigint, bigint);
drop function if exists public.admin_set_company_ai_prices(numeric, numeric, numeric, numeric);
drop function if exists public.admin_company_ai_person_usage(uuid);
drop function if exists public.my_company_ai();
drop function if exists public.use_company_ai(boolean);
drop function if exists public.record_company_ai_tokens(bigint, bigint, boolean);

-- 2. Tables
alter table public.company_ai rename column daily_tokens to window_tokens;
alter table public.company_ai_limits rename column daily_tokens to window_tokens;

alter table public.company_ai
  drop column if exists deepseek_model,
  drop column if exists backup_model,
  drop column if exists deepseek_price_in,
  drop column if exists deepseek_price_out,
  drop column if exists backup_price_in,
  drop column if exists backup_price_out,
  add column if not exists payg_enabled boolean not null default false,
  add column if not exists payg_price_per_million numeric(10,4) not null default 0
    check (payg_price_per_million between 0 and 1000);

alter table public.company_ai_usage
  add column if not exists payg_tokens bigint not null default 0,
  add column if not exists payg_amount_usd numeric(16,6) not null default 0;

alter table public.company_ai_log
  add column if not exists payg boolean not null default false,
  add column if not exists amount_usd numeric(14,6) not null default 0;

-- People allowed to go past their limits on pay-per-use
create table if not exists public.company_ai_payg_people (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  set_by uuid references public.profiles(id) on delete set null,
  set_at timestamptz not null default now()
);
alter table public.company_ai_payg_people enable row level security;
revoke all on public.company_ai_payg_people from anon, authenticated;

-- Payments recorded by an admin, against what someone owes for pay-per-use
create table if not exists public.company_ai_payments (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles(id) on delete cascade,
  at timestamptz not null default now(),
  amount_usd numeric(14,4) not null check (amount_usd >= 0 and amount_usd <= 1000000),
  note text check (note is null or char_length(note) <= 200),
  added_by uuid references public.profiles(id) on delete set null
);
create index if not exists company_ai_payments_user on public.company_ai_payments (user_id);
alter table public.company_ai_payments enable row level security;
revoke all on public.company_ai_payments from anon, authenticated;

-- 3. Helpers (internal; only the functions below call them)
create or replace function public.company_ai_limits_for(p_user uuid)
returns table(window_tokens bigint, monthly_tokens bigint, custom boolean)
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
    return query select v_own.window_tokens, v_own.monthly_tokens, true;
    return;
  end if;
  select * into v from public.company_ai where id;
  return query select v.window_tokens, v.monthly_tokens, false;
end $$;

-- Tokens this person used in the last 8 hours, not counting pay-per-use ones
create or replace function public.company_ai_window_used(p_user uuid)
returns bigint
language sql
stable security definer
set search_path = ''
as $$
  select coalesce(sum(input_tokens + output_tokens), 0)::bigint
    from public.company_ai_log
   where user_id = p_user and not payg and at > now() - interval '8 hours';
$$;

-- Tokens this person used this month (UTC), not counting pay-per-use ones
create or replace function public.company_ai_month_used(p_user uuid)
returns bigint
language sql
stable security definer
set search_path = ''
as $$
  select coalesce(sum(tokens - payg_tokens), 0)::bigint
    from public.company_ai_usage
   where user_id = p_user and day >= date_trunc('month', now() at time zone 'utc')::date;
$$;

-- What this person owes for pay-per-use, in dollars, after the payments recorded
create or replace function public.company_ai_owed(p_user uuid)
returns numeric
language sql
stable security definer
set search_path = ''
as $$
  select greatest(0,
    coalesce((select sum(payg_amount_usd) from public.company_ai_usage where user_id = p_user), 0)
    - coalesce((select sum(amount_usd) from public.company_ai_payments where user_id = p_user), 0));
$$;

-- 4. For admins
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
    'backup_connected', v.backup_ciphertext is not null,
    'backup_hint', v.backup_hint,
    'added_by', (select email from public.profiles where id = v.added_by),
    'added_at', v.added_at,
    'enabled', coalesce(v.enabled, false),
    'window_tokens', v.window_tokens,
    'monthly_tokens', v.monthly_tokens,
    'payg_enabled', coalesce(v.payg_enabled, false),
    'payg_price_per_million', v.payg_price_per_million,
    'tokens_window', (select coalesce(sum(input_tokens + output_tokens), 0) from public.company_ai_log where not payg and at > now() - interval '8 hours'),
    'cost_window', (select coalesce(sum(cost_usd), 0) from public.company_ai_log where at > now() - interval '8 hours'),
    'cost_today', (select coalesce(sum(cost_usd), 0) from public.company_ai_usage where day = v_day),
    'cost_month', (select coalesce(sum(cost_usd), 0) from public.company_ai_usage where day >= v_month),
    'tokens_month', (select coalesce(sum(tokens - payg_tokens), 0) from public.company_ai_usage where day >= v_month),
    'payg_month', (select coalesce(sum(payg_amount_usd), 0) from public.company_ai_usage where day >= v_month),
    'owed_total', (select coalesce(sum(greatest(0, public.company_ai_owed(p.id))), 0) from public.profiles p
                    where exists (select 1 from public.company_ai_usage u where u.user_id = p.id and u.payg_amount_usd > 0)),
    'backup_requests_today', (select count(*) from public.company_ai_log where backup and at >= v_day::timestamp at time zone 'utc'),
    'builds_month', (select coalesce(sum(builds), 0) from public.company_ai_usage where day >= v_month),
    'people_month', (select count(distinct user_id) from public.company_ai_usage where day >= v_month and (tokens > 0 or builds > 0)),
    'deepseek_ciphertext', case when v_super then v.deepseek_ciphertext end,
    'backup_ciphertext', case when v_super then v.backup_ciphertext end
  );
end $$;

-- which: 'deepseek' (the main key, for both models) or 'backup' (the OpenRouter key)
create or replace function public.admin_set_company_ai_key(p_which text, p_ciphertext text, p_hint text)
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
  select * into v from public.company_ai where id;
  if p_which = 'deepseek' then
    update public.company_ai set deepseek_ciphertext = p_ciphertext, deepseek_hint = p_hint,
      added_by = auth.uid(), added_at = now(), updated_at = now() where id;
  else
    update public.company_ai set backup_ciphertext = p_ciphertext, backup_hint = p_hint,
      added_by = auth.uid(), added_at = now(), updated_at = now() where id;
  end if;
  perform public.write_audit('settings.company_ai_key', null, jsonb_build_object(
    'key', p_which, 'hint', p_hint,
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

-- On or off, and everyone's limits: a rolling 8-hour limit and a monthly one (null: no limit of that kind)
create or replace function public.admin_set_company_ai(p_enabled boolean, p_window_tokens bigint, p_monthly_tokens bigint)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.company_ai;
begin
  perform public.require_permission('settings.manage');
  if p_window_tokens is not null and p_window_tokens not between 1000 and 10000000000 then
    raise exception 'The 8-hour limit must be between 1,000 and 10,000,000,000 tokens, or empty for no limit.' using errcode = '22023';
  end if;
  if p_monthly_tokens is not null and p_monthly_tokens not between 1000 and 100000000000 then
    raise exception 'The monthly limit must be between 1,000 and 100,000,000,000 tokens, or empty for no limit.' using errcode = '22023';
  end if;
  select * into v from public.company_ai where id;
  if coalesce(p_enabled, false) and v.deepseek_ciphertext is null and v.backup_ciphertext is null then
    raise exception 'Save the main key or the backup key first.' using errcode = '22023';
  end if;
  update public.company_ai set enabled = coalesce(p_enabled, false), window_tokens = p_window_tokens,
    monthly_tokens = p_monthly_tokens, updated_at = now() where id;
  perform public.write_audit('settings.company_ai', null, jsonb_build_object(
    'enabled', coalesce(p_enabled, false), 'window_tokens', p_window_tokens, 'monthly_tokens', p_monthly_tokens,
    'was_enabled', v.enabled, 'was_window_tokens', v.window_tokens, 'was_monthly_tokens', v.monthly_tokens));
end $$;

-- Pay-per-use: on or off for everyone who is allowed it, and the price in dollars per million extra tokens
create or replace function public.admin_set_company_ai_payg(p_enabled boolean, p_price_per_million numeric)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.company_ai;
begin
  perform public.require_permission('settings.manage');
  if p_price_per_million is null or p_price_per_million < 0 or p_price_per_million > 1000 then
    raise exception 'The price must be between 0 and 1000 dollars per million tokens.' using errcode = '22023';
  end if;
  if coalesce(p_enabled, false) and p_price_per_million <= 0 then
    raise exception 'Set a price per million tokens before turning pay-per-use on.' using errcode = '22023';
  end if;
  select * into v from public.company_ai where id;
  update public.company_ai set payg_enabled = coalesce(p_enabled, false), payg_price_per_million = p_price_per_million,
    updated_at = now() where id;
  perform public.write_audit('settings.company_ai_payg', null, jsonb_build_object(
    'enabled', coalesce(p_enabled, false), 'price_per_million', p_price_per_million,
    'was_enabled', v.payg_enabled, 'was_price_per_million', v.payg_price_per_million));
end $$;

-- People who used company AI this month, have their own limits, are allowed pay-per-use or owe money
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
    select jsonb_agg(row_to_json(t) order by t.tokens_window desc, t.email)
    from (
      select p.id, p.email, p.full_name, p.role,
             coalesce((select sum(g.input_tokens + g.output_tokens) from public.company_ai_log g
                        where g.user_id = p.id and not g.payg and g.at > now() - interval '8 hours'), 0) as tokens_window,
             coalesce((select sum(u.tokens - u.payg_tokens) from public.company_ai_usage u where u.user_id = p.id and u.day >= v_month), 0) as tokens_month,
             coalesce((select sum(u.payg_tokens) from public.company_ai_usage u where u.user_id = p.id and u.day >= v_month), 0) as payg_tokens_month,
             coalesce((select sum(u.payg_amount_usd) from public.company_ai_usage u where u.user_id = p.id and u.day >= v_month), 0) as payg_month,
             public.company_ai_owed(p.id) as owed,
             coalesce((select sum(u.builds) from public.company_ai_usage u where u.user_id = p.id and u.day >= v_month), 0) as builds_month,
             (select max(u.last_used_at) from public.company_ai_usage u where u.user_id = p.id) as last_used_at,
             l.window_tokens, l.monthly_tokens, l.custom,
             exists (select 1 from public.company_ai_payg_people x where x.user_id = p.id) as payg_allowed
        from public.profiles p
        cross join lateral public.company_ai_limits_for(p.id) l
       where exists (select 1 from public.company_ai_limits c where c.user_id = p.id)
          or exists (select 1 from public.company_ai_payg_people x where x.user_id = p.id)
          or exists (select 1 from public.company_ai_usage u where u.user_id = p.id and u.day >= v_month and (u.tokens > 0 or u.builds > 0))
          or public.company_ai_owed(p.id) > 0
       limit 500
    ) t
  ), '[]'::jsonb);
end $$;

-- One person's own limits, found by their email. p_custom false: back to everyone's limits.
create or replace function public.admin_set_company_ai_person(p_email text, p_custom boolean, p_window_tokens bigint, p_monthly_tokens bigint)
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
    if p_window_tokens is not null and p_window_tokens not between 1000 and 10000000000 then
      raise exception 'The 8-hour limit must be between 1,000 and 10,000,000,000 tokens, or empty for no limit.' using errcode = '22023';
    end if;
    if p_monthly_tokens is not null and p_monthly_tokens not between 1000 and 100000000000 then
      raise exception 'The monthly limit must be between 1,000 and 100,000,000,000 tokens, or empty for no limit.' using errcode = '22023';
    end if;
    insert into public.company_ai_limits as l (user_id, window_tokens, monthly_tokens, set_by, set_at)
    values (v_user.id, p_window_tokens, p_monthly_tokens, auth.uid(), now())
    on conflict (user_id) do update
      set window_tokens = excluded.window_tokens, monthly_tokens = excluded.monthly_tokens, set_by = auth.uid(), set_at = now();
  end if;
  perform public.write_audit('user.company_ai_limit', v_user.id, jsonb_build_object(
    'custom', coalesce(p_custom, false), 'window_tokens', p_window_tokens, 'monthly_tokens', p_monthly_tokens));
  return jsonb_build_object('id', v_user.id, 'email', v_user.email);
end $$;

-- Allows or stops pay-per-use for one person
create or replace function public.admin_set_company_ai_person_payg(p_email text, p_allowed boolean)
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
  if coalesce(p_allowed, false) then
    insert into public.company_ai_payg_people (user_id, set_by, set_at) values (v_user.id, auth.uid(), now())
    on conflict (user_id) do nothing;
  else
    delete from public.company_ai_payg_people where user_id = v_user.id;
  end if;
  perform public.write_audit('user.company_ai_payg', v_user.id, jsonb_build_object('allowed', coalesce(p_allowed, false)));
  return jsonb_build_object('id', v_user.id, 'email', v_user.email, 'owed', public.company_ai_owed(v_user.id));
end $$;

-- An admin records money received from someone for their pay-per-use tokens (taken outside AI Studio)
create or replace function public.admin_record_company_ai_payment(p_email text, p_amount numeric, p_note text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user public.profiles;
begin
  perform public.require_permission('settings.manage');
  if p_amount is null or p_amount <= 0 or p_amount > 1000000 then
    raise exception 'The amount must be more than 0 dollars.' using errcode = '22023';
  end if;
  select * into v_user from public.profiles where lower(email) = lower(trim(coalesce(p_email, ''))) limit 1;
  if not found then
    raise exception 'Nobody with that email has an AI Studio account.' using errcode = '22023';
  end if;
  insert into public.company_ai_payments (user_id, amount_usd, note, added_by)
  values (v_user.id, round(p_amount, 4), nullif(trim(coalesce(p_note, '')), ''), auth.uid());
  perform public.write_audit('user.company_ai_payment', v_user.id, jsonb_build_object('amount_usd', round(p_amount, 4)));
  return jsonb_build_object('id', v_user.id, 'email', v_user.email, 'owed', public.company_ai_owed(v_user.id));
end $$;

-- One person's usage: each hour of the last 24 hours, each day of the last 31 days (UTC), and their payments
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
               'output_tokens', h.output_tokens, 'cost_usd', h.cost_usd, 'payg_usd', h.payg_usd, 'backup', h.backup) order by h.hour desc)
      from (
        select date_trunc('hour', at) as hour, count(*) as requests, sum(input_tokens) as input_tokens,
               sum(output_tokens) as output_tokens, sum(cost_usd) as cost_usd, sum(amount_usd) as payg_usd,
               count(*) filter (where backup) as backup
          from public.company_ai_log
         where user_id = p_user and at > now() - interval '24 hours'
         group by 1
      ) h
    ), '[]'::jsonb),
    'days', coalesce((
      select jsonb_agg(jsonb_build_object('day', u.day, 'builds', u.builds, 'tokens', u.tokens, 'payg_tokens', u.payg_tokens,
               'input_tokens', u.input_tokens, 'output_tokens', u.output_tokens, 'cost_usd', u.cost_usd, 'payg_usd', u.payg_amount_usd) order by u.day desc)
        from public.company_ai_usage u
       where u.user_id = p_user and u.day > v_day - 31
    ), '[]'::jsonb),
    'payments', coalesce((
      select jsonb_agg(jsonb_build_object('at', x.at, 'amount_usd', x.amount_usd, 'note', x.note) order by x.at desc)
        from (select * from public.company_ai_payments where user_id = p_user order by at desc limit 20) x
    ), '[]'::jsonb),
    'owed', public.company_ai_owed(p_user)
  );
end $$;

-- 5. For the signed-in person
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
begin
  if v_uid is null then return jsonb_build_object('available', false); end if;
  select * into v_profile from public.profiles where id = v_uid;
  select * into v from public.company_ai where id;
  select * into v_lim from public.company_ai_limits_for(v_uid);
  return jsonb_build_object(
    'available', coalesce(v.enabled, false) and (v.deepseek_ciphertext is not null or v.backup_ciphertext is not null)
                 and v_profile.status = 'approved' and not coalesce(v_profile.ai_paused, false),
    'window_tokens', v_lim.window_tokens,
    'monthly_tokens', v_lim.monthly_tokens,
    'used_window', public.company_ai_window_used(v_uid),
    'used_month', public.company_ai_month_used(v_uid),
    'payg_allowed', exists (select 1 from public.company_ai_payg_people x where x.user_id = v_uid) and coalesce(v.payg_enabled, false),
    'payg_price_per_million', v.payg_price_per_million,
    'owed', public.company_ai_owed(v_uid)
  );
end $$;

-- Used by the AI Studio server before each request with company AI. p_count: this request is a new build.
-- Refused once the 8-hour or the monthly tokens are used up, unless pay-per-use applies to this person.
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
  v_window bigint;
  v_month bigint;
  v_payg boolean := false;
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
  v_window := public.company_ai_window_used(v_uid);
  v_month := public.company_ai_month_used(v_uid);
  if (v_lim.window_tokens is not null and v_window >= v_lim.window_tokens)
     or (v_lim.monthly_tokens is not null and v_month >= v_lim.monthly_tokens) then
    if coalesce(v.payg_enabled, false) and v.payg_price_per_million > 0
       and exists (select 1 from public.company_ai_payg_people x where x.user_id = v_uid) then
      v_payg := true;
    elsif v_lim.window_tokens is not null and v_window >= v_lim.window_tokens then
      return jsonb_build_object('ok', false, 'reason', 'limit_reached', 'period', 'window', 'used', v_window, 'limit', v_lim.window_tokens);
    else
      return jsonb_build_object('ok', false, 'reason', 'limit_reached', 'period', 'month', 'used', v_month, 'limit', v_lim.monthly_tokens);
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
    'price_per_million', v.payg_price_per_million,
    'deepseek_ciphertext', v.deepseek_ciphertext,
    'backup_ciphertext', v.backup_ciphertext,
    'used_window', v_window, 'used_month', v_month,
    'window_tokens', v_lim.window_tokens, 'monthly_tokens', v_lim.monthly_tokens
  );
end $$;

-- Used by the AI Studio server after each AI request with company AI: the tokens it read and wrote, what it cost the
-- company (from the server's price table, dollars), and whether it was pay-per-use. Only ever adds, and only to the
-- signed-in person's own count.
create or replace function public.record_company_ai_tokens(p_input bigint, p_output bigint, p_backup boolean default false,
                                                           p_payg boolean default false, p_cost numeric default 0)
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
  v_amount numeric := 0;
begin
  if v_uid is null or v_in + v_out <= 0 then return; end if;
  select * into v from public.company_ai where id;
  if coalesce(p_payg, false) then
    v_amount := (v_in + v_out) * v.payg_price_per_million / 1000000.0;
  end if;
  insert into public.company_ai_log (user_id, input_tokens, output_tokens, backup, cost_usd, payg, amount_usd)
  values (v_uid, v_in, v_out, coalesce(p_backup, false), v_cost, coalesce(p_payg, false), v_amount);
  insert into public.company_ai_usage as u (user_id, day, tokens, input_tokens, output_tokens, cost_usd, payg_tokens, payg_amount_usd, last_used_at)
  values (v_uid, v_day, v_in + v_out, v_in, v_out, v_cost,
          case when coalesce(p_payg, false) then v_in + v_out else 0 end, v_amount, now())
  on conflict (user_id, day) do update set tokens = u.tokens + excluded.tokens, input_tokens = u.input_tokens + excluded.input_tokens,
    output_tokens = u.output_tokens + excluded.output_tokens, cost_usd = u.cost_usd + excluded.cost_usd,
    payg_tokens = u.payg_tokens + excluded.payg_tokens, payg_amount_usd = u.payg_amount_usd + excluded.payg_amount_usd,
    last_used_at = now();
  -- Now and then, forget requests older than 120 days (the daily totals stay)
  if random() < 0.01 then
    delete from public.company_ai_log where at < now() - interval '120 days';
  end if;
end $$;

-- 6. Permissions
revoke all on function public.company_ai_limits_for(uuid) from public, anon, authenticated;
revoke all on function public.company_ai_window_used(uuid) from public, anon, authenticated;
revoke all on function public.company_ai_month_used(uuid) from public, anon, authenticated;
revoke all on function public.company_ai_owed(uuid) from public, anon, authenticated;
revoke all on function public.admin_company_ai_status() from public, anon;
revoke all on function public.admin_set_company_ai_key(text, text, text) from public, anon;
revoke all on function public.admin_remove_company_ai_key(text) from public, anon;
revoke all on function public.admin_set_company_ai(boolean, bigint, bigint) from public, anon;
revoke all on function public.admin_set_company_ai_payg(boolean, numeric) from public, anon;
revoke all on function public.admin_company_ai_people() from public, anon;
revoke all on function public.admin_set_company_ai_person(text, boolean, bigint, bigint) from public, anon;
revoke all on function public.admin_set_company_ai_person_payg(text, boolean) from public, anon;
revoke all on function public.admin_record_company_ai_payment(text, numeric, text) from public, anon;
revoke all on function public.admin_company_ai_person_usage(uuid) from public, anon;
revoke all on function public.my_company_ai() from public, anon;
revoke all on function public.use_company_ai(boolean) from public, anon;
revoke all on function public.record_company_ai_tokens(bigint, bigint, boolean, boolean, numeric) from public, anon;

grant execute on function public.admin_company_ai_status() to authenticated;
grant execute on function public.admin_set_company_ai_key(text, text, text) to authenticated;
grant execute on function public.admin_remove_company_ai_key(text) to authenticated;
grant execute on function public.admin_set_company_ai(boolean, bigint, bigint) to authenticated;
grant execute on function public.admin_set_company_ai_payg(boolean, numeric) to authenticated;
grant execute on function public.admin_company_ai_people() to authenticated;
grant execute on function public.admin_set_company_ai_person(text, boolean, bigint, bigint) to authenticated;
grant execute on function public.admin_set_company_ai_person_payg(text, boolean) to authenticated;
grant execute on function public.admin_record_company_ai_payment(text, numeric, text) to authenticated;
grant execute on function public.admin_company_ai_person_usage(uuid) to authenticated;
grant execute on function public.my_company_ai() to authenticated;
grant execute on function public.use_company_ai(boolean) to authenticated;
grant execute on function public.record_company_ai_tokens(bigint, bigint, boolean, boolean, numeric) to authenticated;
