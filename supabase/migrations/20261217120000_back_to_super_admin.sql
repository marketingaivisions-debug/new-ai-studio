-- Back to the old system: no Owner. The Super Admin is the top role again, with the whole admin panel.
-- Undoes 20261216150000_owner_role.sql and 20261217090000_owner_assigns_ai_accounts.sql.
--
--   super_admin    everything: people, roles, the audit log, the workspace's settings, AI accounts
--   support_admin, finance_admin, customer    as before
--
-- Who gets which role:
--   - the Owner becomes a Super Admin again
--   - people the Owner made Super Admin after the Owner role was added become customers again: then the
--     Super Admin was a client's role without the admin panel, and they shouldn't get the panel now
-- Every function the Owner change rewrote is put back exactly as it was before it (taken from the
-- migrations recorded in the database). Functions and data only the Owner change used are removed:
-- per-person permissions (none were set) and "assigned by the Owner" on AI accounts. Linked AI accounts
-- stay linked.
--
-- It checks itself at the end: if anything is not as it should be, nothing is changed.

-- ---------------------------------------------------------------- roles

-- Clients made Super Admin while the Owner existed go back to customer
with owner_added as (
  select min(created_at) at_ from public.audit_logs
   where action = 'user.role_changed' and details ->> 'to' = 'owner'
),
clients as (
  update public.profiles p
     set role = 'customer', updated_at = now()
    from owner_added o
   where o.at_ is not null and p.role = 'super_admin'
     and exists (select 1 from public.audit_logs a
                  where a.target_user_id = p.id and a.action = 'user.role_changed'
                    and a.details ->> 'to' = 'super_admin' and a.created_at > o.at_)
     and not exists (select 1 from public.audit_logs a
                      where a.target_user_id = p.id and a.action = 'user.role_changed'
                        and a.details ->> 'to' = 'super_admin' and a.created_at <= o.at_)
  returning p.id, p.email
)
insert into public.audit_logs (actor_id, actor_email, action, target_user_id, target_email, details)
select null, null, 'user.role_changed', id, email,
       jsonb_build_object('from', 'super_admin', 'to', 'customer', 'reason', 'Back to the old roles: made Super Admin while it was a client role')
  from clients;

with owners as (
  update public.profiles set role = 'super_admin', updated_at = now() where role = 'owner'
  returning id, email
)
insert into public.audit_logs (actor_id, actor_email, action, target_user_id, target_email, details)
select null, null, 'user.role_changed', id, email,
       jsonb_build_object('from', 'owner', 'to', 'super_admin', 'reason', 'Back to the old roles: the Owner role was removed')
  from owners;

-- The Super Admin gets every admin right back; the Owner's rights and the per-app permissions go
insert into public.role_permissions (role, permission)
select 'super_admin', p from unnest(array[
  'users.view', 'users.approve', 'users.create', 'users.access', 'users.suspend', 'users.delete', 'users.roles',
  'sessions.revoke', 'ai.manage', 'audit.view', 'settings.manage']) p
on conflict do nothing;
delete from public.role_permissions where role = 'owner' or permission in ('sites.publish', 'sites.domains');

alter table public.profiles drop constraint if exists profiles_role_check;
alter table public.profiles add constraint profiles_role_check
  check (role = any (array['customer', 'super_admin', 'support_admin', 'finance_admin']));
alter table public.role_permissions drop constraint if exists role_permissions_role_check;
alter table public.role_permissions add constraint role_permissions_role_check
  check (role = any (array['customer', 'super_admin', 'support_admin', 'finance_admin']));

-- ---------------------------------------------------------------- the functions as they were

-- has_permission (20261211070130)
create or replace function public.has_permission(p_permission text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.profiles p
    join public.role_permissions rp on rp.role = p.role
    where p.id = auth.uid() and p.status = 'approved' and rp.permission = p_permission
  );
$$;

-- actor_can (20261212073251)
create or replace function public.actor_can(p_actor uuid, p_permission text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.profiles p
    join public.role_permissions rp on rp.role = p.role
    where p.id = p_actor and p.status = 'approved' and rp.permission = p_permission
  );
$$;

-- admin_delete_user (20261211070130)
create or replace function public.admin_delete_user(p_user uuid, p_confirm_email text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_target public.profiles;
begin
  perform public.require_permission('users.delete');
  select * into v_target from public.profiles where id = p_user;
  if not found then raise exception 'User not found'; end if;
  if p_user = auth.uid() then raise exception 'You cannot delete your own account here.'; end if;
  if v_target.role = 'super_admin' then raise exception 'Remove the Super Admin role before deleting this account.'; end if;
  if lower(trim(coalesce(p_confirm_email, ''))) <> lower(v_target.email) then
    raise exception 'The email you typed does not match this account.';
  end if;
  perform public.write_audit('user.deleted', p_user, jsonb_build_object('email', v_target.email, 'role', v_target.role));
  delete from auth.users where id = p_user;
end $$;

-- admin_set_role (20261211070130)
create or replace function public.admin_set_role(p_user uuid, p_role text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_old text;
begin
  perform public.require_permission('users.roles');
  if p_role not in ('customer', 'super_admin', 'support_admin', 'finance_admin') then
    raise exception 'Unknown role %', p_role;
  end if;
  select role into v_old from public.profiles where id = p_user;
  if not found then raise exception 'User not found'; end if;
  if v_old = 'super_admin' and p_role <> 'super_admin'
     and (select count(*) from public.profiles where role = 'super_admin' and status = 'approved') <= 1 then
    raise exception 'This is the last Super Admin; make someone else Super Admin first.';
  end if;
  update public.profiles set role = p_role, updated_at = now() where id = p_user;
  perform public.write_audit('user.role_changed', p_user, jsonb_build_object('from', v_old, 'to', p_role));
end $$;

-- admin_set_status (20261211070130)
create or replace function public.admin_set_status(p_user uuid, p_status text, p_reason text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_target public.profiles;
  v_actor public.profiles;
begin
  if p_status not in ('approved', 'rejected', 'suspended') then
    raise exception 'Unknown status %', p_status;
  end if;
  select * into v_target from public.profiles where id = p_user;
  if not found then raise exception 'User not found'; end if;
  select * into v_actor from public.profiles where id = auth.uid();

  if p_user = auth.uid() then
    raise exception 'You cannot change your own account status.' using errcode = '42501';
  end if;
  -- approving or rejecting a new sign-up vs. suspending / reactivating an existing account
  if v_target.status = 'pending' or (p_status = 'rejected') then
    perform public.require_permission('users.approve');
  else
    perform public.require_permission('users.suspend');
  end if;
  if v_target.role <> 'customer' and v_actor.role <> 'super_admin' then
    raise exception 'Only a Super Admin can change another admin''s account.' using errcode = '42501';
  end if;
  if v_target.role = 'super_admin' and p_status <> 'approved'
     and (select count(*) from public.profiles where role = 'super_admin' and status = 'approved') <= 1 then
    raise exception 'This is the last Super Admin; it cannot be suspended.';
  end if;

  update public.profiles
     set status = p_status,
         status_reason = case when p_status = 'approved' then null else nullif(trim(coalesce(p_reason, '')), '') end,
         approved_by = case when p_status = 'approved' then auth.uid() else approved_by end,
         approved_at = case when p_status = 'approved' then now() else approved_at end,
         active_session_id = case when p_status = 'approved' then active_session_id else null end,
         updated_at = now()
   where id = p_user;

  if p_status <> 'approved' then
    insert into public.login_events (user_id, session_id, event, ip, user_agent)
    select p_user, s.id, 'signed_out_by_admin', host(s.ip), s.user_agent from auth.sessions s where s.user_id = p_user;
    delete from auth.sessions where user_id = p_user;
  end if;

  perform public.write_audit(
    case
      when p_status = 'approved' and v_target.status = 'pending' then 'user.approved'
      when p_status = 'approved' then 'user.reactivated'
      when p_status = 'rejected' then 'user.rejected'
      else 'user.suspended'
    end,
    p_user,
    jsonb_build_object('from', v_target.status, 'to', p_status, 'reason', p_reason));
end $$;

-- admin_sign_out_user (20261211070130)
create or replace function public.admin_sign_out_user(p_user uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform public.require_permission('sessions.revoke');
  if not exists (select 1 from public.profiles where id = p_user) then raise exception 'User not found'; end if;
  insert into public.login_events (user_id, session_id, event, ip, user_agent)
  select p_user, s.id, 'signed_out_by_admin', host(s.ip), s.user_agent from auth.sessions s where s.user_id = p_user;
  delete from auth.sessions where user_id = p_user;
  update public.profiles set active_session_id = null, updated_at = now() where id = p_user;
  perform public.write_audit('user.signed_out', p_user, '{}'::jsonb);
end $$;

-- handle_new_user (20261211070130)
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_first boolean;
begin
  perform pg_advisory_xact_lock(424242);
  v_first := not exists (select 1 from public.profiles where role = 'super_admin');
  insert into public.profiles (id, email, full_name, role, status, email_verified, terms_accepted_at, approved_at)
  values (
    new.id,
    new.email,
    nullif(trim(coalesce(new.raw_user_meta_data ->> 'full_name', new.raw_user_meta_data ->> 'name', '')), ''),
    case when v_first then 'super_admin' else 'customer' end,
    case when v_first then 'approved' else 'pending' end,
    new.email_confirmed_at is not null,
    case when new.raw_user_meta_data ? 'terms_accepted_at' then now() else null end,
    case when v_first then now() else null end
  );
  return new;
end $$;

-- admin_set_ai_paused (20261211074943)
create or replace function public.admin_set_ai_paused(p_user uuid, p_paused boolean, p_reason text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare v_role text;
begin
  perform public.require_permission('ai.manage');
  if p_user = auth.uid() then raise exception 'You can''t pause your own AI access'; end if;
  select role into v_role from public.profiles where id = p_user;
  if v_role is null then raise exception 'User not found'; end if;
  if v_role <> 'customer' and not exists (select 1 from public.profiles where id = auth.uid() and role = 'super_admin') then
    raise exception 'Only a Super Admin can change another admin''s account';
  end if;
  update public.profiles
     set ai_paused = coalesce(p_paused, false),
         ai_paused_reason = case when p_paused then nullif(left(trim(p_reason), 300), '') else null end,
         updated_at = now()
   where id = p_user;
  perform public.write_audit(case when p_paused then 'user.ai_paused' else 'user.ai_resumed' end, p_user,
                             case when p_paused and nullif(trim(p_reason), '') is not null then jsonb_build_object('reason', left(trim(p_reason), 300)) else '{}'::jsonb end);
end $$;

-- session_state (20261212073251)
create or replace function public.session_state()
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select jsonb_build_object(
        'status', p.status,
        'role', p.role,
        'must_change_password', p.must_change_password,
        'active', p.active_session_id is not null
                  and p.active_session_id = nullif(auth.jwt() ->> 'session_id', '')::uuid
                  and exists (select 1 from auth.sessions s where s.id = p.active_session_id)
      )
      from public.profiles p where p.id = auth.uid()),
    jsonb_build_object('status', 'missing', 'role', null, 'active', false)
  );
$$;

-- admin_set_model_access (20261212080430)
create or replace function public.admin_set_model_access(p_blocked jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_old jsonb;
  v_new jsonb := '{}'::jsonb;
  v_role text;
  v_list jsonb;
begin
  perform public.require_permission('settings.manage');
  if p_blocked is null or jsonb_typeof(p_blocked) <> 'object' then
    raise exception 'Send the turned-off models as a list for each role.' using errcode = '22023';
  end if;
  for v_role, v_list in select key, value from jsonb_each(p_blocked) loop
    if v_role not in ('customer', 'support_admin', 'finance_admin') then
      raise exception 'Models can''t be turned off for the role %.', v_role using errcode = '22023';
    end if;
    if jsonb_typeof(v_list) <> 'array' or jsonb_array_length(v_list) > 100 then
      raise exception 'The model list for % is not valid.', v_role using errcode = '22023';
    end if;
    if exists (
      select 1 from jsonb_array_elements(v_list) e
       where jsonb_typeof(e) <> 'string' or (e #>> '{}') !~ '^[A-Za-z0-9._/-]{1,120}$'
    ) then
      raise exception 'The model list for % has a model name that is not valid.', v_role using errcode = '22023';
    end if;
    if jsonb_array_length(v_list) > 0 then
      v_new := v_new || jsonb_build_object(
        v_role,
        (select jsonb_agg(distinct e #>> '{}' order by e #>> '{}') from jsonb_array_elements(v_list) e)
      );
    end if;
  end loop;

  select blocked_models into v_old from public.app_settings where id;
  update public.app_settings
     set blocked_models = v_new, updated_at = now(), updated_by = auth.uid()
   where id;
  if v_old is distinct from v_new then
    perform public.write_audit('settings.model_access', null, jsonb_build_object('blocked', v_new));
  end if;
end $$;

-- admin_list_users (20261212145957)
create or replace function public.admin_list_users(p_search text DEFAULT NULL::text, p_status text DEFAULT NULL::text, p_role text DEFAULT NULL::text, p_limit integer DEFAULT 25, p_offset integer DEFAULT 0, p_claude text DEFAULT NULL::text)
 RETURNS TABLE(id uuid, email text, full_name text, role text, status text, status_reason text, email_verified boolean, created_at timestamp with time zone, approved_at timestamp with time zone, last_login_at timestamp with time zone, signed_in boolean, device text, ai_paused boolean, ai_paused_reason text, claude_state text, claude_email text, claude_plan text, claude_checked_at timestamp with time zone, claude_builds integer, claude_last_build_at timestamp with time zone, assigned_ai_email text, ai_shared integer, must_change_password boolean, created_by_email text, workspace_ai boolean, workspace_ai_limit integer, workspace_ai_builds integer, workspace_ai_last_build_at timestamp with time zone, total_count bigint)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform public.require_permission('users.view');
  return query
  with base as (
    select p.id as b_id, p.email as b_email, p.full_name as b_name, p.role as b_role, p.status as b_status,
           p.status_reason as b_reason, p.email_verified as b_verified, p.created_at as b_created,
           p.approved_at as b_approved, p.last_login_at as b_last_login, p.ai_paused as b_paused,
           p.ai_paused_reason as b_paused_reason, p.assigned_ai_email as b_assigned,
           p.must_change_password as b_must_change, p.created_by as b_created_by,
           s.id as b_session, s.user_agent as b_device,
           c.state as b_c_state, c.account_email as b_c_email, c.plan as b_c_plan, c.checked_at as b_c_checked,
           coalesce(c.builds_total, 0) as b_c_builds, c.last_build_at as b_c_last_build,
           (select count(*) from public.claude_connections c2
             where c.account_email is not null and c2.user_id <> p.id
               and lower(c2.account_email) = lower(c.account_email))::int as b_shared,
           (wm.user_id is not null) as b_ws, wm.monthly_limit as b_ws_limit,
           coalesce(wu.builds, 0) as b_ws_builds, wu.last_build_at as b_ws_last
      from public.profiles p
      left join auth.sessions s on s.id = p.active_session_id and (s.not_after is null or s.not_after > now())
      left join public.claude_connections c on c.user_id = p.id
      left join public.workspace_ai_members wm on wm.user_id = p.id
      left join public.workspace_ai_usage wu
        on wu.user_id = p.id and wu.month = (date_trunc('month', now() at time zone 'utc'))::date
  )
  select b.b_id, b.b_email, b.b_name, b.b_role, b.b_status, b.b_reason, b.b_verified,
         b.b_created, b.b_approved, b.b_last_login, b.b_session is not null, b.b_device,
         b.b_paused, b.b_paused_reason, b.b_c_state, b.b_c_email, b.b_c_plan, b.b_c_checked,
         b.b_c_builds, b.b_c_last_build, b.b_assigned, b.b_shared, b.b_must_change,
         (select cp.email from public.profiles cp where cp.id = b.b_created_by),
         b.b_ws, b.b_ws_limit, b.b_ws_builds, b.b_ws_last,
         count(*) over ()
    from base b
   where (p_search is null or p_search = ''
          or b.b_email ilike '%' || p_search || '%' or b.b_name ilike '%' || p_search || '%'
          or b.b_c_email ilike '%' || p_search || '%' or b.b_assigned ilike '%' || p_search || '%')
     and (p_status is null or p_status = '' or b.b_status = p_status)
     and (p_role is null or p_role = '' or b.b_role = p_role)
     and (p_claude is null or p_claude = ''
          or (p_claude = 'connected' and b.b_c_state = 'connected')
          or (p_claude = 'not_connected' and (b.b_c_state is null or b.b_c_state <> 'connected'))
          or (p_claude = 'paused' and b.b_paused)
          or (p_claude = 'mismatch' and b.b_assigned is not null and b.b_c_email is not null
              and lower(b.b_c_email) <> lower(b.b_assigned))
          or (p_claude = 'shared' and b.b_shared > 0)
          or (p_claude = 'unassigned' and b.b_assigned is null)
          or (p_claude = 'workspace' and (b.b_ws or b.b_role = 'super_admin')))
   order by (b.b_status = 'pending') desc, b.b_created desc
   limit least(greatest(coalesce(p_limit, 25), 1), 100) offset greatest(coalesce(p_offset, 0), 0);
end $function$;

-- admin_set_workspace_ai (20261212145957)
create or replace function public.admin_set_workspace_ai(p_user uuid, p_allowed boolean, p_limit integer default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_target public.profiles;
  v_actor public.profiles;
  v_old public.workspace_ai_members;
  v_had boolean;
begin
  perform public.require_permission('ai.manage');
  select * into v_target from public.profiles where id = p_user;
  if not found then raise exception 'User not found.'; end if;
  select * into v_actor from public.profiles where id = auth.uid();
  if v_actor.role <> 'super_admin' and (p_user = auth.uid() or v_target.role <> 'customer') then
    raise exception 'Only a Super Admin can change whether an admin can use the workspace AI key.' using errcode = '42501';
  end if;
  if v_target.role = 'super_admin' then
    raise exception 'Super Admins can always use the workspace AI key.' using errcode = '22023';
  end if;
  if p_allowed is null then
    raise exception 'Choose on or off.' using errcode = '22023';
  end if;
  if p_allowed and p_limit is not null and (p_limit < 1 or p_limit > 100000) then
    raise exception 'Enter a monthly limit from 1 to 100000 builds, or leave it empty for no limit.' using errcode = '22023';
  end if;

  select * into v_old from public.workspace_ai_members where user_id = p_user;
  v_had := found;
  if p_allowed then
    insert into public.workspace_ai_members as m (user_id, monthly_limit, added_by)
    values (p_user, p_limit, auth.uid())
    on conflict (user_id) do update set monthly_limit = excluded.monthly_limit, updated_at = now();
  else
    delete from public.workspace_ai_members where user_id = p_user;
  end if;

  if v_had is distinct from p_allowed or (p_allowed and v_old.monthly_limit is distinct from p_limit) then
    perform public.write_audit('user.workspace_ai', p_user, jsonb_build_object(
      'from', case when v_had then jsonb_build_object('allowed', true, 'limit', v_old.monthly_limit)
                   else jsonb_build_object('allowed', false) end,
      'to', case when p_allowed then jsonb_build_object('allowed', true, 'limit', p_limit)
                 else jsonb_build_object('allowed', false) end));
  end if;
end $$;

-- admin_workspace_ai_status (20261212145957)
create or replace function public.admin_workspace_ai_status()
returns jsonb
language plpgsql
stable security definer
set search_path = ''
as $$
declare
  v_key public.workspace_ai_key;
  v_found boolean;
  v_month date := (date_trunc('month', now() at time zone 'utc'))::date;
  v_result jsonb;
begin
  perform public.require_permission('ai.manage');
  select * into v_key from public.workspace_ai_key where id;
  v_found := found;
  v_result := jsonb_build_object(
    'connected', v_found,
    'hint', v_key.key_hint,
    'added_by', (select email from public.profiles where id = v_key.added_by),
    'added_at', v_key.added_at,
    'checked_at', v_key.checked_at,
    'check_ok', v_key.check_ok,
    'members', (select count(*) from public.workspace_ai_members m
                  join public.profiles p on p.id = m.user_id
                 where p.role <> 'super_admin'),
    'builds_month', (select coalesce(sum(builds), 0) from public.workspace_ai_usage where month = v_month),
    'at_limit', (select count(*) from public.workspace_ai_members m
                   join public.profiles p on p.id = m.user_id and p.role <> 'super_admin'
                   join public.workspace_ai_usage u on u.user_id = m.user_id and u.month = v_month
                  where m.monthly_limit is not null and u.builds >= m.monthly_limit)
  );
  -- Only the Super Admins who manage settings get the encrypted key (the app server checks that it can read it)
  if v_found and public.has_permission('settings.manage') then
    v_result := v_result || jsonb_build_object('ciphertext', v_key.ciphertext);
  end if;
  return v_result;
end $$;

-- use_workspace_ai (20261212145957)
create or replace function public.use_workspace_ai(p_count boolean default true)
returns jsonb
language plpgsql
volatile security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_profile public.profiles;
  v_key public.workspace_ai_key;
  v_member public.workspace_ai_members;
  v_is_member boolean;
  v_month date := (date_trunc('month', now() at time zone 'utc'))::date;
  v_limit integer;
  v_used integer;
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'reason', 'signed_out');
  end if;
  select * into v_profile from public.profiles where id = v_uid;
  if not found or v_profile.status <> 'approved' then
    return jsonb_build_object('ok', false, 'reason', 'not_approved');
  end if;
  if v_profile.ai_paused then
    return jsonb_build_object('ok', false, 'reason', 'ai_paused');
  end if;
  select * into v_key from public.workspace_ai_key where id;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'not_connected');
  end if;
  select * into v_member from public.workspace_ai_members where user_id = v_uid;
  v_is_member := found;
  if not v_is_member and v_profile.role <> 'super_admin' then
    return jsonb_build_object('ok', false, 'reason', 'not_allowed');
  end if;
  v_limit := case when v_profile.role = 'super_admin' then null else v_member.monthly_limit end;

  if coalesce(p_count, true) then
    insert into public.workspace_ai_usage as u (user_id, month, builds, last_build_at)
    values (v_uid, v_month, 1, now())
    on conflict (user_id, month) do update
      set builds = u.builds + 1, last_build_at = now()
      where v_limit is null or u.builds < v_limit
    returning u.builds into v_used;
    if v_used is null then
      select builds into v_used from public.workspace_ai_usage where user_id = v_uid and month = v_month;
      return jsonb_build_object('ok', false, 'reason', 'limit_reached', 'used', v_used, 'limit', v_limit);
    end if;
  else
    v_used := coalesce((select builds from public.workspace_ai_usage where user_id = v_uid and month = v_month), 0);
    if v_limit is not null and v_used > v_limit then
      return jsonb_build_object('ok', false, 'reason', 'limit_reached', 'used', v_used, 'limit', v_limit);
    end if;
  end if;

  return jsonb_build_object('ok', true, 'ciphertext', v_key.ciphertext, 'used', v_used, 'limit', v_limit);
end $$;

-- workspace_ai_for (20261212145957)
create or replace function public.workspace_ai_for(p_user uuid)
returns jsonb
language sql
stable security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'connected', exists (select 1 from public.workspace_ai_key k where k.id),
    'allowed', p.role = 'super_admin' or m.user_id is not null,
    'assigned', m.user_id is not null,
    'limit', case when p.role = 'super_admin' then null else m.monthly_limit end,
    'used', coalesce(u.builds, 0),
    'last_build_at', u.last_build_at
  )
  from public.profiles p
  left join public.workspace_ai_members m on m.user_id = p.id
  left join public.workspace_ai_usage u
    on u.user_id = p.id and u.month = (date_trunc('month', now() at time zone 'utc'))::date
  where p.id = p_user;
$$;

-- admin_account_check (20261214102306)
create or replace function public.admin_account_check(p_actor uuid, p_op text, p_target uuid default null::uuid, p_email text default null::text, p_role text default 'customer'::text, p_ai_email text default null::text)
 returns jsonb
 language plpgsql
 stable security definer
 set search_path to ''
as $function$
declare
  v_actor public.profiles;
  v_target public.profiles;
  v_email text := lower(trim(coalesce(p_email, '')));
begin
  select * into v_actor from public.profiles where id = p_actor;
  if not found or v_actor.status <> 'approved' then
    raise exception 'Your account can''t do this.' using errcode = '42501';
  end if;

  if p_op = 'create' then
    if not public.actor_can(p_actor, 'users.create') then
      raise exception 'You don''t have permission to add users.' using errcode = '42501';
    end if;
    if v_email !~ '^[^\s@]+@[^\s@]+\.[^\s@]{2,}$' then raise exception 'Enter a valid email address.'; end if;
    if coalesce(p_role, '') not in ('customer', 'super_admin', 'support_admin', 'finance_admin') then
      raise exception 'Choose a role.';
    end if;
    if p_role <> 'customer' and not (v_actor.role = 'super_admin' and public.actor_can(p_actor, 'users.roles')) then
      raise exception 'Only a Super Admin can add another admin.' using errcode = '42501';
    end if;
    if exists (select 1 from auth.users u where lower(u.email) = v_email) then
      raise exception 'There is already an account with this email. Find it in User management to help them sign in.';
    end if;
    return jsonb_build_object('ok', true);
  end if;

  if p_op not in ('set_password', 'confirm_email') then raise exception 'Unknown action.'; end if;
  select * into v_target from public.profiles where id = p_target;
  if not found then raise exception 'User not found.'; end if;
  if p_target = p_actor then raise exception 'Change your own sign-in details on your Account page.'; end if;
  if not public.actor_can(p_actor, 'users.access') then
    raise exception 'You don''t have permission to help users sign in.' using errcode = '42501';
  end if;
  if v_target.role <> 'customer' and v_actor.role <> 'super_admin' then
    raise exception 'Only a Super Admin can change another admin''s account.' using errcode = '42501';
  end if;
  return jsonb_build_object('ok', true, 'email', v_target.email);
end $function$;

-- admin_set_ai_account (20261214102306)
create or replace function public.admin_set_ai_account(p_user uuid, p_email text)
 returns void
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  v_target public.profiles;
  v_actor public.profiles;
  v_email text := nullif(lower(trim(coalesce(p_email, ''))), '');
begin
  perform public.require_permission('ai.manage');
  if v_email is not null then
    raise exception 'Admins no longer assign AI accounts: each person connects their own AI plan in the AI tab.' using errcode = '22023';
  end if;
  select * into v_target from public.profiles where id = p_user;
  if not found then raise exception 'User not found.'; end if;
  select * into v_actor from public.profiles where id = auth.uid();
  if p_user <> auth.uid() and v_target.role <> 'customer' and v_actor.role <> 'super_admin' then
    raise exception 'Only a Super Admin can change another admin''s account.' using errcode = '42501';
  end if;
  if v_target.assigned_ai_email is null then return; end if;
  update public.profiles set assigned_ai_email = null, updated_at = now() where id = p_user;
  perform public.write_audit('user.ai_account_released', p_user, jsonb_build_object('from', v_target.assigned_ai_email));
end $function$;

-- admin_sign_out_ai_plan (20261214102306)
create or replace function public.admin_sign_out_ai_plan(p_user uuid)
 returns void
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  v_role text;
  v_email text;
begin
  perform public.require_permission('ai.manage');
  select role into v_role from public.profiles where id = p_user;
  if v_role is null then raise exception 'User not found.'; end if;
  if p_user <> auth.uid() and v_role <> 'customer'
     and not exists (select 1 from public.profiles where id = auth.uid() and role = 'super_admin') then
    raise exception 'Only a Super Admin can change another admin''s account.' using errcode = '42501';
  end if;
  select account_email into v_email from public.claude_connections where user_id = p_user;
  update public.claude_connections
     set state = 'signed_out', auth_method = null, checked_at = now(), updated_at = now()
   where user_id = p_user;
  update public.profiles set assigned_ai_email = null, updated_at = now()
   where id = p_user and assigned_ai_email is not null;
  perform public.write_audit('user.ai_plan_signed_out', p_user,
                             case when v_email is not null then jsonb_build_object('account', v_email) else '{}'::jsonb end);
end $function$;

-- my_ai_access (20261214102306)
create or replace function public.my_ai_access()
 returns jsonb
 language sql
 stable security definer
 set search_path to ''
as $function$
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
    'workspace_ai', public.workspace_ai_for(p.id)
  )
  from public.profiles p
  left join public.app_settings s on s.id
  where p.id = auth.uid();
$function$;

-- verify_ai_account (20261214102306)
create or replace function public.verify_ai_account(p_email text)
 returns jsonb
 language sql
 stable security definer
 set search_path to ''
as $function$
  select jsonb_build_object(
    'assigned', p.assigned_ai_email,
    'verdict', case
      when nullif(trim(coalesce(p_email, '')), '') is not null and exists (
        select 1 from public.profiles o
         where o.id <> p.id and lower(o.assigned_ai_email) = lower(trim(p_email))) then 'taken'
      else 'ok'
    end)
  from public.profiles p where p.id = auth.uid();
$function$;

-- report_claude_connection (20261214103418)
create or replace function public.report_claude_connection(p_state text, p_email text DEFAULT NULL::text, p_plan text DEFAULT NULL::text, p_method text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_email text := nullif(lower(trim(coalesce(p_email, ''))), '');
  v_me public.profiles;
  v_linked boolean := false;
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  if p_state not in ('connected', 'signed_out', 'not_installed', 'api_key') then raise exception 'Unknown state'; end if;
  insert into public.claude_connections as c (user_id, state, account_email, plan, auth_method, checked_at, updated_at)
  values (auth.uid(), p_state, left(p_email, 200), left(p_plan, 60), left(p_method, 60), now(), now())
  on conflict (user_id) do update
    set state = excluded.state,
        account_email = case when excluded.state in ('connected', 'api_key') then excluded.account_email else c.account_email end,
        plan = case when excluded.state in ('connected', 'api_key') then excluded.plan else c.plan end,
        auth_method = excluded.auth_method,
        checked_at = now(), updated_at = now();

  select * into v_me from public.profiles where id = auth.uid();
  if not found then return; end if;

  if p_state = 'connected' and v_email is not null and lower(coalesce(v_me.assigned_ai_email, '')) <> v_email then
    -- Signed in to a different AI account than the one linked to them: it becomes theirs, unless it already belongs to someone else
    if v_me.status = 'approved'
       and length(v_email) <= 254
       and v_email ~ '^[^\s@]+@[^\s@]+\.[^\s@]{2,}$'
       and not exists (select 1 from public.profiles o where o.id <> v_me.id and lower(o.assigned_ai_email) = v_email) then
      begin
        update public.profiles set assigned_ai_email = v_email, updated_at = now() where id = v_me.id;
        perform public.write_audit('user.ai_account_linked', v_me.id,
                                   jsonb_build_object('from', v_me.assigned_ai_email, 'to', v_email));
        v_linked := true;
      exception when unique_violation then
        -- Someone else connected this account at the same moment: it stays theirs
        null;
      end;
    end if;
    if not v_linked and v_me.assigned_ai_email is not null then
      -- They're no longer signed in to the account linked to them, so it's free again
      update public.profiles set assigned_ai_email = null, updated_at = now() where id = v_me.id;
      perform public.write_audit('user.ai_account_released', v_me.id, jsonb_build_object('from', v_me.assigned_ai_email));
    end if;
  elsif p_state = 'signed_out' and v_me.assigned_ai_email is not null then
    -- Disconnected: the AI account is free again
    update public.profiles set assigned_ai_email = null, updated_at = now() where id = v_me.id;
    perform public.write_audit('user.ai_account_released', v_me.id, jsonb_build_object('from', v_me.assigned_ai_email));
  end if;
end $function$;

-- ---------------------------------------------------------------- what only the Owner change used

drop function if exists public.owner_ai_accounts();
drop function if exists public.owner_assign_ai_account(uuid, text, boolean);
drop function if exists public.owner_unassign_ai_account(uuid);
drop function if exists public.admin_user_permissions(uuid);
drop function if exists public.admin_set_user_permission(uuid, text, boolean);
drop function if exists public.my_permissions();
drop function if exists public.has_admin_rights(uuid);
drop function if exists public.is_staff(uuid);
drop function if exists public.is_owner();
drop function if exists public.is_admin_permission(text);
drop table if exists public.user_permissions;
alter table public.profiles drop column if exists ai_account_reserved;

-- ---------------------------------------------------------------- self-check

do $check$
declare
  v_admin uuid;
  v_person uuid;
  v_left text;
begin
  if exists (select 1 from public.profiles where role = 'owner') then raise exception 'Self-check: someone is still an Owner.'; end if;
  if exists (select 1 from public.role_permissions where role = 'owner' or permission like 'sites.%') then
    raise exception 'Self-check: the Owner''s permissions are still there.';
  end if;
  if (select count(*) from public.role_permissions where role = 'super_admin') <> 11 then
    raise exception 'Self-check: the Super Admin does not have every admin right.';
  end if;
  select string_agg(p.proname, ', ') into v_left
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace and n.nspname = 'public'
   where p.prosrc ~ 'is_owner|has_admin_rights|is_staff|my_permissions|is_admin_permission|user_permissions|ai_account_reserved|''owner''';
  if v_left is not null then raise exception 'Self-check: these still use the Owner change: %', v_left; end if;

  if not exists (select 1 from public.profiles) then return; end if;
  select id into v_admin from public.profiles where role = 'super_admin' and status = 'approved' order by created_at limit 1;
  if v_admin is null then raise exception 'Self-check: there is no Super Admin.'; end if;

  -- Try it as the first Super Admin and as a customer, then undo everything the try-out did
  begin
    perform set_config('request.jwt.claim.sub', v_admin::text, true);
    perform set_config('request.jwt.claims', jsonb_build_object('sub', v_admin, 'role', 'authenticated')::text, true);
    if auth.uid() is distinct from v_admin then raise exception 'Self-check: could not act as a Super Admin.'; end if;
    perform public.admin_stats();
    perform public.admin_list_users();
    perform public.admin_audit_log();
    perform public.admin_workspace_ai_status();
    perform public.my_ai_access();
    if (public.session_state() ->> 'role') <> 'super_admin' then raise exception 'Self-check: the session doesn''t show the Super Admin.' using errcode = 'ZZ001'; end if;
    if not public.has_permission('settings.manage') then raise exception 'Self-check: the Super Admin can''t manage settings.' using errcode = 'ZZ001'; end if;

    select id into v_person from public.profiles where role = 'customer' and status = 'approved' order by created_at limit 1;
    if v_person is not null then
      perform set_config('request.jwt.claim.sub', v_person::text, true);
      perform set_config('request.jwt.claims', jsonb_build_object('sub', v_person, 'role', 'authenticated')::text, true);
      perform public.my_ai_access();
      begin
        perform public.admin_list_users();
        raise exception 'Self-check: a customer could list people.' using errcode = 'ZZ001';
      exception when insufficient_privilege then null;
      end;
    end if;
    raise exception 'undo' using errcode = 'ZZ002';
  exception when sqlstate 'ZZ002' then null;
  end;
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claims', '', true);
end $check$;
