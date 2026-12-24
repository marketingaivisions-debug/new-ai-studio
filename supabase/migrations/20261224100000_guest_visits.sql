-- Guest visits: a Super Admin opens a customer's account as a guest, to check a problem.
--
-- The admin keeps their own sign-in the whole time. Nothing signs in as the customer, so the customer isn't
-- signed out, and nothing can be done in their name. A visit only reads: there is no function here that
-- changes anything of the customer's.
--
-- A visit belongs to one admin, one customer and one sign-in of that admin, and lasts at most an hour.
-- Each read checks all of that again, so a visit stops working the moment it ends, runs out, or the admin
-- signs out or loses the role.
--
-- The audit log gets, in the same transaction as the thing itself:
--   guest.started         who, whose account, the reason, and when it will run out
--   guest.opened_project  the first time each project is opened in a visit
--   guest.ended           when it ended and how (left, time_limit, signed_out, new_visit, access_removed)
-- A job closes visits nobody left properly (a closed tab) every minute, so an end is always recorded.
--
-- Nothing existing is changed or removed: one new table, new functions, one new permission, one new rule
-- for reading project pictures.

create table if not exists public.guest_visits (
  id uuid primary key default gen_random_uuid(),
  admin_id uuid references auth.users(id) on delete set null,
  admin_email text not null,
  session_id uuid not null,
  customer_id uuid references auth.users(id) on delete set null,
  customer_email text not null,
  reason text not null check (char_length(reason) between 3 and 300),
  started_at timestamptz not null default now(),
  expires_at timestamptz not null,
  ended_at timestamptz,
  end_reason text check (end_reason in ('left', 'time_limit', 'signed_out', 'new_visit', 'access_removed')),
  opened_projects uuid[] not null default '{}',
  check ((ended_at is null) = (end_reason is null))
);
-- One open visit per admin
create unique index if not exists guest_visits_one_open on public.guest_visits (admin_id) where ended_at is null;
create index if not exists guest_visits_customer on public.guest_visits (customer_id, started_at desc);

-- Only the functions below touch it
alter table public.guest_visits enable row level security;
revoke all on public.guest_visits from public, anon, authenticated;

insert into public.role_permissions (role, permission) values ('super_admin', 'users.guest') on conflict do nothing;

-- Ends one visit and records it. Emails come from the visit, so the entry is complete even when an account is gone.
create or replace function public.guest_close(p_visit uuid, p_why text)
returns void language plpgsql security definer set search_path = '' as $$
declare v public.guest_visits;
begin
  update public.guest_visits
     set ended_at = case when p_why = 'time_limit' then expires_at else now() end, end_reason = p_why
   where id = p_visit and ended_at is null
  returning * into v;
  if not found then return; end if;
  insert into public.audit_logs (actor_id, actor_email, action, target_user_id, target_email, details)
  values (v.admin_id, v.admin_email, 'guest.ended', v.customer_id, v.customer_email,
          jsonb_build_object('visit', v.id, 'ended', p_why, 'started_at', v.started_at, 'ended_at', v.ended_at,
                             'projects', cardinality(v.opened_projects)));
end $$;

-- Closes every visit that is over but was never left
create or replace function public.guest_sweep()
returns integer language plpgsql security definer set search_path = '' as $$
declare r record; n integer := 0;
begin
  for r in
    select v.id,
           case
             when v.expires_at <= now() then 'time_limit'
             when p.id is null or p.status <> 'approved' or v.customer_id is null or c.role is distinct from 'customer'
                  or not exists (select 1 from public.role_permissions rp where rp.role = p.role and rp.permission = 'users.guest')
               then 'access_removed'
             when p.active_session_id is distinct from v.session_id
                  or not exists (select 1 from auth.sessions s where s.id = v.session_id)
               then 'signed_out'
           end as why
      from public.guest_visits v
      left join public.profiles p on p.id = v.admin_id
      left join public.profiles c on c.id = v.customer_id
     where v.ended_at is null
  loop
    if r.why is not null then
      perform public.guest_close(r.id, r.why);
      n := n + 1;
    end if;
  end loop;
  return n;
end $$;

-- The caller's open visit, or null. The one place that decides whether a visit is good.
create or replace function public.guest_open_visit()
returns public.guest_visits language sql stable security definer set search_path = '' as $$
  select v from public.guest_visits v
    join public.profiles c on c.id = v.customer_id and c.role = 'customer'
   where v.admin_id = auth.uid() and v.ended_at is null and v.expires_at > now()
     and v.session_id = nullif(auth.jwt() ->> 'session_id', '')::uuid
     and public.can_use_app() and public.has_permission('users.guest');
$$;

create or replace function public.guest_need_visit(p_visit uuid)
returns public.guest_visits language plpgsql stable security definer set search_path = '' as $$
declare v public.guest_visits;
begin
  v := public.guest_open_visit();
  if v.id is null or v.id is distinct from p_visit then
    raise exception 'This guest visit has ended. Open the account again from User management.' using errcode = '42501';
  end if;
  return v;
end $$;

create or replace function public.guest_visit_json(v public.guest_visits)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', v.id, 'customer_id', v.customer_id, 'email', v.customer_email,
    'full_name', (select full_name from public.profiles where id = v.customer_id),
    'reason', v.reason, 'started_at', v.started_at, 'expires_at', v.expires_at, 'server_now', now());
$$;

create or replace function public.guest_start(p_user uuid, p_reason text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_reason text := trim(coalesce(p_reason, ''));
  v_target public.profiles;
  v public.guest_visits;
begin
  perform public.require_permission('users.guest');
  if not public.can_use_app() then
    raise exception 'Sign in again to open an account as a guest.' using errcode = '42501';
  end if;
  if char_length(v_reason) not between 3 and 300 then
    raise exception 'Write a short reason for the visit (3 to 300 characters).' using errcode = '22023';
  end if;
  select * into v_target from public.profiles where id = p_user;
  if not found then raise exception 'User not found'; end if;
  if v_target.role <> 'customer' then
    raise exception 'Only customer accounts can be opened as a guest.' using errcode = '42501';
  end if;

  -- Two quick clicks must not both open one: they wait for each other here
  perform 1 from public.profiles where id = auth.uid() for update;
  perform public.guest_sweep();
  perform public.guest_close(o.id, 'new_visit') from public.guest_visits o where o.admin_id = auth.uid() and o.ended_at is null;

  insert into public.guest_visits (admin_id, admin_email, session_id, customer_id, customer_email, reason, expires_at)
  values (auth.uid(), (select email from public.profiles where id = auth.uid()),
          (auth.jwt() ->> 'session_id')::uuid, v_target.id, v_target.email, v_reason, now() + interval '60 minutes')
  returning * into v;
  perform public.write_audit('guest.started', v_target.id,
    jsonb_build_object('visit', v.id, 'reason', v_reason, 'expires_at', v.expires_at));
  return public.guest_visit_json(v);
end $$;

-- The open visit of this sign-in, or null
create or replace function public.guest_current()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v public.guest_visits;
begin
  v := public.guest_open_visit();
  if v.id is null then return null; end if;
  return public.guest_visit_json(v);
end $$;

-- Leaving works for one's own visit even when it has just run out
create or replace function public.guest_end(p_visit uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_expires timestamptz;
begin
  select expires_at into v_expires from public.guest_visits where id = p_visit and admin_id = auth.uid();
  if not found then return; end if;
  perform public.guest_close(p_visit, case when v_expires <= now() then 'time_limit' else 'left' end);
end $$;

-- What the customer sees on their own pages: projects, sites, trial, AI and sign-ins. No keys, no key hints.
create or replace function public.guest_account(p_visit uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v public.guest_visits;
begin
  v := public.guest_need_visit(p_visit);
  return jsonb_build_object(
    'profile', (select jsonb_build_object('id', p.id, 'email', p.email, 'full_name', p.full_name, 'role', p.role,
        'status', p.status, 'status_reason', p.status_reason, 'email_verified', p.email_verified,
        'must_change_password', p.must_change_password, 'created_at', p.created_at, 'last_login_at', p.last_login_at,
        'ai_paused', p.ai_paused, 'ai_paused_reason', p.ai_paused_reason,
        'ai', (select jsonb_build_object('state', c.state, 'plan', c.plan, 'checked_at', c.checked_at, 'last_build_at', c.last_build_at)
                 from public.claude_connections c where c.user_id = p.id))
      from public.profiles p where p.id = v.customer_id),
    'trial', (select public.trial_json(t) || jsonb_build_object('blocked', public.trial_blocks(v.customer_id))
      from public.trials t where t.user_id = v.customer_id order by t.created_at desc limit 1),
    'projects', coalesce((select jsonb_agg(x.j order by x.updated_at desc) from (
      select p.updated_at, jsonb_build_object('id', p.id, 'name', p.name, 'prompt', p.prompt, 'file_count', p.file_count,
          'thumbnail_path', p.thumbnail_path, 'site_id', p.site_id, 'pinned', p.pinned, 'last_opened_at', p.last_opened_at,
          'created_at', p.created_at, 'updated_at', p.updated_at,
          'sites', (select jsonb_build_object('status', s.status, 'production_url', s.production_url,
              'site_domains', coalesce((select jsonb_agg(jsonb_build_object('domain', d.domain, 'verified', d.verified, 'configured', d.configured))
                                          from public.site_domains d where d.site_id = s.id), '[]'::jsonb))
            from public.sites s where s.id = p.site_id)) as j
        from public.projects p where p.owner_id = v.customer_id order by p.updated_at desc limit 200) x), '[]'::jsonb),
    'sites', coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'name', s.name, 'status', s.status, 'address', s.address,
          'hosting', s.hosting, 'production_url', s.production_url, 'last_deployed_at', s.last_deployed_at,
          'last_error', s.last_error, 'created_at', s.created_at,
          'site_domains', coalesce((select jsonb_agg(jsonb_build_object('domain', d.domain, 'verified', d.verified, 'configured', d.configured))
                                      from public.site_domains d where d.site_id = s.id), '[]'::jsonb),
          'connectors', coalesce((select jsonb_agg(k.connector) from public.site_connectors k where k.site_id = s.id), '[]'::jsonb))
        order by s.updated_at desc) from public.sites s where s.owner_id = v.customer_id), '[]'::jsonb),
    'logins', coalesce((select jsonb_agg(to_jsonb(e) order by e.created_at desc) from (
      select l.event, l.user_agent, l.created_at from public.login_events l
       where l.user_id = v.customer_id order by l.created_at desc limit 15) e), '[]'::jsonb));
end $$;

-- One of the customer's projects with its code and chat. The first opening in a visit is recorded.
create or replace function public.guest_project(p_visit uuid, p_project uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v public.guest_visits;
  v_project public.projects;
begin
  v := public.guest_need_visit(p_visit);
  select * into v_project from public.projects where id = p_project and owner_id = v.customer_id;
  if not found then raise exception 'This project was not found in the account.' using errcode = 'P0002'; end if;
  update public.guest_visits set opened_projects = opened_projects || p_project
   where id = v.id and not (p_project = any (opened_projects));
  if found then
    perform public.write_audit('guest.opened_project', v.customer_id,
      jsonb_build_object('visit', v.id, 'project_id', v_project.id, 'project', v_project.name));
  end if;
  return jsonb_build_object('id', v_project.id, 'name', v_project.name, 'prompt', v_project.prompt,
    'files', v_project.files, 'chat', v_project.chat, 'updated_at', v_project.updated_at,
    -- The settings the app's own pages may read (they are in its published pages too), for the preview
    'public_values', coalesce((select jsonb_object_agg(e.key, e.value) from public.site_connectors k, jsonb_each_text(k.public_values) e
       where k.site_id = v_project.site_id and e.key like 'VITE\_%'), '{}'::jsonb));
end $$;

-- Project pictures of the account being visited, only while the visit is open
create or replace function public.guest_sees_folder(p_folder text)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((select (public.guest_open_visit()).customer_id::text = p_folder), false);
$$;
drop policy if exists "guest reads project thumbs" on storage.objects;
create policy "guest reads project thumbs" on storage.objects for select to authenticated
  using (bucket_id = 'project-thumbs' and (select public.guest_sees_folder((storage.foldername(name))[1])));

revoke all on function public.guest_close(uuid, text) from public, anon, authenticated;
revoke all on function public.guest_sweep() from public, anon, authenticated;
revoke all on function public.guest_open_visit() from public, anon, authenticated;
revoke all on function public.guest_need_visit(uuid) from public, anon, authenticated;
revoke all on function public.guest_visit_json(public.guest_visits) from public, anon, authenticated;
revoke all on function public.guest_start(uuid, text) from public, anon;
revoke all on function public.guest_current() from public, anon;
revoke all on function public.guest_end(uuid) from public, anon;
revoke all on function public.guest_account(uuid) from public, anon;
revoke all on function public.guest_project(uuid, uuid) from public, anon;
revoke all on function public.guest_sees_folder(text) from public, anon;
grant execute on function public.guest_start(uuid, text) to authenticated;
grant execute on function public.guest_current() to authenticated;
grant execute on function public.guest_end(uuid) to authenticated;
grant execute on function public.guest_account(uuid) to authenticated;
grant execute on function public.guest_project(uuid, uuid) to authenticated;
grant execute on function public.guest_sees_folder(text) to authenticated;

select cron.schedule('studio-guest-visits', '* * * * *', $$select public.guest_sweep()$$);
