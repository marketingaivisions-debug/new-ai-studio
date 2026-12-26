-- AI STUDIO CORE is for every approved account; nobody has to be added by email. The admin's list of people now shows
-- all of them, not only those who used it, with whether each one can use it now and what stops them when they can't:
--   ok, not_approved, ai_paused, plan_needed (plans are on and they have none), trial_ended.
-- The same rules, in the same order, as checkAiAccess (lib/auth/server.ts) and use_company_ai.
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
             case when p.status <> 'approved' then 'not_approved'
                  when i.plan is null and public.trial_blocks(p.id) then 'trial_ended'
                  when p.ai_paused then 'ai_paused'
                  when i.plan ->> 'state' in ('none', 'ended') then 'plan_needed'
                  else 'ok' end as access,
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
        cross join lateral (select public.plan_info(p.id) as plan) i
        left join public.company_ai_payg_people x on x.user_id = p.id
       where p.status = 'approved'
          or exists (select 1 from public.company_ai_usage u where u.user_id = p.id and u.day >= v_month and (u.tokens > 0 or u.builds > 0))
          or public.company_ai_owed(p.id) > 0
       order by (p.status = 'approved') desc, p.created_at desc
       limit 2000
    ) t
  ), '[]'::jsonb);
end $$;
revoke all on function public.admin_company_ai_people() from public, anon;
grant execute on function public.admin_company_ai_people() to authenticated;
