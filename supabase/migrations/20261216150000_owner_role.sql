-- The Owner: one level above everyone.
--
--   owner          everything: people, roles, permissions, the audit log, the workspace's settings
--   super_admin    a client's role from now on: their own projects, sites and AI plan. No admin panel, no
--                  other people, no workspace settings, unless the Owner gives that one person a right
--   support_admin, finance_admin, customer    as before
--
-- The Owner can also switch single permissions on or off per person (user_permissions). Roles and the
-- workspace's settings can't be given away: only the Owner has them.
--
-- The oldest approved Super Admin becomes the first Owner. Safe to run more than once. It checks itself
-- at the end: if anything is not as it should be, nothing is changed.

-- ---------------------------------------------------------------- roles

alter table public.profiles drop constraint if exists profiles_role_check;
alter table public.profiles add constraint profiles_role_check
  check (role = any (array['owner', 'customer', 'super_admin', 'support_admin', 'finance_admin']));
alter table public.role_permissions drop constraint if exists role_permissions_role_check;
alter table public.role_permissions add constraint role_permissions_role_check
  check (role = any (array['owner', 'customer', 'super_admin', 'support_admin', 'finance_admin']));

insert into public.role_permissions (role, permission)
select 'owner', p from unnest(array[
  'users.view', 'users.approve', 'users.create', 'users.access', 'users.suspend', 'users.delete', 'users.roles',
  'sessions.revoke', 'ai.manage', 'audit.view', 'settings.manage']) p
on conflict do nothing;

-- What people may do with their own apps: on for every role, and the Owner can switch it off per person
insert into public.role_permissions (role, permission)
select r, p
  from unnest(array['owner', 'customer', 'super_admin', 'support_admin', 'finance_admin']) r,
       unnest(array['sites.publish', 'sites.domains']) p
on conflict do nothing;

delete from public.role_permissions
 where role = 'super_admin' and permission not in ('sites.publish', 'sites.domains');

-- ---------------------------------------------------------------- permissions per person

-- Only where a person differs from their role. Nobody reads or writes it directly: see the functions below.
create table if not exists public.user_permissions (
  user_id uuid not null references public.profiles(id) on delete cascade,
  permission text not null,
  allowed boolean not null,
  set_by uuid references public.profiles(id) on delete set null,
  set_at timestamptz not null default now(),
  primary key (user_id, permission),
  constraint user_permissions_permission_check check (permission = any (array[
    'sites.publish', 'sites.domains',
    'users.view', 'users.approve', 'users.create', 'users.access', 'users.suspend', 'users.delete',
    'sessions.revoke', 'ai.manage', 'audit.view']))
);
create index if not exists user_permissions_set_by_idx on public.user_permissions (set_by);
alter table public.user_permissions enable row level security;
revoke all on public.user_permissions from public, anon, authenticated;
grant all on public.user_permissions to service_role;
comment on table public.user_permissions is 'Permissions the Owner switched on or off for one person, where they differ from the role. Read and changed only through database functions.';

-- ---------------------------------------------------------------- who may do what

create or replace function public.is_admin_permission(p_permission text)
returns boolean language sql immutable set search_path to ''
as $function$
  select p_permission not in ('sites.publish', 'sites.domains');
$function$;

-- The one place that decides. An Owner's rights can't be switched off.
create or replace function public.actor_can(p_actor uuid, p_permission text)
returns boolean language sql stable security definer set search_path to ''
as $function$
  select exists (
    select 1
      from public.profiles p
      left join public.user_permissions up
        on up.user_id = p.id and up.permission = p_permission and p.role <> 'owner'
     where p.id = p_actor and p.status = 'approved'
       and coalesce(up.allowed, exists (
             select 1 from public.role_permissions rp where rp.role = p.role and rp.permission = p_permission))
  );
$function$;

create or replace function public.has_permission(p_permission text)
returns boolean language sql stable security definer set search_path to ''
as $function$
  select public.actor_can(auth.uid(), p_permission);
$function$;

create or replace function public.is_owner()
returns boolean language sql stable security definer set search_path to ''
as $function$
  select exists (select 1 from public.profiles where id = auth.uid() and role = 'owner' and status = 'approved');
$function$;

-- Whether someone can open any part of the admin panel
create or replace function public.has_admin_rights(p_user uuid)
returns boolean language sql stable security definer set search_path to ''
as $function$
  select exists (
    select 1 from (select distinct permission from public.role_permissions) k
     where public.is_admin_permission(k.permission) and public.actor_can(p_user, k.permission)
  );
$function$;

-- Accounts only the Owner may change: everyone with an admin role, and customers who were given admin rights
create or replace function public.is_staff(p_user uuid)
returns boolean language sql stable security definer set search_path to ''
as $function$
  select exists (
    select 1 from public.profiles p
     where p.id = p_user
       and (p.role <> 'customer' or exists (
             select 1 from public.user_permissions up
              where up.user_id = p.id and up.allowed and public.is_admin_permission(up.permission)))
  );
$function$;

create or replace function public.my_permissions()
returns text[] language sql stable security definer set search_path to ''
as $function$
  select coalesce(array_agg(k.permission order by k.permission), '{}')
    from (select distinct permission from public.role_permissions) k
   where public.actor_can(auth.uid(), k.permission);
$function$;

-- ---------------------------------------------------------------- the Owner's controls

create or replace function public.admin_user_permissions(p_user uuid)
returns jsonb language plpgsql stable security definer set search_path to ''
as $function$
declare
  v_role text;
begin
  perform public.require_permission('users.roles');
  select role into v_role from public.profiles where id = p_user;
  if v_role is null then raise exception 'User not found.'; end if;
  return (
    select jsonb_object_agg(k.permission, jsonb_build_object(
             'allowed', case when v_role = 'owner' then d.by_role else coalesce(up.allowed, d.by_role) end,
             'by_role', d.by_role))
      from unnest(array['sites.publish', 'sites.domains', 'users.view', 'users.approve', 'users.create', 'users.access',
                        'users.suspend', 'users.delete', 'sessions.revoke', 'ai.manage', 'audit.view']) k(permission)
      cross join lateral (
        select exists (select 1 from public.role_permissions rp where rp.role = v_role and rp.permission = k.permission) as by_role
      ) d
      left join public.user_permissions up on up.user_id = p_user and up.permission = k.permission
  );
end $function$;

-- Switches one permission. Rights over other people need "see people", so that one is switched along:
-- on with the first of them, and taking it away takes them away too.
create or replace function public.admin_set_user_permission(p_user uuid, p_permission text, p_allowed boolean)
returns jsonb language plpgsql security definer set search_path to ''
as $function$
declare
  v_role text;
  v_people text[] := array['users.approve', 'users.create', 'users.access', 'users.suspend', 'users.delete', 'sessions.revoke', 'ai.manage'];
  v_list text[];
  v_one text;
  v_by_role boolean;
  v_now boolean;
begin
  perform public.require_permission('users.roles');
  if p_allowed is null then raise exception 'Choose on or off.' using errcode = '22023'; end if;
  if p_permission is null or not (p_permission = any (v_people || array['sites.publish', 'sites.domains', 'users.view', 'audit.view'])) then
    raise exception 'This permission can''t be changed for one person.' using errcode = '22023';
  end if;
  select role into v_role from public.profiles where id = p_user for update;
  if v_role is null then raise exception 'User not found.'; end if;
  if v_role = 'owner' then raise exception 'The Owner always has every permission.' using errcode = '22023'; end if;

  v_list := array[p_permission];
  if p_allowed and p_permission = any (v_people) then v_list := v_list || 'users.view'::text; end if;
  if not p_allowed and p_permission = 'users.view' then v_list := v_list || v_people; end if;

  foreach v_one in array v_list loop
    v_by_role := exists (select 1 from public.role_permissions rp where rp.role = v_role and rp.permission = v_one);
    v_now := coalesce((select up.allowed from public.user_permissions up where up.user_id = p_user and up.permission = v_one), v_by_role);
    if v_now is distinct from p_allowed then
      if p_allowed = v_by_role then
        delete from public.user_permissions where user_id = p_user and permission = v_one;
      else
        insert into public.user_permissions as up (user_id, permission, allowed, set_by)
        values (p_user, v_one, p_allowed, auth.uid())
        on conflict (user_id, permission) do update set allowed = excluded.allowed, set_by = excluded.set_by, set_at = now();
      end if;
      perform public.write_audit('user.permission_changed', p_user, jsonb_build_object('permission', v_one, 'allowed', p_allowed));
    end if;
  end loop;
  return public.admin_user_permissions(p_user);
end $function$;

revoke all on function public.is_admin_permission(text) from public, anon, authenticated;
revoke all on function public.is_owner() from public, anon, authenticated;
revoke all on function public.has_admin_rights(uuid) from public, anon, authenticated;
revoke all on function public.is_staff(uuid) from public, anon, authenticated;
revoke all on function public.actor_can(uuid, text) from public, anon, authenticated;
revoke all on function public.my_permissions() from public, anon;
revoke all on function public.admin_user_permissions(uuid) from public, anon;
revoke all on function public.admin_set_user_permission(uuid, text, boolean) from public, anon;
grant execute on function public.actor_can(uuid, text), public.is_admin_permission(text), public.is_owner(),
  public.has_admin_rights(uuid), public.is_staff(uuid) to service_role;
grant execute on function public.my_permissions(), public.admin_user_permissions(uuid),
  public.admin_set_user_permission(uuid, text, boolean) to authenticated, service_role;

-- ---------------------------------------------------------------- functions that named the Super Admin

CREATE OR REPLACE FUNCTION public.admin_account_check(p_actor uuid, p_op text, p_target uuid DEFAULT NULL::uuid, p_email text DEFAULT NULL::text, p_role text DEFAULT 'customer'::text, p_ai_email text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
    if p_role = 'owner' then
      raise exception 'Add the person first, then make them an Owner in User management.';
    end if;
    if coalesce(p_role, '') not in ('customer', 'super_admin', 'support_admin', 'finance_admin') then
      raise exception 'Choose a role.';
    end if;
    if p_role <> 'customer' and not public.actor_can(p_actor, 'users.roles') then
      raise exception 'Only the Owner can add another admin.' using errcode = '42501';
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
  if public.is_staff(p_target) and v_actor.role <> 'owner' then
    raise exception 'Only the Owner can change another admin''s account.' using errcode = '42501';
  end if;
  return jsonb_build_object('ok', true, 'email', v_target.email);
end $function$;

CREATE OR REPLACE FUNCTION public.admin_delete_user(p_user uuid, p_confirm_email text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_target public.profiles;
begin
  perform public.require_permission('users.delete');
  select * into v_target from public.profiles where id = p_user;
  if not found then raise exception 'User not found'; end if;
  if p_user = auth.uid() then raise exception 'You cannot delete your own account here.'; end if;
  if v_target.role = 'owner' then raise exception 'Remove the Owner role before deleting this account.'; end if;
  if public.is_staff(p_user) and not public.is_owner() then
    raise exception 'Only the Owner can change another admin''s account.' using errcode = '42501';
  end if;
  if lower(trim(coalesce(p_confirm_email, ''))) <> lower(v_target.email) then
    raise exception 'The email you typed does not match this account.';
  end if;
  perform public.write_audit('user.deleted', p_user, jsonb_build_object('email', v_target.email, 'role', v_target.role));
  delete from auth.users where id = p_user;
end $function$;

CREATE OR REPLACE FUNCTION public.admin_list_users(p_search text DEFAULT NULL::text, p_status text DEFAULT NULL::text, p_role text DEFAULT NULL::text, p_limit integer DEFAULT 25, p_offset integer DEFAULT 0, p_claude text DEFAULT NULL::text)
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
          or (p_claude = 'workspace' and (b.b_ws or b.b_role = 'owner')))
   order by (b.b_status = 'pending') desc, b.b_created desc
   limit least(greatest(coalesce(p_limit, 25), 1), 100) offset greatest(coalesce(p_offset, 0), 0);
end $function$;

CREATE OR REPLACE FUNCTION public.admin_set_ai_account(p_user uuid, p_email text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_target public.profiles;
  v_email text := nullif(lower(trim(coalesce(p_email, ''))), '');
begin
  perform public.require_permission('ai.manage');
  if v_email is not null then
    raise exception 'Admins no longer assign AI accounts: each person connects their own AI plan in the AI tab.' using errcode = '22023';
  end if;
  select * into v_target from public.profiles where id = p_user;
  if not found then raise exception 'User not found.'; end if;
  if p_user <> auth.uid() and public.is_staff(p_user) and not public.is_owner() then
    raise exception 'Only the Owner can change another admin''s account.' using errcode = '42501';
  end if;
  if v_target.assigned_ai_email is null then return; end if;
  update public.profiles set assigned_ai_email = null, updated_at = now() where id = p_user;
  perform public.write_audit('user.ai_account_released', p_user, jsonb_build_object('from', v_target.assigned_ai_email));
end $function$;

CREATE OR REPLACE FUNCTION public.admin_set_ai_paused(p_user uuid, p_paused boolean, p_reason text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_role text;
begin
  perform public.require_permission('ai.manage');
  if p_user = auth.uid() then raise exception 'You can''t pause your own AI access'; end if;
  select role into v_role from public.profiles where id = p_user;
  if v_role is null then raise exception 'User not found'; end if;
  if public.is_staff(p_user) and not public.is_owner() then
    raise exception 'Only the Owner can change another admin''s account' using errcode = '42501';
  end if;
  update public.profiles
     set ai_paused = coalesce(p_paused, false),
         ai_paused_reason = case when p_paused then nullif(left(trim(p_reason), 300), '') else null end,
         updated_at = now()
   where id = p_user;
  perform public.write_audit(case when p_paused then 'user.ai_paused' else 'user.ai_resumed' end, p_user,
                             case when p_paused and nullif(trim(p_reason), '') is not null then jsonb_build_object('reason', left(trim(p_reason), 300)) else '{}'::jsonb end);
end $function$;

CREATE OR REPLACE FUNCTION public.admin_set_model_access(p_blocked jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
    if v_role not in ('customer', 'super_admin', 'support_admin', 'finance_admin') then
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
end $function$;

CREATE OR REPLACE FUNCTION public.admin_set_role(p_user uuid, p_role text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_old text;
  v_status text;
begin
  perform public.require_permission('users.roles');
  if p_role is null or p_role not in ('owner', 'customer', 'super_admin', 'support_admin', 'finance_admin') then
    raise exception 'Unknown role %', p_role;
  end if;
  -- One role change at a time, so two Owners can't remove each other at the same moment
  perform pg_advisory_xact_lock(424243);
  perform public.require_permission('users.roles');
  select role, status into v_old, v_status from public.profiles where id = p_user for update;
  if not found then raise exception 'User not found'; end if;
  if v_old = p_role then return; end if;
  if p_role = 'owner' and v_status <> 'approved' then
    raise exception 'Approve this account before making it an Owner.';
  end if;
  if v_old = 'owner'
     and (select count(*) from public.profiles where role = 'owner' and status = 'approved' and id <> p_user) < 1 then
    raise exception 'This is the last Owner; make someone else an Owner first.';
  end if;
  -- Admin rights given to the person don't follow them into another role; what they may do with their own apps stays
  delete from public.user_permissions where user_id = p_user and public.is_admin_permission(permission);
  update public.profiles set role = p_role, updated_at = now() where id = p_user;
  perform public.write_audit('user.role_changed', p_user, jsonb_build_object('from', v_old, 'to', p_role));
end $function$;

CREATE OR REPLACE FUNCTION public.admin_set_status(p_user uuid, p_status text, p_reason text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_target public.profiles;
begin
  if p_status not in ('approved', 'rejected', 'suspended') then
    raise exception 'Unknown status %', p_status;
  end if;
  select * into v_target from public.profiles where id = p_user;
  if not found then raise exception 'User not found'; end if;
  perform pg_advisory_xact_lock(424243);

  if p_user = auth.uid() then
    raise exception 'You cannot change your own account status.' using errcode = '42501';
  end if;
  -- approving or rejecting a new sign-up vs. suspending / reactivating an existing account
  if v_target.status = 'pending' or (p_status = 'rejected') then
    perform public.require_permission('users.approve');
  else
    perform public.require_permission('users.suspend');
  end if;
  if public.is_staff(p_user) and not public.is_owner() then
    raise exception 'Only the Owner can change another admin''s account.' using errcode = '42501';
  end if;
  if v_target.role = 'owner' and p_status <> 'approved'
     and (select count(*) from public.profiles where role = 'owner' and status = 'approved' and id <> p_user) < 1 then
    raise exception 'This is the last Owner; it cannot be suspended.';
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
end $function$;

CREATE OR REPLACE FUNCTION public.admin_set_workspace_ai(p_user uuid, p_allowed boolean, p_limit integer DEFAULT NULL::integer)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_target public.profiles;
  v_old public.workspace_ai_members;
  v_had boolean;
begin
  perform public.require_permission('ai.manage');
  select * into v_target from public.profiles where id = p_user;
  if not found then raise exception 'User not found.'; end if;
  if not public.is_owner() and (p_user = auth.uid() or public.is_staff(p_user)) then
    raise exception 'Only the Owner can change whether an admin can use the workspace AI key.' using errcode = '42501';
  end if;
  if v_target.role = 'owner' then
    raise exception 'The Owner can always use the workspace AI key.' using errcode = '22023';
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
end $function$;

CREATE OR REPLACE FUNCTION public.admin_sign_out_ai_plan(p_user uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_role text;
  v_email text;
begin
  perform public.require_permission('ai.manage');
  select role into v_role from public.profiles where id = p_user;
  if v_role is null then raise exception 'User not found.'; end if;
  if p_user <> auth.uid() and public.is_staff(p_user) and not public.is_owner() then
    raise exception 'Only the Owner can change another admin''s account.' using errcode = '42501';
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

CREATE OR REPLACE FUNCTION public.admin_sign_out_user(p_user uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform public.require_permission('sessions.revoke');
  if not exists (select 1 from public.profiles where id = p_user) then raise exception 'User not found'; end if;
  if p_user <> auth.uid() and public.is_staff(p_user) and not public.is_owner() then
    raise exception 'Only the Owner can change another admin''s account.' using errcode = '42501';
  end if;
  insert into public.login_events (user_id, session_id, event, ip, user_agent)
  select p_user, s.id, 'signed_out_by_admin', host(s.ip), s.user_agent from auth.sessions s where s.user_id = p_user;
  delete from auth.sessions where user_id = p_user;
  update public.profiles set active_session_id = null, updated_at = now() where id = p_user;
  perform public.write_audit('user.signed_out', p_user, '{}'::jsonb);
end $function$;

CREATE OR REPLACE FUNCTION public.admin_workspace_ai_status()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
                 where p.role <> 'owner'),
    'builds_month', (select coalesce(sum(builds), 0) from public.workspace_ai_usage where month = v_month),
    'at_limit', (select count(*) from public.workspace_ai_members m
                   join public.profiles p on p.id = m.user_id and p.role <> 'owner'
                   join public.workspace_ai_usage u on u.user_id = m.user_id and u.month = v_month
                  where m.monthly_limit is not null and u.builds >= m.monthly_limit)
  );
  -- Only the Owner gets the encrypted key (the app server checks that it can read it)
  if v_found and public.has_permission('settings.manage') then
    v_result := v_result || jsonb_build_object('ciphertext', v_key.ciphertext);
  end if;
  return v_result;
end $function$;

CREATE OR REPLACE FUNCTION public.handle_new_user()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_first boolean;
begin
  perform pg_advisory_xact_lock(424242);
  v_first := not exists (select 1 from public.profiles);
  insert into public.profiles (id, email, full_name, role, status, email_verified, terms_accepted_at, approved_at)
  values (
    new.id,
    new.email,
    nullif(trim(coalesce(new.raw_user_meta_data ->> 'full_name', new.raw_user_meta_data ->> 'name', '')), ''),
    case when v_first then 'owner' else 'customer' end,
    case when v_first then 'approved' else 'pending' end,
    new.email_confirmed_at is not null,
    case when new.raw_user_meta_data ? 'terms_accepted_at' then now() else null end,
    case when v_first then now() else null end
  );
  return new;
end $function$;

CREATE OR REPLACE FUNCTION public.my_ai_access()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
                        when p.role = 'owner' then '[]'::jsonb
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

CREATE OR REPLACE FUNCTION public.session_state()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(
    (select jsonb_build_object(
        'status', p.status,
        'role', p.role,
        'admin', public.has_admin_rights(p.id),
        'must_change_password', p.must_change_password,
        'active', p.active_session_id is not null
                  and p.active_session_id = nullif(auth.jwt() ->> 'session_id', '')::uuid
                  and exists (select 1 from auth.sessions s where s.id = p.active_session_id)
      )
      from public.profiles p where p.id = auth.uid()),
    jsonb_build_object('status', 'missing', 'role', null, 'active', false)
  );
$function$;

CREATE OR REPLACE FUNCTION public.use_workspace_ai(p_count boolean DEFAULT true)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
  if not v_is_member and v_profile.role <> 'owner' then
    return jsonb_build_object('ok', false, 'reason', 'not_allowed');
  end if;
  v_limit := case when v_profile.role = 'owner' then null else v_member.monthly_limit end;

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
end $function$;

CREATE OR REPLACE FUNCTION public.workspace_ai_for(p_user uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object(
    'connected', exists (select 1 from public.workspace_ai_key k where k.id),
    'allowed', p.role = 'owner' or m.user_id is not null,
    'assigned', m.user_id is not null,
    'limit', case when p.role = 'owner' then null else m.monthly_limit end,
    'used', coalesce(u.builds, 0),
    'last_build_at', u.last_build_at
  )
  from public.profiles p
  left join public.workspace_ai_members m on m.user_id = p.id
  left join public.workspace_ai_usage u
    on u.user_id = p.id and u.month = (date_trunc('month', now() at time zone 'utc'))::date
  where p.id = p_user;
$function$;

-- ---------------------------------------------------------------- the first Owner

with first_owner as (
  update public.profiles
     set role = 'owner', updated_at = now()
   where id = (select id from public.profiles where role = 'super_admin' and status = 'approved' order by created_at, id limit 1)
     and not exists (select 1 from public.profiles where role = 'owner')
  returning id, email
)
insert into public.audit_logs (actor_id, actor_email, action, target_user_id, target_email, details)
select null, null, 'user.role_changed', id, email, jsonb_build_object('from', 'super_admin', 'to', 'owner', 'reason', 'The Owner role was added')
  from first_owner;

-- ---------------------------------------------------------------- self-check

do $check$
declare
  v_owner uuid;
  v_person uuid;
  v_got jsonb;
  v_call text;
begin
  if not exists (select 1 from public.profiles) then return; end if;
  select id into v_owner from public.profiles where role = 'owner' and status = 'approved' order by created_at limit 1;
  if v_owner is null then raise exception 'Self-check: there is no Owner.'; end if;
  if exists (select 1 from public.profiles p where p.role <> 'owner'
              and (public.actor_can(p.id, 'settings.manage') or public.actor_can(p.id, 'users.roles'))) then
    raise exception 'Self-check: someone besides the Owner has the Owner''s rights.';
  end if;
  if exists (select 1 from public.role_permissions where role = 'super_admin' and public.is_admin_permission(permission)) then
    raise exception 'Self-check: the Super Admin role still has admin rights.';
  end if;
  if has_function_privilege('authenticated', 'public.actor_can(uuid, text)', 'execute')
     or has_function_privilege('anon', 'public.admin_set_user_permission(uuid, text, boolean)', 'execute')
     or has_table_privilege('authenticated', 'public.user_permissions', 'select') then
    raise exception 'Self-check: something is open that should be closed.';
  end if;

  -- Try it as real people, then undo everything the try-out did
  select id into v_person from public.profiles where role <> 'owner' and status = 'approved' order by (role = 'super_admin') desc, created_at limit 1;
  if v_person is null then return; end if;
  begin
    perform set_config('request.jwt.claim.sub', v_owner::text, true);
    perform set_config('request.jwt.claims', jsonb_build_object('sub', v_owner, 'role', 'authenticated')::text, true);
    if auth.uid() is distinct from v_owner then raise exception 'Self-check: could not act as the Owner.'; end if;
    perform public.admin_stats();
    perform public.admin_list_users();
    perform public.admin_audit_log();
    perform public.admin_workspace_ai_status();
    perform public.admin_set_role(v_person, 'super_admin');
    begin
      perform public.admin_set_role(v_owner, 'customer');
      if not exists (select 1 from public.profiles where role = 'owner' and status = 'approved') then
        raise exception 'Self-check: the last Owner could be removed.' using errcode = 'ZZ001';
      end if;
      raise exception 'undo' using errcode = 'ZZ002';
    exception when raise_exception or sqlstate 'ZZ002' then null;
    end;

    perform set_config('request.jwt.claim.sub', v_person::text, true);
    perform set_config('request.jwt.claims', jsonb_build_object('sub', v_person, 'role', 'authenticated')::text, true);
    if not public.has_permission('sites.publish') then raise exception 'Self-check: a Super Admin can''t publish.' using errcode = 'ZZ001'; end if;
    if (public.session_state() ->> 'admin')::boolean then raise exception 'Self-check: a Super Admin can open the admin panel.' using errcode = 'ZZ001'; end if;
    foreach v_call in array array[
      'select public.admin_stats()', 'select * from public.admin_list_users()', 'select * from public.admin_audit_log()',
      'select public.admin_set_settings(true)', 'select public.admin_workspace_ai_status()',
      format('select public.admin_set_role(%L, ''owner'')', v_person),
      format('select public.admin_set_user_permission(%L, ''users.view'', true)', v_person),
      format('select * from public.admin_login_history(%L)', v_owner),
      format('select public.admin_sign_out_user(%L)', v_owner)] loop
      begin
        execute v_call;
        raise exception 'Self-check: a Super Admin could run: %', v_call using errcode = 'ZZ001';
      exception when insufficient_privilege then null;
      end;
    end loop;

    perform set_config('request.jwt.claim.sub', v_owner::text, true);
    perform set_config('request.jwt.claims', jsonb_build_object('sub', v_owner, 'role', 'authenticated')::text, true);
    v_got := public.admin_set_user_permission(v_person, 'users.approve', true);
    if not (v_got #>> '{users.view,allowed}')::boolean or not public.actor_can(v_person, 'users.approve') or not public.has_admin_rights(v_person) then
      raise exception 'Self-check: a permission could not be given.' using errcode = 'ZZ001';
    end if;
    perform public.admin_set_user_permission(v_person, 'users.view', false);
    if public.has_admin_rights(v_person) or exists (select 1 from public.user_permissions where user_id = v_person and public.is_admin_permission(permission)) then
      raise exception 'Self-check: a permission could not be taken away.' using errcode = 'ZZ001';
    end if;
    perform public.admin_set_user_permission(v_person, 'sites.publish', false);
    if public.actor_can(v_person, 'sites.publish') then raise exception 'Self-check: publishing could not be switched off.' using errcode = 'ZZ001'; end if;

    raise exception 'undo' using errcode = 'ZZ002';
  exception when sqlstate 'ZZ002' then null;
  end;
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claims', '', true);
end $check$;
