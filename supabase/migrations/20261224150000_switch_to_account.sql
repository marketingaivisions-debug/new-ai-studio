-- "Switch to account": a Super Admin works inside a customer's account with full access, to fix a problem.
-- It replaces the view-only guest visit (20261224100000_guest_visits.sql).
--
-- The admin gets a sign-in of their own to the customer's account (made by the lumen-admin function), so every
-- page works as it does for the customer. That sign-in only counts while its visit is open:
--   - the customer's own device stays signed in: this is never the account's "one active device";
--   - it stops at once when the visit is left, runs out (55 minutes, the admin can add time), or the admin
--     signs out, signs in elsewhere or loses the role;
--   - only customer accounts that are approved can be opened, one at a time per admin.
--
-- The audit log keeps the admin's own name for everything, never the customer's:
--   guest.started / guest.extended / guest.ended
--   guest.opened_project   the first time each project is opened in a visit
--   guest.changed          every change: projects, name and site details are caught here by the database itself,
--                          in the same transaction; what the server functions do for the admin they write with
--                          visit_log before doing it.

alter table public.guest_visits add column if not exists customer_session uuid;
create unique index if not exists guest_visits_customer_session on public.guest_visits (customer_session) where customer_session is not null;
alter table public.guest_visits drop constraint if exists guest_visits_reason_check;
alter table public.guest_visits add constraint guest_visits_reason_check check (char_length(reason) <= 300);

-- Ends a visit, its sign-in included, and records it
create or replace function public.guest_close(p_visit uuid, p_why text)
returns void language plpgsql security definer set search_path = '' as $$
declare v public.guest_visits;
begin
  update public.guest_visits
     set ended_at = case when p_why = 'time_limit' then expires_at else now() end, end_reason = p_why
   where id = p_visit and ended_at is null
  returning * into v;
  if not found then return; end if;
  delete from auth.sessions where id = v.customer_session and user_id = v.customer_id;
  insert into public.audit_logs (actor_id, actor_email, action, target_user_id, target_email, details)
  values (v.admin_id, v.admin_email, 'guest.ended', v.customer_id, v.customer_email,
          jsonb_build_object('visit', v.id, 'ended', p_why, 'started_at', v.started_at, 'ended_at', v.ended_at,
                             'projects', cardinality(v.opened_projects)));
end $$;

-- The view-only visits end here, and what only they used goes
do $$ begin
  perform public.guest_close(id, 'access_removed') from public.guest_visits where ended_at is null;
end $$;
drop policy if exists "guest reads project thumbs" on storage.objects;
drop function if exists public.guest_sees_folder(text);
drop function if exists public.guest_project(uuid, uuid);
drop function if exists public.guest_account(uuid);
drop function if exists public.guest_end(uuid);
drop function if exists public.guest_current();
drop function if exists public.guest_start(uuid, text);
drop function if exists public.guest_visit_json(public.guest_visits);
drop function if exists public.guest_need_visit(uuid);
drop function if exists public.guest_open_visit();

-- Why a visit is over, or null while it is good. The one place that decides it.
create or replace function public.guest_over(v public.guest_visits)
returns text language sql stable security definer set search_path = '' as $$
  select case
    when v.ended_at is not null then v.end_reason
    when v.expires_at <= now() then 'time_limit'
    when not exists (select 1 from public.profiles p join public.role_permissions rp on rp.role = p.role and rp.permission = 'users.guest'
                      where p.id = v.admin_id and p.status = 'approved')
      or not exists (select 1 from public.profiles c where c.id = v.customer_id and c.role = 'customer' and c.status = 'approved')
      or not exists (select 1 from auth.sessions s where s.id = v.customer_session and s.user_id = v.customer_id) then 'access_removed'
    when not exists (select 1 from public.profiles p join auth.sessions s on s.id = p.active_session_id
                      where p.id = v.admin_id and p.active_session_id = v.session_id) then 'signed_out'
  end;
$$;

-- The open visit a sign-in belongs to, or null (every normal sign-in)
create or replace function public.guest_visit_of(p_session uuid)
returns public.guest_visits language sql stable security definer set search_path = '' as $$
  select v from public.guest_visits v
   where v.customer_session = p_session and v.ended_at is null and public.guest_over(v) is null;
$$;

create or replace function public.guest_sweep()
returns integer language plpgsql security definer set search_path = '' as $$
declare r record; n integer := 0;
begin
  for r in select v.id, public.guest_over(v) as why from public.guest_visits v where v.ended_at is null loop
    if r.why is not null then
      perform public.guest_close(r.id, r.why);
      n := n + 1;
    end if;
  end loop;
  return n;
end $$;

-- ---------------------------------------------------------------- starting (only for the lumen-admin function)

-- May this admin, from this sign-in, open this account? Answers the account's email.
create or replace function public.guest_check(p_actor uuid, p_session uuid, p_user uuid)
returns text language plpgsql stable security definer set search_path = '' as $$
declare v_target public.profiles;
begin
  if not exists (select 1 from public.profiles p join public.role_permissions rp on rp.role = p.role and rp.permission = 'users.guest'
                  where p.id = p_actor and p.status = 'approved' and p.active_session_id = p_session) then
    raise exception 'Only a Super Admin can switch to an account.' using errcode = '42501';
  end if;
  select * into v_target from public.profiles where id = p_user;
  if not found then raise exception 'User not found'; end if;
  if v_target.role <> 'customer' then raise exception 'Only customer accounts can be opened this way.' using errcode = '42501'; end if;
  if v_target.status <> 'approved' then raise exception 'This account is not approved. Approve or reactivate it first.'; end if;
  if not v_target.email_verified then raise exception 'This account''s email is not verified yet. Mark it as verified first.'; end if;
  return v_target.email;
end $$;

-- Opens the visit for a sign-in just made. Until this is done that sign-in can do nothing.
create or replace function public.guest_begin(p_actor uuid, p_session uuid, p_user uuid, p_customer_session uuid, p_reason text default '')
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v public.guest_visits; v_email text;
begin
  -- Two quick clicks wait for each other here
  perform 1 from public.profiles where id = p_actor for update;
  v_email := public.guest_check(p_actor, p_session, p_user);
  if not exists (select 1 from auth.sessions where id = p_customer_session and user_id = p_user)
     or exists (select 1 from public.profiles where id = p_user and active_session_id = p_customer_session) then
    raise exception 'The account could not be opened. Try again.';
  end if;
  perform public.guest_sweep();
  perform public.guest_close(o.id, 'new_visit') from public.guest_visits o where o.admin_id = p_actor and o.ended_at is null;
  insert into public.guest_visits (admin_id, admin_email, session_id, customer_id, customer_email, customer_session, reason, expires_at)
  values (p_actor, (select email from public.profiles where id = p_actor), p_session, p_user, v_email, p_customer_session,
          left(trim(coalesce(p_reason, '')), 300), now() + interval '55 minutes')
  returning * into v;
  insert into public.audit_logs (actor_id, actor_email, action, target_user_id, target_email, details)
  values (v.admin_id, v.admin_email, 'guest.started', v.customer_id, v.customer_email,
          jsonb_strip_nulls(jsonb_build_object('visit', v.id, 'access', 'full', 'reason', nullif(v.reason, ''), 'expires_at', v.expires_at)));
  return jsonb_build_object('id', v.id, 'email', v.customer_email, 'expires_at', v.expires_at,
                            'name', (select full_name from public.profiles where id = p_user));
end $$;

-- ---------------------------------------------------------------- during a visit

-- 55 more minutes from now
create or replace function public.guest_extend()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v public.guest_visits;
begin
  v := public.guest_visit_of(nullif(auth.jwt() ->> 'session_id', '')::uuid);
  if v.id is null then raise exception 'This visit has ended. Switch to the account again from User management.' using errcode = '42501'; end if;
  update public.guest_visits set expires_at = now() + interval '55 minutes' where id = v.id returning * into v;
  insert into public.audit_logs (actor_id, actor_email, action, target_user_id, target_email, details)
  values (v.admin_id, v.admin_email, 'guest.extended', v.customer_id, v.customer_email, jsonb_build_object('visit', v.id, 'expires_at', v.expires_at));
  return jsonb_build_object('id', v.id, 'expires_at', v.expires_at);
end $$;

-- Back to the admin's own account. Works for a visit that just ran out too.
create or replace function public.guest_leave()
returns void language plpgsql security definer set search_path = '' as $$
declare r record;
begin
  for r in select v.id, public.guest_over(v) as why from public.guest_visits v
            where v.customer_session = nullif(auth.jwt() ->> 'session_id', '')::uuid and v.customer_id = auth.uid() and v.ended_at is null loop
    perform public.guest_close(r.id, coalesce(r.why, 'left'));
  end loop;
end $$;

-- Records something done in a visit. For the lumen-cloud and lumen-app functions: answers false for a normal
-- sign-in, and raises when the sign-in is from a visit that is over.
create or replace function public.guest_log(p_session uuid, p_what text, p_details jsonb default '{}')
returns boolean language plpgsql security definer set search_path = '' as $$
declare v public.guest_visits;
begin
  if not exists (select 1 from public.guest_visits where customer_session = p_session) then return false; end if;
  v := public.guest_visit_of(p_session);
  if v.id is null then raise exception 'This visit has ended.' using errcode = '42501'; end if;
  if p_what is not null then
    insert into public.audit_logs (actor_id, actor_email, action, target_user_id, target_email, details)
    values (v.admin_id, v.admin_email, 'guest.changed', v.customer_id, v.customer_email,
            jsonb_strip_nulls(jsonb_build_object(
              'site', (select s.name from public.sites s where s.id::text = p_details ->> 'site_id' and s.owner_id = v.customer_id),
              'app', (select b.name from public.app_backends b where b.id::text = p_details ->> 'app_id' and b.owner_id = v.customer_id))
              || coalesce(p_details, '{}'::jsonb)) || jsonb_build_object('visit', v.id, 'what', left(p_what, 60)));
  end if;
  return true;
end $$;

-- Changes made straight in the database
create or replace function public.guest_watch()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_sid uuid := nullif(auth.jwt() ->> 'session_id', '')::uuid;
  v public.guest_visits;
  n jsonb; o jsonb; v_what text[] := '{}'; w text;
begin
  if v_sid is null or not exists (select 1 from public.guest_visits where customer_session = v_sid) then return null; end if;
  -- Never a change without its entry
  v := public.guest_visit_of(v_sid);
  if v.id is null then raise exception 'This visit has ended.' using errcode = '42501'; end if;

  if tg_table_name = 'projects' then
    n := case when tg_op <> 'DELETE' then to_jsonb(new) - 'files' - 'chat' end;
    o := case when tg_op <> 'INSERT' then to_jsonb(old) - 'files' - 'chat' end;
    if tg_op = 'INSERT' then v_what := array['project_created'];
    elsif tg_op = 'DELETE' then v_what := array['project_deleted'];
    else
      if n ->> 'last_opened_at' is distinct from o ->> 'last_opened_at' then
        update public.guest_visits set opened_projects = opened_projects || old.id where id = v.id and not (old.id = any (opened_projects));
        if found then
          insert into public.audit_logs (actor_id, actor_email, action, target_user_id, target_email, details)
          values (v.admin_id, v.admin_email, 'guest.opened_project', v.customer_id, v.customer_email,
                  jsonb_build_object('visit', v.id, 'project_id', old.id, 'project', old.name));
        end if;
      end if;
      if new.files is distinct from old.files then v_what := v_what || 'project_saved'::text; end if;
      if new.name is distinct from old.name then v_what := v_what || 'project_renamed'::text; end if;
      if new.pinned is distinct from old.pinned then v_what := v_what || 'project_pinned'::text; end if;
      if new.site_id is distinct from old.site_id or new.backend_id is distinct from old.backend_id then v_what := v_what || 'project_linked'::text; end if;
      -- Saving the chat after a message is part of the work; emptying it is a change of its own
      if jsonb_array_length(coalesce(old.chat, '[]')) > 0 and jsonb_array_length(coalesce(new.chat, '[]')) = 0 then v_what := v_what || 'project_chat_cleared'::text; end if;
    end if;
    foreach w in array v_what loop
      perform public.guest_log(v_sid, w, jsonb_build_object('project_id', coalesce(n, o) ->> 'id', 'project', coalesce(n, o) ->> 'name',
        'was', case when w = 'project_renamed' then o ->> 'name' end, 'files', case when w in ('project_saved', 'project_created') then (n ->> 'file_count')::int end));
    end loop;
  elsif tg_table_name = 'sites' then
    perform public.guest_log(v_sid, 'site_details', jsonb_build_object('site_id', new.id, 'site', new.name));
  elsif tg_table_name = 'profiles' then
    perform public.guest_log(v_sid, 'account_name', jsonb_build_object('was', old.full_name, 'now', new.full_name));
  end if;
  return null;
end $$;
drop trigger if exists guest_watch on public.projects;
create trigger guest_watch after insert or update or delete on public.projects for each row execute function public.guest_watch();
drop trigger if exists guest_watch on public.sites;
create trigger guest_watch after update on public.sites for each row execute function public.guest_watch();
drop trigger if exists guest_watch on public.profiles;
create trigger guest_watch after update of full_name on public.profiles for each row when (old.full_name is distinct from new.full_name) execute function public.guest_watch();

-- ---------------------------------------------------------------- the sign-in rules learn about visits

create or replace function public.can_use_app()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.profiles p
    where p.id = auth.uid() and p.status = 'approved'
      and p.active_session_id is not null
      and p.active_session_id = nullif(auth.jwt() ->> 'session_id', '')::uuid
  ) or coalesce((public.guest_visit_of(nullif(auth.jwt() ->> 'session_id', '')::uuid)).customer_id = auth.uid(), false);
$$;

create or replace function public.session_state()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_sid uuid := nullif(auth.jwt() ->> 'session_id', '')::uuid;
  v public.guest_visits;
  p public.profiles;
begin
  select * into p from public.profiles where id = auth.uid();
  if not found then return jsonb_build_object('status', 'missing', 'role', null, 'active', false); end if;
  if p.active_session_id = v_sid and exists (select 1 from auth.sessions s where s.id = v_sid) then
    return jsonb_build_object('status', p.status, 'role', p.role, 'must_change_password', p.must_change_password, 'active', true);
  end if;
  v := public.guest_visit_of(v_sid);
  if v.id is not null and v.customer_id = p.id then
    -- A temporary password is the customer's to change, not the admin's
    return jsonb_build_object('status', p.status, 'role', p.role, 'must_change_password', false, 'active', true,
                              'visit', jsonb_build_object('id', v.id, 'admin_id', v.admin_id, 'expires_at', v.expires_at));
  end if;
  return jsonb_build_object('status', p.status, 'role', p.role, 'must_change_password', p.must_change_password, 'active', false);
end $$;

-- A visit's sign-in never becomes, or ends, the customer's own device
create or replace function public.end_session()
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_sid uuid := nullif(auth.jwt() ->> 'session_id', '')::uuid;
begin
  if v_uid is null then return; end if;
  if exists (select 1 from public.guest_visits where customer_session = v_sid) then
    perform public.guest_leave();
    return;
  end if;
  insert into public.login_events (user_id, session_id, event, ip, user_agent)
  select v_uid, v_sid, 'logout', host(s.ip), s.user_agent from auth.sessions s where s.id = v_sid;
  update public.profiles set active_session_id = null, updated_at = now()
   where id = v_uid and active_session_id = v_sid;
end $$;

-- claim_session: as it was, with two additions marked "visit"
create or replace function public.claim_session(p_force boolean default false)
returns jsonb language plpgsql security definer set search_path = '' as $function$
declare
  v_uid uuid := auth.uid();
  v_sid uuid := nullif(auth.jwt() ->> 'session_id', '')::uuid;
  v_profile public.profiles;
  v_cur record;
  v_other record;
  v_signin_ip inet;
  v_takeover boolean := false;
begin
  if v_uid is null or v_sid is null then
    return jsonb_build_object('status', 'signed_out');
  end if;
  -- visit: an admin's sign-in to this account is never the customer's device
  if exists (select 1 from public.guest_visits where customer_session = v_sid) then
    return jsonb_build_object('status', 'signed_out');
  end if;

  -- Locked so two sign-ins at the same moment can't both become the account's device
  select * into v_profile from public.profiles where id = v_uid for update;
  if not found then
    return jsonb_build_object('status', 'missing');
  end if;

  select s.ip, host(s.ip) as ip_text, s.user_agent into v_cur
    from auth.sessions s where s.id = v_sid and s.user_id = v_uid;
  if not found then
    -- This sign-in was already ended (for example from another tab): sign in again
    return jsonb_build_object('status', 'signed_out');
  end if;

  if v_profile.status <> 'approved' then
    insert into public.login_events (user_id, session_id, event, ip, user_agent)
    values (v_uid, v_sid, 'blocked_' || v_profile.status, v_cur.ip_text, v_cur.user_agent);
    return jsonb_build_object('status', v_profile.status, 'reason', v_profile.status_reason);
  end if;

  -- The account's device is the session that last finished signing in. Any other session never
  -- got past this check (a cancelled or unfinished sign-in), so it was never let in: a leftover.
  if v_profile.active_session_id is not null and v_profile.active_session_id <> v_sid then
    select s.id, s.ip, host(s.ip) as ip_text, s.user_agent, s.created_at,
           greatest(s.created_at, s.updated_at, s.refreshed_at at time zone 'utc') as last_active
      into v_other
      from auth.sessions s
     where s.id = v_profile.active_session_id and s.user_id = v_uid
       and (s.not_after is null or s.not_after > now());
    v_takeover := found;
  end if;

  -- Ask first only when that device is really in use somewhere else:
  --   active in the last hour (an open app renews its sign-in about once an hour), and
  --   on another network than this sign-in, both where it is now and where it signed in
  --   (the same network is this computer or place: another browser, or this browser's
  --   own earlier sign-in).
  if v_takeover and not p_force then
    if v_other.last_active > now() - interval '65 minutes' then
      begin
        select nullif(e.ip, '')::inet into v_signin_ip
          from public.login_events e
         where e.user_id = v_uid and e.session_id = v_other.id and e.event = 'login'
         order by e.created_at desc
         limit 1;
      exception when others then
        v_signin_ip := null;
      end;
      if not public.same_network(v_cur.ip, v_other.ip) and not public.same_network(v_cur.ip, v_signin_ip) then
        return jsonb_build_object(
          'status', 'conflict',
          'device', v_other.user_agent,
          'ip', v_other.ip_text,
          'signed_in_at', v_other.created_at,
          'last_active', v_other.last_active
        );
      end if;
    end if;
  end if;

  if v_takeover then
    insert into public.login_events (user_id, session_id, event, ip, user_agent)
    values (v_uid, v_other.id, 'signed_out_by_other_device', v_other.ip_text, v_other.user_agent);
  end if;

  -- One sign-in per account: end every other session (the replaced device and any leftovers)
  -- visit: except an open visit's, so the customer signing in doesn't throw the admin out mid-fix
  delete from auth.sessions s where s.user_id = v_uid and s.id <> v_sid
     and not exists (select 1 from public.guest_visits g where g.customer_session = s.id and g.ended_at is null);

  if v_takeover then
    insert into public.login_events (user_id, session_id, event, ip, user_agent)
    values (v_uid, v_sid, 'replaced_other_device', v_cur.ip_text, v_cur.user_agent);
  end if;

  update public.profiles
     set active_session_id = v_sid, last_login_at = now(), updated_at = now()
   where id = v_uid;

  insert into public.login_events (user_id, session_id, event, ip, user_agent)
  values (v_uid, v_sid, 'login', v_cur.ip_text, v_cur.user_agent);

  return jsonb_build_object('status', 'ok', 'role', v_profile.role,
                            'must_change_password', v_profile.must_change_password);
end $function$;

-- The customer's own device list names the visit for what it is
create or replace function public.my_sessions()
returns table(id uuid, user_agent text, ip text, signed_in_at timestamptz, last_active timestamptz, is_current boolean)
language sql stable security definer set search_path = '' as $$
  select s.id, case when g.id is null then s.user_agent else 'AI Studio support' end, case when g.id is null then host(s.ip) end, s.created_at,
         greatest(s.created_at, s.updated_at, s.refreshed_at at time zone 'utc'),
         s.id = nullif(auth.jwt() ->> 'session_id', '')::uuid
    from auth.sessions s left join public.guest_visits g on g.customer_session = s.id
   where s.user_id = auth.uid() and (s.not_after is null or s.not_after > now())
   order by 5 desc;
$$;

revoke all on function public.guest_over(public.guest_visits) from public, anon, authenticated;
revoke all on function public.guest_visit_of(uuid) from public, anon, authenticated;
revoke all on function public.guest_close(uuid, text) from public, anon, authenticated;
revoke all on function public.guest_sweep() from public, anon, authenticated;
revoke all on function public.guest_watch() from public, anon, authenticated;
revoke all on function public.guest_check(uuid, uuid, uuid) from public, anon, authenticated;
revoke all on function public.guest_begin(uuid, uuid, uuid, uuid, text) from public, anon, authenticated;
revoke all on function public.guest_log(uuid, text, jsonb) from public, anon, authenticated;
revoke all on function public.guest_extend() from public, anon;
revoke all on function public.guest_leave() from public, anon;
grant execute on function public.guest_check(uuid, uuid, uuid) to service_role;
grant execute on function public.guest_begin(uuid, uuid, uuid, uuid, text) to service_role;
grant execute on function public.guest_log(uuid, text, jsonb) to service_role;
grant execute on function public.guest_extend() to authenticated;
grant execute on function public.guest_leave() to authenticated;
