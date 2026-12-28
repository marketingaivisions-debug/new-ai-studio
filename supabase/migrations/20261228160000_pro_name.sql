-- Clients on the Pro plan can pick AI STUDIO PRO in the model menu: the same AI as AI STUDIO CORE, under their plan's name.
-- "pro" is told even while plans are switched off (plan_info says nothing then). It changes no limits and gives nothing else.

create or replace function public.on_pro(p_user uuid)
returns boolean
language sql
stable security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.plan_members m join public.profiles p on p.id = m.user_id
     where m.user_id = p_user and p.role = 'customer'
       and case when m.until is null or now() < m.until or (m.source = 'razorpay' and not m.cancel_at_end and now() < m.until + interval '3 days')
                then m.plan_id else m.fallback_plan end = 'pro');
$$;
revoke all on function public.on_pro(uuid) from public, anon, authenticated;
grant execute on function public.on_pro(uuid) to service_role;

-- As before, with "pro"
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
    'pro', public.on_pro(p.id),
    'off', public.account_off(p.id),
    'trial', (select public.trial_json(t) || jsonb_build_object('blocked', public.trial_blocks(p.id))
                from public.trials t where t.user_id = p.id order by t.created_at desc limit 1)
  )
  from public.profiles p
  left join public.app_settings s on s.id
  where p.id = auth.uid();
$$;
revoke all on function public.my_ai_access() from public, anon;
grant execute on function public.my_ai_access() to authenticated;
