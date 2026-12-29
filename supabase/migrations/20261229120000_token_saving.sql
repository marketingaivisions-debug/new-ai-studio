-- Token saving:
-- 1. Tokens the AI provider already had cached count for a tenth (they cost the company about 2%). What was really read
--    and written is still kept for each request, next to the weighted number that is taken from the person's limits.
-- 2. The 5-hour usage window is gone. In its place: a daily limit, from midnight to midnight in India, and the monthly
--    limit as before. Core and Existing get 1,500,000 a day and 5,000,000 a month. Pro keeps its 8,000,000 a month
--    with no daily limit, as sold.
-- "window" in names now means the day. Safe to run while the earlier version of the site is still running.

alter table public.company_ai_log add column if not exists cached_tokens integer not null default 0;
-- Null for requests from before this change: those count in full
alter table public.company_ai_log add column if not exists weighted_tokens integer;
alter table public.company_ai_usage add column if not exists cached_tokens bigint not null default 0;
comment on column public.company_ai_usage.tokens is 'Weighted tokens (cached input counts for a tenth); input_tokens, cached_tokens and output_tokens are the real numbers';

-- ---------------------------------------------------------------- the day

create or replace function public.company_ai_day_start()
returns timestamptz language sql stable set search_path to '' as $$
  select date_trunc('day', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata';
$$;
revoke all on function public.company_ai_day_start() from public, anon, authenticated;
grant execute on function public.company_ai_day_start() to service_role;

create or replace function public.company_ai_window_hours(p_user uuid)
returns integer language sql stable security definer set search_path to '' as $$
  select 24;
$$;

create or replace function public.company_ai_window_used(p_user uuid)
returns bigint language sql stable security definer set search_path to '' as $$
  select coalesce(sum(coalesce(weighted_tokens, input_tokens + output_tokens)), 0)::bigint
    from public.company_ai_log
   where user_id = p_user and not payg and at >= public.company_ai_day_start();
$$;

create or replace function public.company_ai_month_used(p_user uuid)
returns bigint language sql stable security definer set search_path to '' as $$
  select coalesce(sum(coalesce(weighted_tokens, input_tokens + output_tokens)), 0)::bigint
    from public.company_ai_log
   where user_id = p_user and not payg and at >= (select public.plan_month_start(p_user));
$$;

create or replace function public.company_ai_team_window_used()
returns bigint language sql stable security definer set search_path to '' as $$
  select coalesce(sum(coalesce(weighted_tokens, input_tokens + output_tokens)), 0)::bigint
    from public.company_ai_log
   where not payg and at >= public.company_ai_day_start();
$$;

-- ---------------------------------------------------------------- counting one request

-- It now returns something, so the old one has to go first. p_cached is part of p_input.
drop function if exists public.record_company_ai_tokens(bigint, bigint, boolean, boolean, numeric, text, boolean);
create function public.record_company_ai_tokens(
  p_input bigint, p_output bigint, p_backup boolean default false, p_payg boolean default false,
  p_cost numeric default 0, p_tier text default null, p_credit boolean default false, p_cached bigint default 0)
returns jsonb language plpgsql security definer set search_path to '' as $$
declare
  v_uid uuid := auth.uid();
  v_day date := (now() at time zone 'utc')::date;
  v public.company_ai;
  v_in bigint := least(greatest(coalesce(p_input, 0), 0), 5000000);
  v_out bigint := least(greatest(coalesce(p_output, 0), 0), 5000000);
  v_cached bigint := least(greatest(coalesce(p_cached, 0), 0), v_in);
  -- The same as meterTokens in lib/ai/token-meter.ts
  v_weighted bigint := ceil(v_cached * 0.1 + (v_in - v_cached) + v_out);
  v_cost numeric := least(greatest(coalesce(p_cost, 0), 0), 1000);
  v_tier text := case when p_tier in ('core', 'pro') then p_tier end;
  v_extra boolean := coalesce(p_payg, false) or coalesce(p_credit, false);
  v_amount numeric := 0;
  v_lim record;
begin
  if v_uid is null or v_in + v_out <= 0 then return null; end if;
  select * into v from public.company_ai where id;
  if coalesce(p_credit, false) then
    update public.token_balances set tokens = greatest(0, tokens - v_weighted), updated_at = now() where user_id = v_uid;
  elsif coalesce(p_payg, false) then
    v_amount := v_weighted
      * (case when v_tier = 'pro' then coalesce(v.payg_price_pro, v.payg_price_per_million) else v.payg_price_per_million end)
      / 1000000.0;
  end if;
  insert into public.company_ai_log (user_id, input_tokens, cached_tokens, output_tokens, weighted_tokens, backup, cost_usd, payg, amount_usd, tier)
  values (v_uid, v_in, v_cached, v_out, v_weighted, coalesce(p_backup, false), v_cost, v_extra, v_amount, v_tier);
  insert into public.company_ai_usage as u (user_id, day, tokens, input_tokens, cached_tokens, output_tokens, cost_usd, payg_tokens, payg_amount_usd, last_used_at)
  values (v_uid, v_day, v_weighted, v_in, v_cached, v_out, v_cost, case when v_extra then v_weighted else 0 end, v_amount, now())
  on conflict (user_id, day) do update set tokens = u.tokens + excluded.tokens, input_tokens = u.input_tokens + excluded.input_tokens,
    cached_tokens = u.cached_tokens + excluded.cached_tokens, output_tokens = u.output_tokens + excluded.output_tokens,
    cost_usd = u.cost_usd + excluded.cost_usd, payg_tokens = u.payg_tokens + excluded.payg_tokens,
    payg_amount_usd = u.payg_amount_usd + excluded.payg_amount_usd, last_used_at = now();
  if random() < 0.01 then
    delete from public.company_ai_log where at < now() - interval '120 days';
  end if;
  select * into v_lim from public.company_ai_limits_for(v_uid);
  return jsonb_build_object('weighted', v_weighted,
    -- Null is no limit (greatest would turn it into 0)
    'left_today', case when v_lim.window_tokens is not null then greatest(0, v_lim.window_tokens - public.company_ai_window_used(v_uid)) end,
    'left_month', case when v_lim.monthly_tokens is not null then greatest(0, v_lim.monthly_tokens - public.company_ai_month_used(v_uid)) end);
end $$;
revoke all on function public.record_company_ai_tokens(bigint, bigint, boolean, boolean, numeric, text, boolean, bigint) from public, anon;
grant execute on function public.record_company_ai_tokens(bigint, bigint, boolean, boolean, numeric, text, boolean, bigint) to authenticated, service_role;

-- ---------------------------------------------------------------- the limits

update public.plans set window_tokens = 1500000, monthly_tokens = 5000000, window_hours = 24, window_hours_year = 24,
       -- The shorter window was an extra of yearly Core; there is no window any more
       year_perks = array(select x from unnest(year_perks) with ordinality t(x, n) where x !~* 'usage window' order by n), updated_at = now()
 where id in ('core', 'existing') and window_tokens = 500000;
update public.plans set window_hours = 24, window_hours_year = 24, tagline = replace(tagline, 'No hourly limits', 'No daily limit'), updated_at = now() where id = 'pro';
update public.company_ai set window_tokens = 1500000, updated_at = now() where id and window_tokens = 500000;
-- People with limits of their own had them for 5 hours: they keep the same advantage over the standard limit (3 times as much for a day)
update public.company_ai_limits set window_tokens = window_tokens * 3, window_hours = null where window_tokens is not null;
update public.company_ai_limits set window_hours = null where window_hours is not null;

-- ---------------------------------------------------------------- wording and numbers in the other functions

do $do$
declare
  r record;
  v_old text;
  v_new text;
begin
  for r in select * from (values
    ('admin_set_company_ai', 'The 8-hour limit', 'The daily limit'),
    ('admin_set_company_ai_person', 'The 8-hour limit', 'The daily limit'),
    ('admin_set_company_ai_team', 'The company 8-hour limit', 'The company daily limit'),
    ('admin_set_people_limits', 'The tokens for one usage window', 'The tokens for a day'),
    ('admin_save_plan', 'The tokens for one usage window', 'The tokens for a day'),
    ('admin_save_plan', 'Tokens start at 1,000 and a window is 1 to 168 hours.', 'Tokens start at 1,000.'),
    ('admin_company_ai_status', $q$at > now() - interval '8 hours'$q$, 'at >= public.company_ai_day_start()'),
    ('admin_company_ai_status', $q$    'output_month',$q$,
      $q$    'cached_month', (select coalesce(sum(cached_tokens), 0) from public.company_ai_usage where day >= v_month),
    'output_month',$q$),
    ('admin_company_ai_person_usage', $q$'input_tokens', h.input_tokens,$q$, $q$'tokens', h.tokens, 'input_tokens', h.input_tokens, 'cached_tokens', h.cached_tokens,$q$),
    ('admin_company_ai_person_usage', $q$sum(input_tokens) as input_tokens,$q$,
      $q$sum(input_tokens) as input_tokens, sum(cached_tokens) as cached_tokens, sum(coalesce(weighted_tokens, input_tokens + output_tokens)) as tokens,$q$),
    ('admin_company_ai_person_usage', $q$'input_tokens', u.input_tokens,$q$, $q$'input_tokens', u.input_tokens, 'cached_tokens', u.cached_tokens,$q$)
  ) t(name, old, new) loop
    select pg_get_functiondef(p.oid) into strict v_old from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname = r.name;
    v_new := replace(v_old, r.old, r.new);
    if v_new = v_old then raise exception 'Nothing to change in % for: %', r.name, r.old; end if;
    execute v_new;
  end loop;
end $do$;
