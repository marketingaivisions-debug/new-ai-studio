-- Company AI v3 (on top of 20261221140000_company_ai_v2.sql, already live).
--
-- 1. Limits for the whole company, all people together: tokens in any 8 hours and tokens per month (the included
--    tokens, not pay-per-use ones), and a monthly spend stop in dollars (everything company AI cost this month,
--    pay-per-use included). When the spend stop is reached company AI stops for everyone until the 1st (UTC) or until
--    an admin raises it. When a shared token pool is used up, only people allowed pay-per-use can go on, and they pay.
--    Super Admins are never stopped by a limit, but what they use counts.
-- 2. Pay-per-use has a price for each model: AI STUDIO CORE and AI STUDIO PRO (empty PRO price: the CORE price).
-- 3. Each person allowed pay-per-use can have a credit limit: they stop when they owe that much, until an admin
--    records a payment.
-- 4. Each request records which model answered, so the admin can see what a million tokens really costs.
--
-- Signatures that change are dropped and created again with defaults, so a server still running the v2 code keeps
-- working until the new code is live.

-- 1. Tables
alter table public.company_ai
  add column if not exists team_window_tokens bigint
    check (team_window_tokens is null or team_window_tokens between 1000 and 1000000000000),
  add column if not exists team_monthly_tokens bigint
    check (team_monthly_tokens is null or team_monthly_tokens between 1000 and 10000000000000),
  add column if not exists monthly_budget_usd numeric(12,2)
    check (monthly_budget_usd is null or monthly_budget_usd between 1 and 10000000),
  add column if not exists payg_price_pro numeric(10,4)
    check (payg_price_pro is null or payg_price_pro between 0 and 1000);

alter table public.company_ai_log
  add column if not exists tier text check (tier is null or tier in ('core', 'pro'));

alter table public.company_ai_payg_people
  add column if not exists cap_usd numeric(12,2) check (cap_usd is null or cap_usd between 1 and 1000000);

drop function if exists public.admin_set_company_ai_payg(boolean, numeric);
drop function if exists public.admin_set_company_ai_person_payg(text, boolean);
drop function if exists public.record_company_ai_tokens(bigint, bigint, boolean, boolean, numeric);

-- 2. Helpers (internal)
-- Included tokens everyone used together in the last 8 hours, and this month (UTC)
create or replace function public.company_ai_team_window_used()
returns bigint
language sql
stable security definer
set search_path = ''
as $$
  select coalesce(sum(input_tokens + output_tokens), 0)::bigint
    from public.company_ai_log
   where not payg and at > now() - interval '8 hours';
$$;

create or replace function public.company_ai_team_month_used()
returns bigint
language sql
stable security definer
set search_path = ''
as $$
  select coalesce(sum(tokens - payg_tokens), 0)::bigint
    from public.company_ai_usage
   where day >= date_trunc('month', now() at time zone 'utc')::date;
$$;

-- What company AI cost the company this month (UTC), in dollars
create or replace function public.company_ai_month_cost()
returns numeric
language sql
stable security definer
set search_path = ''
as $$
  select coalesce(sum(cost_usd), 0)
    from public.company_ai_usage
   where day >= date_trunc('month', now() at time zone 'utc')::date;
$$;

-- Why company AI is stopped for everyone right now, or null: 'budget', 'team_window' or 'team_month'.
-- 'budget' stops everyone; the two token pools stop people who aren't allowed pay-per-use.
create or replace function public.company_ai_team_block()
returns text
language plpgsql
stable security definer
set search_path = ''
as $$
declare
  v public.company_ai;
begin
  select * into v from public.company_ai where id;
  if v.monthly_budget_usd is not null and public.company_ai_month_cost() >= v.monthly_budget_usd then
    return 'budget';
  end if;
  if v.team_window_tokens is not null and public.company_ai_team_window_used() >= v.team_window_tokens then
    return 'team_window';
  end if;
  if v.team_monthly_tokens is not null and public.company_ai_team_month_used() >= v.team_monthly_tokens then
    return 'team_month';
  end if;
  return null;
end $$;

-- 3. For admins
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
  v_month_start timestamptz := date_trunc('month', now() at time zone 'utc') at time zone 'utc';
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
    'team_window_tokens', v.team_window_tokens,
    'team_monthly_tokens', v.team_monthly_tokens,
    'monthly_budget_usd', v.monthly_budget_usd,
    'team_block', public.company_ai_team_block(),
    'payg_enabled', coalesce(v.payg_enabled, false),
    'payg_price_per_million', v.payg_price_per_million,
    'payg_price_pro', v.payg_price_pro,
    'tokens_window', public.company_ai_team_window_used(),
    'cost_window', (select coalesce(sum(cost_usd), 0) from public.company_ai_log where at > now() - interval '8 hours'),
    'cost_today', (select coalesce(sum(cost_usd), 0) from public.company_ai_usage where day = v_day),
    'cost_month', public.company_ai_month_cost(),
    'tokens_month', public.company_ai_team_month_used(),
    'tokens_month_all', (select coalesce(sum(tokens), 0) from public.company_ai_usage where day >= v_month),
    'input_month', (select coalesce(sum(input_tokens), 0) from public.company_ai_usage where day >= v_month),
    'output_month', (select coalesce(sum(output_tokens), 0) from public.company_ai_usage where day >= v_month),
    'payg_tokens_month', (select coalesce(sum(payg_tokens), 0) from public.company_ai_usage where day >= v_month),
    'payg_month', (select coalesce(sum(payg_amount_usd), 0) from public.company_ai_usage where day >= v_month),
    'cost_payg_month', (select coalesce(sum(cost_usd), 0) from public.company_ai_log where payg and at >= v_month_start),
    'paid_month', (select coalesce(sum(amount_usd), 0) from public.company_ai_payments where at >= v_month_start),
    'by_tier', coalesce((
      select jsonb_agg(jsonb_build_object('tier', t.tier, 'requests', t.requests, 'input', t.input, 'output', t.output, 'cost', t.cost))
        from (select coalesce(tier, 'unknown') as tier, count(*) as requests, sum(input_tokens) as input,
                     sum(output_tokens) as output, sum(cost_usd) as cost
                from public.company_ai_log where at >= v_month_start group by 1) t
    ), '[]'::jsonb),
    'owed_total', (select coalesce(sum(greatest(0, public.company_ai_owed(p.id))), 0) from public.profiles p
                    where exists (select 1 from public.company_ai_usage u where u.user_id = p.id and u.payg_amount_usd > 0)),
    'backup_requests_today', (select count(*) from public.company_ai_log where backup and at >= v_day::timestamp at time zone 'utc'),
    'builds_month', (select coalesce(sum(builds), 0) from public.company_ai_usage where day >= v_month),
    'people_month', (select count(distinct user_id) from public.company_ai_usage where day >= v_month and (tokens > 0 or builds > 0)),
    'deepseek_ciphertext', case when v_super then v.deepseek_ciphertext end,
    'backup_ciphertext', case when v_super then v.backup_ciphertext end
  );
end $$;

-- Limits for the whole company (null: none of that kind). p_budget_usd: the monthly spend stop, in dollars.
create or replace function public.admin_set_company_ai_team(p_window_tokens bigint, p_monthly_tokens bigint, p_budget_usd numeric)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.company_ai;
begin
  perform public.require_permission('settings.manage');
  if p_window_tokens is not null and p_window_tokens not between 1000 and 1000000000000 then
    raise exception 'The company 8-hour limit must be between 1,000 and 1,000,000,000,000 tokens, or empty for no limit.' using errcode = '22023';
  end if;
  if p_monthly_tokens is not null and p_monthly_tokens not between 1000 and 10000000000000 then
    raise exception 'The company monthly limit must be between 1,000 and 10,000,000,000,000 tokens, or empty for no limit.' using errcode = '22023';
  end if;
  if p_budget_usd is not null and p_budget_usd not between 1 and 10000000 then
    raise exception 'The monthly spend stop must be between 1 and 10,000,000 dollars, or empty for none.' using errcode = '22023';
  end if;
  select * into v from public.company_ai where id;
  update public.company_ai set team_window_tokens = p_window_tokens, team_monthly_tokens = p_monthly_tokens,
    monthly_budget_usd = round(p_budget_usd, 2), updated_at = now() where id;
  perform public.write_audit('settings.company_ai_team', null, jsonb_build_object(
    'window_tokens', p_window_tokens, 'monthly_tokens', p_monthly_tokens, 'budget_usd', p_budget_usd,
    'was_window_tokens', v.team_window_tokens, 'was_monthly_tokens', v.team_monthly_tokens, 'was_budget_usd', v.monthly_budget_usd));
end $$;

-- Pay-per-use on or off, and its prices per million extra tokens: CORE, and PRO (null: the CORE price)
create or replace function public.admin_set_company_ai_payg(p_enabled boolean, p_price_per_million numeric, p_price_pro numeric default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.company_ai;
begin
  perform public.require_permission('settings.manage');
  if p_price_per_million is null or p_price_per_million < 0 or p_price_per_million > 1000
     or (p_price_pro is not null and (p_price_pro < 0 or p_price_pro > 1000)) then
    raise exception 'Prices must be between 0 and 1000 dollars per million tokens.' using errcode = '22023';
  end if;
  if coalesce(p_enabled, false) and (p_price_per_million <= 0 or (p_price_pro is not null and p_price_pro <= 0)) then
    raise exception 'Set a price above $0 per million tokens before turning pay-per-use on.' using errcode = '22023';
  end if;
  select * into v from public.company_ai where id;
  update public.company_ai set payg_enabled = coalesce(p_enabled, false), payg_price_per_million = p_price_per_million,
    payg_price_pro = p_price_pro, updated_at = now() where id;
  perform public.write_audit('settings.company_ai_payg', null, jsonb_build_object(
    'enabled', coalesce(p_enabled, false), 'price_per_million', p_price_per_million, 'price_pro', p_price_pro,
    'was_enabled', v.payg_enabled, 'was_price_per_million', v.payg_price_per_million, 'was_price_pro', v.payg_price_pro));
end $$;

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
             coalesce((select sum(g.input_tokens + g.output_tokens) from public.company_ai_log g
                        where g.user_id = p.id and not g.payg and g.at > now() - interval '8 hours'), 0) as tokens_window,
             coalesce((select sum(u.tokens - u.payg_tokens) from public.company_ai_usage u where u.user_id = p.id and u.day >= v_month), 0) as tokens_month,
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

-- Allows or stops pay-per-use for one person; p_cap_usd: their credit limit in dollars (null: none)
create or replace function public.admin_set_company_ai_person_payg(p_email text, p_allowed boolean, p_cap_usd numeric default null)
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
  if p_cap_usd is not null and p_cap_usd not between 1 and 1000000 then
    raise exception 'The credit limit must be between 1 and 1,000,000 dollars, or empty for none.' using errcode = '22023';
  end if;
  if coalesce(p_allowed, false) then
    insert into public.company_ai_payg_people as x (user_id, set_by, set_at, cap_usd)
    values (v_user.id, auth.uid(), now(), round(p_cap_usd, 2))
    on conflict (user_id) do update set cap_usd = excluded.cap_usd, set_by = auth.uid(), set_at = now();
  else
    delete from public.company_ai_payg_people where user_id = v_user.id;
  end if;
  perform public.write_audit('user.company_ai_payg', v_user.id, jsonb_build_object(
    'allowed', coalesce(p_allowed, false), 'cap_usd', p_cap_usd));
  return jsonb_build_object('id', v_user.id, 'email', v_user.email, 'owed', public.company_ai_owed(v_user.id));
end $$;

-- 4. For the signed-in person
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
    'monthly_tokens', v_lim.monthly_tokens,
    'used_window', public.company_ai_window_used(v_uid),
    'used_month', public.company_ai_month_used(v_uid),
    'payg_allowed', v_payg,
    'payg_price_per_million', v.payg_price_per_million,
    'payg_price_pro', coalesce(v.payg_price_pro, v.payg_price_per_million),
    'payg_cap_usd', (select cap_usd from public.company_ai_payg_people where user_id = v_uid),
    'owed', public.company_ai_owed(v_uid),
    'blocked', case when v_profile.role = 'super_admin' then null else public.company_ai_team_block() end
  );
end $$;

-- Before each request. Refused when the spend stop is reached; when the person's own limit or a shared token pool is
-- used up, unless pay-per-use applies to them and they are under their credit limit.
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
  v_block text;
  v_own_over boolean;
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
      if coalesce(v.payg_enabled, false) and v.payg_price_per_million > 0
         and exists (select 1 from public.company_ai_payg_people x where x.user_id = v_uid) then
        select cap_usd into v_cap from public.company_ai_payg_people where user_id = v_uid;
        v_owed := public.company_ai_owed(v_uid);
        if v_cap is not null and v_owed >= v_cap then
          return jsonb_build_object('ok', false, 'reason', 'payg_cap', 'cap', v_cap, 'owed', v_owed);
        end if;
        v_payg := true;
      elsif v_lim.window_tokens is not null and v_window >= v_lim.window_tokens then
        return jsonb_build_object('ok', false, 'reason', 'limit_reached', 'period', 'window', 'used', v_window, 'limit', v_lim.window_tokens);
      elsif v_lim.monthly_tokens is not null and v_month >= v_lim.monthly_tokens then
        return jsonb_build_object('ok', false, 'reason', 'limit_reached', 'period', 'month', 'used', v_month, 'limit', v_lim.monthly_tokens);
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
    'price_per_million', v.payg_price_per_million,
    'price_pro', coalesce(v.payg_price_pro, v.payg_price_per_million),
    'deepseek_ciphertext', v.deepseek_ciphertext,
    'backup_ciphertext', v.backup_ciphertext,
    'used_window', v_window, 'used_month', v_month,
    'window_tokens', v_lim.window_tokens, 'monthly_tokens', v_lim.monthly_tokens
  );
end $$;

-- After each request: tokens read and written, what it cost the company (dollars), whether it was pay-per-use, and
-- which model answered (core or pro), which also sets the pay-per-use price. Only adds, to the signed-in person.
create or replace function public.record_company_ai_tokens(p_input bigint, p_output bigint, p_backup boolean default false,
                                                           p_payg boolean default false, p_cost numeric default 0,
                                                           p_tier text default null)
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
  v_amount numeric := 0;
begin
  if v_uid is null or v_in + v_out <= 0 then return; end if;
  select * into v from public.company_ai where id;
  if coalesce(p_payg, false) then
    v_amount := (v_in + v_out)
      * (case when v_tier = 'pro' then coalesce(v.payg_price_pro, v.payg_price_per_million) else v.payg_price_per_million end)
      / 1000000.0;
  end if;
  insert into public.company_ai_log (user_id, input_tokens, output_tokens, backup, cost_usd, payg, amount_usd, tier)
  values (v_uid, v_in, v_out, coalesce(p_backup, false), v_cost, coalesce(p_payg, false), v_amount, v_tier);
  insert into public.company_ai_usage as u (user_id, day, tokens, input_tokens, output_tokens, cost_usd, payg_tokens, payg_amount_usd, last_used_at)
  values (v_uid, v_day, v_in + v_out, v_in, v_out, v_cost,
          case when coalesce(p_payg, false) then v_in + v_out else 0 end, v_amount, now())
  on conflict (user_id, day) do update set tokens = u.tokens + excluded.tokens, input_tokens = u.input_tokens + excluded.input_tokens,
    output_tokens = u.output_tokens + excluded.output_tokens, cost_usd = u.cost_usd + excluded.cost_usd,
    payg_tokens = u.payg_tokens + excluded.payg_tokens, payg_amount_usd = u.payg_amount_usd + excluded.payg_amount_usd,
    last_used_at = now();
  if random() < 0.01 then
    delete from public.company_ai_log where at < now() - interval '120 days';
  end if;
end $$;

-- 5. Permissions
revoke all on function public.company_ai_team_window_used() from public, anon, authenticated;
revoke all on function public.company_ai_team_month_used() from public, anon, authenticated;
revoke all on function public.company_ai_month_cost() from public, anon, authenticated;
revoke all on function public.company_ai_team_block() from public, anon, authenticated;
revoke all on function public.admin_set_company_ai_team(bigint, bigint, numeric) from public, anon;
revoke all on function public.admin_set_company_ai_payg(boolean, numeric, numeric) from public, anon;
revoke all on function public.admin_set_company_ai_person_payg(text, boolean, numeric) from public, anon;
revoke all on function public.record_company_ai_tokens(bigint, bigint, boolean, boolean, numeric, text) from public, anon;

grant execute on function public.admin_set_company_ai_team(bigint, bigint, numeric) to authenticated;
grant execute on function public.admin_set_company_ai_payg(boolean, numeric, numeric) to authenticated;
grant execute on function public.admin_set_company_ai_person_payg(text, boolean, numeric) to authenticated;
grant execute on function public.record_company_ai_tokens(bigint, bigint, boolean, boolean, numeric, text) to authenticated;
