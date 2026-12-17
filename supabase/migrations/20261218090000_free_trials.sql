-- Free trials: an admin gives a customer free access for a set time (hours, days, weeks or months).
--
-- The database is the clock: a trial starts when it is granted (now()) and ends at expires_at; whether it
-- is still running is always worked out from now(), never from a person's browser. A job marks finished
-- trials Expired every minute, and every read works the status out again, so nothing waits on the job.
--
-- Who it affects: only customers who were put on a trial. While their latest trial is Expired or Revoked
-- they can't run AI (checked on the server for every AI request, lib/auth/server.ts checkAiAccess, from
-- my_ai_access().trial.blocked). Members never put on a trial, and trials marked "Converted to paid",
-- keep full access, so nobody who has access today loses it.
--
-- Nothing existing is changed or removed: two new tables, new functions, one new permission, and
-- my_ai_access() gains a "trial" field (the rest of it is as it was).

create table if not exists public.trials (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  duration_amount integer not null check (duration_amount > 0),
  duration_unit text not null check (duration_unit in ('hours', 'days', 'weeks', 'months')),
  starts_at timestamptz not null default now(),
  expires_at timestamptz not null,
  status text not null default 'active' check (status in ('active', 'expired', 'revoked', 'converted')),
  granted_by uuid references public.profiles(id) on delete set null,
  ended_at timestamptz,
  ended_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (expires_at > starts_at)
);
-- One running trial per person
create unique index if not exists trials_one_active on public.trials (user_id) where status = 'active';
create index if not exists trials_user_newest on public.trials (user_id, created_at desc);
create index if not exists trials_active_expiry on public.trials (expires_at) where status = 'active';

-- Every change to a trial, for the trial's history and accountability
create table if not exists public.trial_events (
  id uuid primary key default gen_random_uuid(),
  trial_id uuid not null references public.trials(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  event text not null check (event in ('granted', 'extended', 'shortened', 'expiry_changed', 'expired', 'revoked', 'converted')),
  actor_id uuid references public.profiles(id) on delete set null,
  actor_email text,
  amount integer,
  unit text,
  old_expires_at timestamptz,
  new_expires_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists trial_events_trial on public.trial_events (trial_id, created_at desc);

-- Only the functions below read or change trials
alter table public.trials enable row level security;
alter table public.trial_events enable row level security;
revoke all on public.trials from anon, authenticated;
revoke all on public.trial_events from anon, authenticated;

-- Super Admins and Support Admins manage trials
insert into public.role_permissions (role, permission)
values ('super_admin', 'users.trials'), ('support_admin', 'users.trials')
on conflict do nothing;

-- The status as it is right now
create or replace function public.trial_status_now(t public.trials)
returns text
language sql
stable
set search_path = ''
as $$
  select case when t.status = 'active' and t.expires_at <= now() then 'expired' else t.status end;
$$;

-- A length of time from what the admin picked; refuses zero, negative and unreasonably long values
create or replace function public.trial_length(p_amount integer, p_unit text)
returns interval
language plpgsql
immutable
set search_path = ''
as $$
begin
  if p_amount is null or p_amount < 1 then
    raise exception 'Enter a whole number of 1 or more.' using errcode = '22023';
  end if;
  case p_unit
    when 'hours' then
      if p_amount > 8760 then raise exception 'Up to 8,760 hours (one year).' using errcode = '22023'; end if;
      return make_interval(hours => p_amount);
    when 'days' then
      if p_amount > 3650 then raise exception 'Up to 3,650 days (ten years).' using errcode = '22023'; end if;
      return make_interval(days => p_amount);
    when 'weeks' then
      if p_amount > 520 then raise exception 'Up to 520 weeks (ten years).' using errcode = '22023'; end if;
      return make_interval(weeks => p_amount);
    when 'months' then
      if p_amount > 120 then raise exception 'Up to 120 months (ten years).' using errcode = '22023'; end if;
      return make_interval(months => p_amount);
    else
      raise exception 'Choose hours, days, weeks or months.' using errcode = '22023';
  end case;
end $$;

-- A trial as the app shows it
create or replace function public.trial_json(t public.trials)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'id', t.id,
    'user_id', t.user_id,
    'status', public.trial_status_now(t),
    'amount', t.duration_amount,
    'unit', t.duration_unit,
    'starts_at', t.starts_at,
    'expires_at', t.expires_at,
    'ended_at', case when public.trial_status_now(t) = 'expired' and t.ended_at is null then t.expires_at else t.ended_at end,
    'granted_by', (select email from public.profiles where id = t.granted_by),
    'ended_by', (select email from public.profiles where id = t.ended_by),
    'created_at', t.created_at,
    'updated_at', t.updated_at,
    'server_now', now()
  );
$$;

create or replace function public.trial_event(
  p_trial public.trials, p_event text, p_amount integer, p_unit text, p_old timestamptz, p_new timestamptz
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.trial_events (trial_id, user_id, event, actor_id, actor_email, amount, unit, old_expires_at, new_expires_at)
  values (p_trial.id, p_trial.user_id, p_event, auth.uid(), (select email from public.profiles where id = auth.uid()),
          p_amount, p_unit, p_old, p_new);
  perform public.write_audit('user.trial_' || p_event, p_trial.user_id, jsonb_build_object(
    'trial', p_trial.id, 'amount', p_amount, 'unit', p_unit,
    'starts_at', p_trial.starts_at, 'old_expires_at', p_old, 'new_expires_at', p_new));
end $$;

-- Give a customer a free trial that starts now. A person waiting for approval is approved at the same time.
create or replace function public.admin_grant_trial(p_user uuid, p_amount integer, p_unit text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_target public.profiles;
  v_len interval;
  v_trial public.trials;
begin
  perform public.require_permission('users.trials');
  select * into v_target from public.profiles where id = p_user;
  if not found then raise exception 'User not found.'; end if;
  if p_user = auth.uid() then
    raise exception 'You cannot give yourself a free trial.' using errcode = '42501';
  end if;
  if v_target.role <> 'customer' then
    raise exception 'Free trials are for customers. Admins already have full access.' using errcode = '22023';
  end if;
  if v_target.status in ('rejected', 'suspended') then
    raise exception 'Reactivate this account before giving it a free trial.' using errcode = '22023';
  end if;
  v_len := public.trial_length(p_amount, p_unit);

  -- A finished trial that the job hasn't marked yet makes room for the new one (with its history entry)
  perform public.expire_trials();
  if exists (select 1 from public.trials where user_id = p_user and status = 'active') then
    raise exception 'This person already has a running free trial. Extend or change it instead.' using errcode = '22023';
  end if;

  if v_target.status = 'pending' then
    perform public.admin_set_status(p_user, 'approved', null);
  end if;

  insert into public.trials (user_id, duration_amount, duration_unit, starts_at, expires_at, granted_by)
  values (p_user, p_amount, p_unit, now(), now() + v_len, auth.uid())
  returning * into v_trial;
  perform public.trial_event(v_trial, 'granted', p_amount, p_unit, null, v_trial.expires_at);
  return public.trial_json(v_trial);
end $$;

-- Change a trial: extend it, shorten it, set a new end date, revoke it now, or mark it converted to paid
create or replace function public.admin_change_trial(
  p_trial uuid, p_action text, p_amount integer default null, p_unit text default null, p_expires_at timestamptz default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.trials;
  v_status text;
  v_new timestamptz;
  v_event text;
begin
  perform public.require_permission('users.trials');
  select * into v from public.trials where id = p_trial for update;
  if not found then raise exception 'Trial not found.'; end if;
  if v.user_id = auth.uid() then
    raise exception 'You cannot change your own free trial.' using errcode = '42501';
  end if;
  v_status := public.trial_status_now(v);
  if v_status in ('revoked', 'converted') then
    raise exception 'This trial was % and can no longer be changed. Give a new free trial instead.',
      case v_status when 'revoked' then 'revoked' else 'converted to paid' end using errcode = '22023';
  end if;

  if p_action = 'extend' then
    -- Time is added to what is left; a trial that already ended restarts from now
    v_new := greatest(v.expires_at, now()) + public.trial_length(p_amount, p_unit);
    v_event := 'extended';
  elsif p_action = 'reduce' then
    if v_status <> 'active' then raise exception 'This trial has already ended.' using errcode = '22023'; end if;
    v_new := v.expires_at - public.trial_length(p_amount, p_unit);
    if v_new <= now() then
      raise exception 'That would end the trial in the past. Choose less time, or revoke the trial.' using errcode = '22023';
    end if;
    v_event := 'shortened';
  elsif p_action = 'set_expiry' then
    if p_expires_at is null or p_expires_at <= now() then
      raise exception 'Choose an end date and time in the future.' using errcode = '22023';
    end if;
    if p_expires_at > now() + interval '10 years' then
      raise exception 'Choose an end date within ten years.' using errcode = '22023';
    end if;
    v_new := p_expires_at;
    v_event := 'expiry_changed';
  elsif p_action in ('revoke', 'convert') then
    update public.trials
       set status = case p_action when 'revoke' then 'revoked' else 'converted' end,
           ended_at = now(), ended_by = auth.uid(), updated_at = now()
     where id = v.id
     returning * into v;
    perform public.trial_event(v, case p_action when 'revoke' then 'revoked' else 'converted' end, null, null, v.expires_at, v.ended_at);
    return public.trial_json(v);
  else
    raise exception 'Unknown change %.', p_action using errcode = '22023';
  end if;

  -- An ended trial that gets more time runs again (unless another trial is running now)
  if v_status = 'expired' and exists (select 1 from public.trials where user_id = v.user_id and status = 'active' and id <> v.id) then
    raise exception 'This person has another running trial. Change that one instead.' using errcode = '22023';
  end if;
  update public.trials
     set expires_at = v_new, status = 'active', ended_at = null, ended_by = null, updated_at = now()
   where id = v.id;
  perform public.trial_event(v, v_event, p_amount, p_unit, v.expires_at, v_new);
  select * into v from public.trials where id = p_trial;
  return public.trial_json(v);
end $$;

-- The trials list in the admin panel: newest trial per person, filtered by status and search
create or replace function public.admin_list_trials(
  p_status text default null, p_search text default null, p_limit integer default 50, p_offset integer default 0
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform public.require_permission('users.view');
  return coalesce((
    select jsonb_agg(x.r order by x.r->>'created_at' desc)
    from (
      select public.trial_json(t) || jsonb_build_object('email', p.email, 'full_name', p.full_name) as r
      from public.trials t
      join public.profiles p on p.id = t.user_id
      where t.id in (select distinct on (l.user_id) l.id from public.trials l order by l.user_id, l.created_at desc)
        and (p_status is null or public.trial_status_now(t) = p_status)
        and (p_search is null or p.email ilike '%' || p_search || '%' or p.full_name ilike '%' || p_search || '%')
      order by t.created_at desc
      limit least(greatest(coalesce(p_limit, 50), 1), 200) offset greatest(coalesce(p_offset, 0), 0)
    ) x
  ), '[]'::jsonb);
end $$;

-- The newest trial of each of these people (the chip in the users list)
create or replace function public.admin_trials_for(p_users uuid[])
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform public.require_permission('users.view');
  return coalesce((
    select jsonb_object_agg(t.user_id, public.trial_json(t))
    from public.trials t
    where t.id in (select distinct on (l.user_id) l.id from public.trials l where l.user_id = any(p_users) order by l.user_id, l.created_at desc)
  ), '{}'::jsonb);
end $$;

-- Everything about one person's trials: each trial, with its changes
create or replace function public.admin_trial_history(p_user uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform public.require_permission('users.view');
  return coalesce((
    select jsonb_agg(public.trial_json(t) || jsonb_build_object('events', coalesce((
      select jsonb_agg(jsonb_build_object(
        'event', e.event, 'by', e.actor_email, 'amount', e.amount, 'unit', e.unit,
        'old_expires_at', e.old_expires_at, 'new_expires_at', e.new_expires_at, 'at', e.created_at)
        order by e.created_at desc)
      from public.trial_events e where e.trial_id = t.id), '[]'::jsonb))
      order by t.created_at desc)
    from public.trials t where t.user_id = p_user
  ), '[]'::jsonb);
end $$;

-- The signed-in person's own newest trial (their countdown). Read only: nobody can change their own trial.
create or replace function public.my_trial()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select public.trial_json(t) from public.trials t where t.user_id = auth.uid() order by t.created_at desc limit 1),
    jsonb_build_object('status', 'none', 'server_now', now())
  );
$$;

-- Whether this person's trial keeps them from running AI right now
create or replace function public.trial_blocks(p_user uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((
    select public.trial_status_now(t) in ('expired', 'revoked')
    from public.trials t where t.user_id = p_user order by t.created_at desc limit 1
  ), false)
  and (select role from public.profiles where id = p_user) = 'customer';
$$;

-- my_ai_access as before, plus the trial
create or replace function public.my_ai_access()
returns jsonb
language sql
stable
security definer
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
    'trial', (select public.trial_json(t) || jsonb_build_object('blocked', public.trial_blocks(p.id))
                from public.trials t where t.user_id = p.id order by t.created_at desc limit 1)
  )
  from public.profiles p
  left join public.app_settings s on s.id
  where p.id = auth.uid();
$$;

-- Marks finished trials Expired (with a history entry) every minute
create or replace function public.expire_trials()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.trials;
  n integer := 0;
begin
  for v in
    update public.trials set status = 'expired', ended_at = expires_at, updated_at = now()
     where status = 'active' and expires_at <= now()
    returning *
  loop
    insert into public.trial_events (trial_id, user_id, event, old_expires_at, new_expires_at, actor_email)
    values (v.id, v.user_id, 'expired', v.expires_at, v.expires_at, 'Automatic');
    n := n + 1;
  end loop;
  return n;
end $$;

revoke all on function public.trial_status_now(public.trials) from public, anon;
revoke all on function public.trial_json(public.trials) from public, anon, authenticated;
revoke all on function public.trial_event(public.trials, text, integer, text, timestamptz, timestamptz) from public, anon, authenticated;
revoke all on function public.trial_blocks(uuid) from public, anon, authenticated;
revoke all on function public.expire_trials() from public, anon, authenticated;
revoke all on function public.admin_grant_trial(uuid, integer, text) from public, anon;
revoke all on function public.admin_change_trial(uuid, text, integer, text, timestamptz) from public, anon;
revoke all on function public.admin_list_trials(text, text, integer, integer) from public, anon;
revoke all on function public.admin_trials_for(uuid[]) from public, anon;
revoke all on function public.admin_trial_history(uuid) from public, anon;
revoke all on function public.my_trial() from public, anon;
grant execute on function public.admin_grant_trial(uuid, integer, text) to authenticated;
grant execute on function public.admin_change_trial(uuid, text, integer, text, timestamptz) to authenticated;
grant execute on function public.admin_list_trials(text, text, integer, integer) to authenticated;
grant execute on function public.admin_trials_for(uuid[]) to authenticated;
grant execute on function public.admin_trial_history(uuid) to authenticated;
grant execute on function public.my_trial() to authenticated;

select cron.schedule('studio-expire-trials', '* * * * *', $$select public.expire_trials()$$);
