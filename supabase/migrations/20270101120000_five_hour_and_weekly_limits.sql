-- A short usage window (5 hours) and a week, in place of the daily limit:
-- 1. The window starts with the first request and ends 5 hours later; the next request after that starts a new one.
-- 2. The week works the same way, for 7 days.
-- 3. The monthly limit stays. Core and Existing get 1,000,000 in 5 hours, 2,500,000 a week and 5,000,000 a month.
--    Pro keeps its 8,000,000 a month with no shorter limit, as sold.
-- The limits for the whole company together stay daily and monthly. Safe to run while the earlier version of the site
-- is still running.

alter table public.plans add column if not exists weekly_tokens bigint check (weekly_tokens is null or weekly_tokens between 1000 and 100000000000);
alter table public.company_ai_limits add column if not exists weekly_tokens bigint check (weekly_tokens is null or weekly_tokens between 1000 and 100000000000);

-- When each person's running window and week began
create table if not exists public.company_ai_windows (
  user_id uuid primary key references auth.users (id) on delete cascade,
  window_start timestamptz not null default now(),
  week_start timestamptz not null default now()
);
alter table public.company_ai_windows enable row level security;
revoke all on public.company_ai_windows from public, anon, authenticated;
grant all on public.company_ai_windows to service_role;

-- ---------------------------------------------------------------- the window and the week

-- Their own number of hours, or their plan's, or 5
create or replace function public.company_ai_window_hours(p_user uuid)
returns integer language sql stable security definer set search_path to '' as $$
  select coalesce(
    (select l.window_hours from public.company_ai_limits l where l.user_id = p_user),
    (select case when n.period = 'year' then p.window_hours_year else p.window_hours end
       from public.plan_now(p_user) n join public.plans p on p.id = n.plan_id),
    5);
$$;

-- When the running window and week began; null when none is running
create or replace function public.company_ai_window_start(p_user uuid)
returns timestamptz language sql stable security definer set search_path to '' as $$
  select w.window_start from public.company_ai_windows w
   where w.user_id = p_user and w.window_start + make_interval(hours => public.company_ai_window_hours(p_user)) > now();
$$;
create or replace function public.company_ai_week_start(p_user uuid)
returns timestamptz language sql stable security definer set search_path to '' as $$
  select w.week_start from public.company_ai_windows w where w.user_id = p_user and w.week_start + interval '7 days' > now();
$$;

create or replace function public.company_ai_window_used(p_user uuid)
returns bigint language sql stable security definer set search_path to '' as $$
  select coalesce(sum(coalesce(weighted_tokens, input_tokens + output_tokens)), 0)::bigint
    from public.company_ai_log
   where user_id = p_user and not payg and at >= (select public.company_ai_window_start(p_user));
$$;
create or replace function public.company_ai_week_used(p_user uuid)
returns bigint language sql stable security definer set search_path to '' as $$
  select coalesce(sum(coalesce(weighted_tokens, input_tokens + output_tokens)), 0)::bigint
    from public.company_ai_log
   where user_id = p_user and not payg and at >= (select public.company_ai_week_start(p_user));
$$;

-- The same order as company_ai_limits_for: Super Admins have none, then their own, then their plan's
create or replace function public.company_ai_week_limit(p_user uuid)
returns bigint language plpgsql stable security definer set search_path to '' as $$
declare
  v bigint;
begin
  if (select role from public.profiles where id = p_user) = 'super_admin' then return null; end if;
  select l.weekly_tokens into v from public.company_ai_limits l where l.user_id = p_user;
  if found then return v; end if;
  select p.weekly_tokens into v from public.plan_now(p_user) n join public.plans p on p.id = n.plan_id;
  return v;
end $$;

-- A request that counts toward the limits starts a window and a week when none is running
create or replace function public.company_ai_touch_windows(p_user uuid)
returns void language sql security definer set search_path to '' as $$
  insert into public.company_ai_windows as w (user_id, window_start, week_start) values (p_user, now(), now())
  on conflict (user_id) do update set
    window_start = case when w.window_start + make_interval(hours => public.company_ai_window_hours(p_user)) > now() then w.window_start else now() end,
    week_start = case when w.week_start + interval '7 days' > now() then w.week_start else now() end;
$$;

do $$
declare
  f text;
begin
  foreach f in array array['company_ai_window_hours', 'company_ai_window_start', 'company_ai_week_start', 'company_ai_window_used', 'company_ai_week_used', 'company_ai_week_limit', 'company_ai_touch_windows'] loop
    execute format('revoke all on function public.%I(uuid) from public, anon, authenticated', f);
    execute format('grant execute on function public.%I(uuid) to service_role', f);
  end loop;
end $$;

-- ---------------------------------------------------------------- the limits

update public.plans set window_tokens = 1000000, weekly_tokens = 2500000, updated_at = now() where id in ('core', 'existing') and window_tokens = 1500000;
update public.plans set window_hours = 5, window_hours_year = 5, updated_at = now();
update public.plans set tagline = replace(tagline, 'No daily limit.', 'No hourly or weekly limit.') where tagline like '%No daily limit.%';
update public.company_ai set window_tokens = 1000000, updated_at = now() where id and window_tokens = 1500000;

-- ---------------------------------------------------------------- limits for chosen people: with a week

drop function if exists public.admin_set_people_limits(uuid[], boolean, bigint, bigint, integer);
create function public.admin_set_people_limits(
  p_users uuid[], p_custom boolean, p_window_tokens bigint default null, p_monthly_tokens bigint default null, p_window_hours integer default null, p_weekly_tokens bigint default null)
returns integer language plpgsql security definer set search_path to '' as $$
declare
  v_user uuid;
  n integer := 0;
begin
  perform public.require_permission('settings.manage');
  if coalesce(cardinality(p_users), 0) not between 1 and 500 then raise exception 'Choose between 1 and 500 people.' using errcode = '22023'; end if;
  if coalesce(p_custom, false) then
    if p_window_tokens is not null and p_window_tokens not between 1000 and 10000000000
       or p_weekly_tokens is not null and p_weekly_tokens not between 1000 and 100000000000
       or p_monthly_tokens is not null and p_monthly_tokens not between 1000 and 100000000000 then
      raise exception 'Limits start at 1,000 tokens. Leave a box empty for no limit.' using errcode = '22023';
    end if;
    if p_window_hours is not null and p_window_hours not between 1 and 168 then raise exception 'A usage window is 1 to 168 hours.' using errcode = '22023'; end if;
    if p_window_tokens > p_weekly_tokens or p_window_tokens > p_monthly_tokens or p_weekly_tokens > p_monthly_tokens then
      raise exception 'A shorter limit can''t be more than a longer one.' using errcode = '22023';
    end if;
  end if;
  for v_user in select p.id from public.profiles p where p.id = any (p_users) and p.role = 'customer' loop
    if coalesce(p_custom, false) then
      insert into public.company_ai_limits (user_id, window_tokens, weekly_tokens, monthly_tokens, window_hours, set_by, set_at)
      values (v_user, p_window_tokens, p_weekly_tokens, p_monthly_tokens, p_window_hours, auth.uid(), now())
      on conflict (user_id) do update set window_tokens = excluded.window_tokens, weekly_tokens = excluded.weekly_tokens, monthly_tokens = excluded.monthly_tokens,
        window_hours = excluded.window_hours, set_by = auth.uid(), set_at = now();
    else
      delete from public.company_ai_limits where user_id = v_user;
    end if;
    perform public.write_audit('user.company_ai_limit', v_user, jsonb_build_object('custom', coalesce(p_custom, false),
      'window_tokens', p_window_tokens, 'weekly_tokens', p_weekly_tokens, 'monthly_tokens', p_monthly_tokens, 'window_hours', p_window_hours));
    n := n + 1;
  end loop;
  return n;
end $$;
revoke all on function public.admin_set_people_limits(uuid[], boolean, bigint, bigint, integer, bigint) from public, anon;
grant execute on function public.admin_set_people_limits(uuid[], boolean, bigint, bigint, integer, bigint) to authenticated, service_role;

-- ---------------------------------------------------------------- the same in the other functions

do $do$
declare
  r record;
  v_old text;
  v_new text;
begin
  for r in select * from (values
    -- Counting a request
    ('record_company_ai_tokens', $q$  insert into public.company_ai_log (user_id,$q$, $q$  if not v_extra then perform public.company_ai_touch_windows(v_uid); end if;
  insert into public.company_ai_log (user_id,$q$),
    ('record_company_ai_tokens', $q$    'left_month',$q$, $q$    'left_week', case when public.company_ai_week_limit(v_uid) is not null then greatest(0, public.company_ai_week_limit(v_uid) - public.company_ai_week_used(v_uid)) end,
    'left_month',$q$),
    -- May they build
    ('use_company_ai', $q$  v_month bigint;$q$, $q$  v_month bigint;
  v_week bigint;
  v_week_limit bigint;$q$),
    ('use_company_ai', $q$  v_month := public.company_ai_month_used(v_uid);$q$, $q$  v_month := public.company_ai_month_used(v_uid);
  v_week := public.company_ai_week_used(v_uid);
  v_week_limit := public.company_ai_week_limit(v_uid);$q$),
    ('use_company_ai', $q$    v_own_over := ($q$, $q$    v_own_over := (v_week_limit is not null and v_week >= v_week_limit)
               or ($q$),
    ('use_company_ai', $q$      elsif v_lim.window_tokens is not null and v_window >= v_lim.window_tokens then$q$, $q$      elsif v_week_limit is not null and v_week >= v_week_limit then
        return jsonb_build_object('ok', false, 'reason', 'limit_reached', 'period', 'week', 'used', v_week, 'limit', v_week_limit,
                                  'plan', v_plan ->> 'name', 'resets_at', public.company_ai_week_start(v_uid) + interval '7 days');
      elsif v_lim.window_tokens is not null and v_window >= v_lim.window_tokens then$q$),
    ('use_company_ai', $q$'hours', public.company_ai_window_hours(v_uid));$q$, $q$'hours', public.company_ai_window_hours(v_uid),
                                  'resets_at', public.company_ai_window_start(v_uid) + make_interval(hours => public.company_ai_window_hours(v_uid)));$q$),
    -- What people and admins see
    ('my_company_ai', $q$    'month_ends',$q$, $q$    'weekly_tokens', public.company_ai_week_limit(v_uid),
    'used_week', public.company_ai_week_used(v_uid),
    'window_ends', public.company_ai_window_start(v_uid) + make_interval(hours => public.company_ai_window_hours(v_uid)),
    'week_ends', public.company_ai_week_start(v_uid) + interval '7 days',
    -- For Super Admins, who have no limit: what each plan has
    'plan_limits', case when v_profile.role = 'super_admin' then (select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name,
      'window_tokens', p.window_tokens, 'window_hours', p.window_hours, 'weekly_tokens', p.weekly_tokens, 'monthly_tokens', p.monthly_tokens) order by p.sort) from public.plans p) end,
    'month_ends',$q$),
    ('admin_account', $q$      'month_ends',$q$, $q$      'weekly_tokens', public.company_ai_week_limit(p_user), 'used_week', public.company_ai_week_used(p_user),
      'window_ends', public.company_ai_window_start(p_user) + make_interval(hours => public.company_ai_window_hours(p_user)),
      'week_ends', public.company_ai_week_start(p_user) + interval '7 days',
      'month_ends',$q$),
    ('admin_plan_people', $q$as used_window,$q$, $q$as used_window,
             public.company_ai_week_limit(p.id) as weekly_tokens, public.company_ai_week_used(p.id) as used_week,$q$),
    -- Saving a plan
    ('admin_save_plan', $q$window_tokens = n.window_tokens,$q$, $q$window_tokens = n.window_tokens, weekly_tokens = n.weekly_tokens,$q$),
    ('admin_save_plan', $q$if n.window_tokens > n.monthly_tokens then$q$, $q$if n.window_tokens > n.weekly_tokens or n.window_tokens > n.monthly_tokens or n.weekly_tokens > n.monthly_tokens then$q$),
    ('admin_save_plan', $q$The tokens for a day can''t be more than the tokens for a month.$q$, $q$A shorter limit can''t be more than a longer one.$q$),
    ('admin_save_plan', 'Tokens start at 1,000.', 'Tokens start at 1,000 and a window is 1 to 168 hours.'),
    ('admin_set_company_ai', 'The daily limit', 'The 5-hour limit'),
    ('admin_set_company_ai_person', 'The daily limit', 'The 5-hour limit')
  ) t(name, old, new) loop
    select pg_get_functiondef(p.oid) into strict v_old from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname = r.name;
    v_new := replace(v_old, r.old, r.new);
    if v_new = v_old then raise exception 'Nothing to change in % for: %', r.name, r.old; end if;
    execute v_new;
  end loop;
end $do$;
