-- Account management: what each customer's account may do, on top of their plan (Admin -> User management -> an account).
--
-- * account_rules.features holds only what an admin changed for this account: true or false. Anything else follows the
--   plan, or is on when plans are off.
-- * account_rules.caps holds the most projects, published websites, own domains and cloud backends. Empty: no limit.
-- * Customers only. Admin roles have no account rules.
-- * account_refusal() is the one place that decides; AI Studio's server functions ask it before they act, so hiding a
--   button is never the only thing that stops someone. Turning something off never deletes anything.

create table if not exists public.account_rules (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  features jsonb not null default '{}' check (jsonb_typeof(features) = 'object'),
  caps jsonb not null default '{}' check (jsonb_typeof(caps) = 'object'),
  set_by uuid references public.profiles(id) on delete set null,
  updated_at timestamptz not null default now()
);
alter table public.account_rules enable row level security;
revoke all on public.account_rules from anon, authenticated;
grant all on public.account_rules to service_role;

-- What an admin changed for this account; {} for admin roles
create or replace function public.account_changes(p_user uuid)
returns jsonb
language sql
stable security definer
set search_path = ''
as $$
  select coalesce((select r.features from public.account_rules r join public.profiles p on p.id = r.user_id
                    where r.user_id = p_user and p.role = 'customer'), '{}'::jsonb);
$$;

-- The names of the features an admin turned off
create or replace function public.account_off(p_user uuid)
returns jsonb
language sql
stable security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(e.key order by e.key), '[]'::jsonb) from jsonb_each(public.account_changes(p_user)) e where e.value = 'false'::jsonb;
$$;

-- Same as before, with the account's own changes on top of the plan
create or replace function public.plan_info(p_user uuid)
returns jsonb
language sql
stable security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'id', n.plan_id, 'name', p.name, 'period', n.period, 'state', n.state, 'until', n.until,
    'own_ai', coalesce((c.f ->> 'own_ai')::boolean, p.own_ai, false),
    'all_connectors', coalesce((c.f ->> 'all_connectors')::boolean, p.all_connectors, false),
    'tiers', coalesce(to_jsonb(p.tiers), '[]'::jsonb))
  from public.plan_now(p_user) n
  left join public.plans p on p.id = n.plan_id
  cross join (select public.account_changes(p_user) as f) c;
$$;

-- Whether someone may use a connector: their account's own changes first, then their plan
create or replace function public.plan_connector_ok(p_owner uuid, p_slug text, p_categories text[] default '{}')
returns boolean
language plpgsql
stable security definer
set search_path = ''
as $$
declare
  v jsonb := public.plan_info(p_owner);
  c jsonb := public.account_changes(p_owner);
  v_name text := regexp_replace(lower(coalesce(p_slug, '')), '[^a-z0-9]', '', 'g');
  s public.plan_settings;
begin
  if v ->> 'state' in ('none', 'ended') then return false; end if;
  if v_name = 'github' then
    if c ? 'github' then return (c ->> 'github')::boolean; end if;
  elsif not coalesce((c ->> 'connectors')::boolean, true) then
    return false;
  end if;
  if coalesce((v ->> 'all_connectors')::boolean, (c ->> 'all_connectors')::boolean, true) then return true; end if;
  select * into s from public.plan_settings where id;
  return v_name = any (s.free_connectors)
      or exists (select 1 from unnest(coalesce(p_categories, '{}')) x, unnest(s.free_categories) w
                  where position(w in regexp_replace(lower(x), '[^a-z0-9]+', ' ', 'g')) > 0);
end $$;

-- What stops this account from doing something, in words for the person; null: go ahead.
-- p_what: a feature's name, or new_project, new_site, new_domain, new_backend, which also look at the account's limits
create or replace function public.account_refusal(p_user uuid, p_what text)
returns text
language plpgsql
stable security definer
set search_path = ''
as $$
declare
  v_feature text := case p_what when 'new_site' then 'publish' when 'new_domain' then 'domains' when 'new_backend' then 'cloud' else p_what end;
  v_most integer;
  v_have integer;
  v_noun text;
begin
  if (public.account_changes(p_user) -> v_feature) = 'false'::jsonb then
    return format('Your account doesn''t include %s. Contact our team to turn it on.', case v_feature
      when 'own_ai' then 'your own AI key or subscription' when 'connectors' then 'connectors'
      when 'all_connectors' then 'this connector' when 'github' then 'GitHub' when 'publish' then 'publishing websites'
      when 'domains' then 'your own domain' when 'cloud' then 'Cloud' when 'payments' then 'payments in your apps'
      when 'chat' then 'chat widgets' when 'download' then 'downloading code' else 'this' end);
  end if;
  select (r.caps ->> case p_what when 'new_project' then 'projects' when 'new_site' then 'sites' when 'new_domain' then 'domains' when 'new_backend' then 'backends' end)::integer
    into v_most
    from public.account_rules r join public.profiles p on p.id = r.user_id where r.user_id = p_user and p.role = 'customer';
  if v_most is null then return null; end if;
  if p_what = 'new_project' then
    select count(*), 'project' into v_have, v_noun from public.projects where owner_id = p_user;
  elsif p_what = 'new_site' then
    select count(*), 'website' into v_have, v_noun from public.sites where owner_id = p_user;
  elsif p_what = 'new_domain' then
    select count(*), 'own domain' into v_have, v_noun from public.site_domains d join public.sites s on s.id = d.site_id where s.owner_id = p_user;
  else
    select count(*), 'app backend' into v_have, v_noun from public.app_backends where owner_id = p_user;
  end if;
  if v_have < v_most then return null; end if;
  return format('Account limit reached: %s %s%s. %sontact our team for more.', v_most, v_noun, case when v_most = 1 then '' else 's' end,
                case when v_most > 0 and v_have = v_most then 'Delete one, or c' else 'C' end);
end $$;

-- The same question for the signed-in person
create or replace function public.my_account_refusal(p_what text)
returns text
language sql
stable security definer
set search_path = ''
as $$ select public.account_refusal(auth.uid(), p_what); $$;

-- Projects are saved straight to the table, so their limit is checked there
create or replace function public.account_project_limit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare v text;
begin
  -- One at a time for each person, so two saves at once can't both take the last place
  perform pg_advisory_xact_lock(hashtextextended('account_projects:' || new.owner_id::text, 0));
  v := public.account_refusal(new.owner_id, 'new_project');
  if v is not null then raise exception '%', v using errcode = 'P0001'; end if;
  return new;
end $$;
drop trigger if exists zz_account_project_limit on public.projects;
create trigger zz_account_project_limit before insert on public.projects for each row execute function public.account_project_limit();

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
    'off', public.account_off(p.id),
    'trial', (select public.trial_json(t) || jsonb_build_object('blocked', public.trial_blocks(p.id))
                from public.trials t where t.user_id = p.id order by t.created_at desc limit 1)
  )
  from public.profiles p
  left join public.app_settings s on s.id
  where p.id = auth.uid();
$$;

-- As before, with the features an admin turned off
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
    'off', public.account_off(v_uid),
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

-- ---------------------------------------------------------------- for admins

-- Everything about one account. Money and the audit log only for the roles that may see them.
create or replace function public.admin_account(p_user uuid)
returns jsonb
language plpgsql
stable security definer
set search_path = ''
as $$
declare
  p public.profiles;
  m public.plan_members;
  r public.account_rules;
  v_plan jsonb;
  v_base public.plans;
  v_on boolean;
  v_lim record;
  v_every boolean;
begin
  perform public.require_permission('users.view');
  select * into p from public.profiles where id = p_user;
  if not found then raise exception 'This account does not exist.' using errcode = '22023'; end if;
  select * into m from public.plan_members where user_id = p_user;
  select * into r from public.account_rules where user_id = p_user;
  select * into v_lim from public.company_ai_limits_for(p_user);
  v_plan := public.plan_info(p_user);
  v_on := v_plan is not null;
  select * into v_base from public.plans where id = v_plan ->> 'id';
  v_every := coalesce((r.features ->> 'all_connectors')::boolean, case when v_on then coalesce(v_base.all_connectors, false) else true end);
  return jsonb_build_object(
    'person', jsonb_build_object('id', p.id, 'email', p.email, 'full_name', p.full_name, 'role', p.role, 'status', p.status, 'email_verified', p.email_verified,
      'created_at', p.created_at, 'last_login_at', p.last_login_at, 'ai_paused', p.ai_paused, 'ai_paused_reason', p.ai_paused_reason),
    'plans_on', coalesce((select s.enabled from public.plan_settings s where s.id), false),
    'plan', v_plan,
    'member', case when m.user_id is not null then jsonb_build_object('plan_id', m.plan_id, 'name', (select x.name from public.plans x where x.id = m.plan_id),
      'period', m.period, 'until', m.until, 'source', m.source, 'cancel_at_end', m.cancel_at_end, 'renews', m.subscription_id is not null and not m.cancel_at_end) end,
    'usage', jsonb_build_object('window_tokens', v_lim.window_tokens, 'monthly_tokens', v_lim.monthly_tokens, 'custom', v_lim.custom,
      'window_hours', public.company_ai_window_hours(p_user), 'used_window', public.company_ai_window_used(p_user), 'used_month', public.company_ai_month_used(p_user),
      'month_ends', public.plan_month_start(p_user) + interval '1 month',
      'extra_tokens', coalesce((select b.tokens from public.token_balances b where b.user_id = p_user), 0)),
    'changes', coalesce(r.features, '{}'::jsonb),
    'caps', coalesce(r.caps, '{}'::jsonb),
    -- What each feature is without a change by an admin
    'defaults', jsonb_build_object(
      'own_ai', case when v_on then coalesce(v_base.own_ai, false) else true end,
      'all_connectors', case when v_on then coalesce(v_base.all_connectors, false) else true end,
      'github', v_every,
      'connectors', true, 'publish', true, 'domains', true, 'cloud', true, 'payments', true, 'chat', true, 'download', true),
    'counts', jsonb_build_object(
      'projects', (select count(*) from public.projects where owner_id = p_user),
      'sites', (select count(*) from public.sites where owner_id = p_user),
      'domains', (select count(*) from public.site_domains d join public.sites s on s.id = d.site_id where s.owner_id = p_user),
      'backends', (select count(*) from public.app_backends where owner_id = p_user)),
    'projects', coalesce((select jsonb_agg(row_to_json(t)) from (
        select x.id, x.name, x.updated_at, s.production_url as url, s.address, s.status as site_status
          from public.projects x left join public.sites s on s.id = x.site_id
         where x.owner_id = p_user order by x.updated_at desc limit 50) t), '[]'::jsonb),
    'payments', case when public.has_permission('settings.manage') then coalesce((select jsonb_agg(row_to_json(t)) from (
        select x.id, x.kind, x.plan_id, x.period, x.tokens, x.amount, x.test, x.paid_at, x.invoice_no, x.invoice
          from public.billing_payments x where x.user_id = p_user and x.status = 'paid' order by x.paid_at desc limit 50) t), '[]'::jsonb) end,
    'log', case when public.has_permission('audit.view') then coalesce((select jsonb_agg(row_to_json(t)) from (
        select a.id, a.actor_email, a.action, a.target_email, a.details, a.created_at
          from public.audit_logs a where a.target_user_id = p_user order by a.created_at desc limit 50) t), '[]'::jsonb) end
  );
end $$;

-- Changes some features or limits of one account and keeps the others. null: back to the plan's setting, or no limit.
create or replace function public.admin_set_account(p_user uuid, p_features jsonb default '{}', p_caps jsonb default '{}')
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  k text;
  v jsonb;
  r public.account_rules;
  n public.account_rules;
begin
  perform public.require_permission('settings.manage');
  if not exists (select 1 from public.profiles where id = p_user and role = 'customer') then
    raise exception 'Only a customer''s account can be changed here.' using errcode = '22023';
  end if;
  if jsonb_typeof(coalesce(p_features, '{}')) <> 'object' or jsonb_typeof(coalesce(p_caps, '{}')) <> 'object' then
    raise exception 'Nothing to change.' using errcode = '22023';
  end if;
  for k, v in select * from jsonb_each(coalesce(p_features, '{}')) loop
    if k <> all (array['own_ai', 'connectors', 'all_connectors', 'github', 'publish', 'domains', 'cloud', 'payments', 'chat', 'download'])
       or jsonb_typeof(v) not in ('boolean', 'null') then
      raise exception 'Unknown feature: %.', k using errcode = '22023';
    end if;
  end loop;
  for k, v in select * from jsonb_each(coalesce(p_caps, '{}')) loop
    if k <> all (array['projects', 'sites', 'domains', 'backends']) then raise exception 'Unknown limit: %.', k using errcode = '22023'; end if;
    if jsonb_typeof(v) <> 'null' and (jsonb_typeof(v) <> 'number' or v::text !~ '^[0-9]{1,4}$') then
      raise exception 'A limit is a whole number from 0 to 9,999. Leave it empty for no limit.' using errcode = '22023';
    end if;
  end loop;
  insert into public.account_rules (user_id) values (p_user) on conflict (user_id) do nothing;
  select * into r from public.account_rules where user_id = p_user for update;
  update public.account_rules set features = jsonb_strip_nulls(features || coalesce(p_features, '{}')), caps = jsonb_strip_nulls(caps || coalesce(p_caps, '{}')),
    set_by = auth.uid(), updated_at = now() where user_id = p_user returning * into n;
  if n.features <> r.features or n.caps <> r.caps then
    perform public.write_audit('user.account_rules', p_user, jsonb_build_object('features', coalesce(p_features, '{}'), 'caps', coalesce(p_caps, '{}'),
      'before', jsonb_build_object('features', r.features, 'caps', r.caps)));
  end if;
end $$;

do $$
declare f text;
begin
  foreach f in array array['account_changes(uuid)', 'account_off(uuid)', 'account_refusal(uuid, text)', 'account_project_limit()',
                           'plan_info(uuid)', 'plan_connector_ok(uuid, text, text[])'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
  foreach f in array array['my_account_refusal(text)', 'my_ai_access()', 'my_plan()', 'admin_account(uuid)', 'admin_set_account(uuid, jsonb, jsonb)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;
