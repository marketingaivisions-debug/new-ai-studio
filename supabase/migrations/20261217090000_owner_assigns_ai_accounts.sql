-- The Owner assigns AI accounts again (asked for on 2026-12-17).
--
-- The Owner chooses which AI account a person uses. The person still signs in to it themselves, with the
-- code from the official sign-in page: nobody signs in for anyone else. An assigned account stays theirs
-- when they disconnect, and while it is assigned they can only connect that one.
--
-- One AI account still belongs to one AI Studio account at a time. If it is in use, the Owner can move it:
-- the person who had it is signed out of it on the server (app/api/admin/ai-account), then the new person
-- connects it. Nothing here lets two accounts use one AI plan at the same time.
--
-- profiles.assigned_ai_email keeps meaning "the AI account linked to this person"; ai_account_reserved says
-- the Owner assigned it (rather than the person connecting it on their own).

alter table public.profiles add column if not exists ai_account_reserved boolean not null default false;

-- The AI accounts the Owner can choose from: every saved one, and every one linked to someone now
create or replace function public.owner_ai_accounts()
returns table(email text, holder_id uuid, holder_email text, holder_name text, reserved boolean, connected boolean)
language plpgsql stable security definer set search_path to ''
as $function$
#variable_conflict use_column
begin
  if not public.is_owner() then
    raise exception 'Only the Owner can assign AI accounts.' using errcode = '42501';
  end if;
  return query
    with emails as (
      select lower(trim(a.email)) as e from public.ai_accounts a
      union
      select lower(trim(p.assigned_ai_email)) from public.profiles p where p.assigned_ai_email is not null
    )
    select m.e,
           p.id,
           p.email,
           p.full_name,
           coalesce(p.ai_account_reserved, false),
           exists (select 1 from public.claude_connections c
                    where c.user_id = p.id and c.state = 'connected' and lower(trim(coalesce(c.account_email, ''))) = m.e)
      from emails m
      left join public.profiles p on lower(trim(p.assigned_ai_email)) = m.e
     order by (p.id is null) desc, m.e;
end $function$;

-- Assign an AI account to a person. If someone else has it: answers 'taken' (who has it), or with p_move
-- takes it from them. 'sign_out' lists the people whose AI plan the server must sign out now.
create or replace function public.owner_assign_ai_account(p_user uuid, p_email text, p_move boolean default false)
returns jsonb
language plpgsql security definer set search_path to ''
as $function$
declare
  v_email text := nullif(lower(trim(coalesce(p_email, ''))), '');
  v_target public.profiles;
  v_holder public.profiles;
  v_moved boolean := false;
  v_sign_out uuid[] := '{}';
begin
  if not public.is_owner() then
    raise exception 'Only the Owner can assign AI accounts.' using errcode = '42501';
  end if;
  if v_email is null or length(v_email) > 254 or v_email !~ '^[^\s@]+@[^\s@]+\.[^\s@]{2,}$' then
    raise exception 'Enter the email address of the AI account, like name@example.com.' using errcode = '22023';
  end if;
  select * into v_target from public.profiles where id = p_user for update;
  if not found then raise exception 'User not found.'; end if;
  if v_target.status <> 'approved' then
    raise exception 'Approve % first, then assign an AI account.', v_target.email using errcode = '22023';
  end if;

  select * into v_holder from public.profiles where lower(trim(assigned_ai_email)) = v_email and id <> p_user for update;
  if found then
    if not coalesce(p_move, false) then
      return jsonb_build_object('status', 'taken', 'holder_id', v_holder.id, 'holder_email', v_holder.email,
                                'holder_name', v_holder.full_name, 'holder_connected',
                                exists (select 1 from public.claude_connections c where c.user_id = v_holder.id
                                         and c.state = 'connected' and lower(trim(coalesce(c.account_email, ''))) = v_email));
    end if;
    update public.profiles set assigned_ai_email = null, ai_account_reserved = false, updated_at = now() where id = v_holder.id;
    if exists (select 1 from public.claude_connections c
                where c.user_id = v_holder.id and lower(trim(coalesce(c.account_email, ''))) = v_email) then
      update public.claude_connections
         set state = 'signed_out', auth_method = null, checked_at = now(), updated_at = now()
       where user_id = v_holder.id;
      v_sign_out := v_sign_out || v_holder.id;
    end if;
    perform public.write_audit('user.ai_account_moved', v_holder.id,
                               jsonb_build_object('account', v_email, 'to', v_target.email));
    v_moved := true;
  end if;

  if lower(trim(coalesce(v_target.assigned_ai_email, ''))) = v_email and v_target.ai_account_reserved then
    return jsonb_build_object('status', 'unchanged', 'sign_out', to_jsonb(v_sign_out));
  end if;

  -- Signed in to another AI account: signed out, so they can connect the one assigned to them
  if exists (select 1 from public.claude_connections c
              where c.user_id = p_user and c.state in ('connected', 'api_key')
                and lower(trim(coalesce(c.account_email, ''))) <> v_email) then
    update public.claude_connections
       set state = 'signed_out', auth_method = null, checked_at = now(), updated_at = now()
     where user_id = p_user;
    v_sign_out := v_sign_out || p_user;
  end if;

  update public.profiles set assigned_ai_email = v_email, ai_account_reserved = true, updated_at = now() where id = p_user;
  insert into public.ai_accounts (email, added_at, added_by) values (v_email, now(), auth.uid()) on conflict (email) do nothing;
  perform public.write_audit('user.ai_account_assigned', p_user,
                             jsonb_build_object('from', v_target.assigned_ai_email, 'to', v_email));
  return jsonb_build_object('status', case when v_moved then 'moved' else 'assigned' end,
                            'from_email', v_holder.email, 'sign_out', to_jsonb(v_sign_out));
end $function$;

-- Take the assignment away. If they are connected to it now it stays linked to them, like any AI account
-- they connect themselves; otherwise it is free again.
create or replace function public.owner_unassign_ai_account(p_user uuid)
returns void
language plpgsql security definer set search_path to ''
as $function$
declare
  v_target public.profiles;
begin
  if not public.is_owner() then
    raise exception 'Only the Owner can assign AI accounts.' using errcode = '42501';
  end if;
  select * into v_target from public.profiles where id = p_user for update;
  if not found then raise exception 'User not found.'; end if;
  if not v_target.ai_account_reserved then return; end if;
  if exists (select 1 from public.claude_connections c
              where c.user_id = p_user and c.state = 'connected'
                and lower(trim(coalesce(c.account_email, ''))) = lower(trim(coalesce(v_target.assigned_ai_email, '')))) then
    update public.profiles set ai_account_reserved = false, updated_at = now() where id = p_user;
  else
    update public.profiles set assigned_ai_email = null, ai_account_reserved = false, updated_at = now() where id = p_user;
  end if;
  perform public.write_audit('user.ai_account_unassigned', p_user, jsonb_build_object('from', v_target.assigned_ai_email));
end $function$;

-- The check before connecting and building: 'taken' (someone else has it), 'wrong' (the Owner assigned
-- them another one) or 'ok'
create or replace function public.verify_ai_account(p_email text)
returns jsonb
language sql stable security definer set search_path to ''
as $function$
  select jsonb_build_object(
    'assigned', p.assigned_ai_email,
    'reserved', p.ai_account_reserved,
    'verdict', case
      when nullif(trim(coalesce(p_email, '')), '') is not null and exists (
        select 1 from public.profiles o
         where o.id <> p.id and lower(trim(o.assigned_ai_email)) = lower(trim(p_email))) then 'taken'
      when p.ai_account_reserved and nullif(trim(coalesce(p_email, '')), '') is not null
        and lower(trim(p_email)) <> lower(trim(coalesce(p.assigned_ai_email, ''))) then 'wrong'
      else 'ok'
    end)
  from public.profiles p where p.id = auth.uid();
$function$;

-- As before, except that an AI account the Owner assigned is never relinked or freed by connecting or
-- disconnecting
create or replace function public.report_claude_connection(p_state text, p_email text default null::text, p_plan text default null::text, p_method text default null::text)
returns void
language plpgsql security definer set search_path to ''
as $function$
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
  -- Assigned by the Owner: it stays theirs until the Owner changes it
  if v_me.ai_account_reserved then return; end if;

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

-- As before, except that signing out keeps an AI account the Owner assigned
create or replace function public.admin_sign_out_ai_plan(p_user uuid)
returns void
language plpgsql security definer set search_path to ''
as $function$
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
   where id = p_user and assigned_ai_email is not null and not ai_account_reserved;
  perform public.write_audit('user.ai_plan_signed_out', p_user,
                             case when v_email is not null then jsonb_build_object('account', v_email) else '{}'::jsonb end);
end $function$;

revoke all on function public.owner_ai_accounts() from public, anon;
revoke all on function public.owner_assign_ai_account(uuid, text, boolean) from public, anon;
revoke all on function public.owner_unassign_ai_account(uuid) from public, anon;
grant execute on function public.owner_ai_accounts(), public.owner_assign_ai_account(uuid, text, boolean),
  public.owner_unassign_ai_account(uuid) to authenticated;

-- Self-check: try it as the Owner and as someone else, then undo everything the try-out did
do $check$
declare
  v_owner uuid;
  v_a uuid;
  v_b uuid;
  v_got jsonb;
  v_test text := 'self-check-ai@example.invalid';
begin
  select id into v_owner from public.profiles where role = 'owner' and status = 'approved' order by created_at limit 1;
  select id into v_a from public.profiles where role <> 'owner' and status = 'approved' order by created_at limit 1;
  select id into v_b from public.profiles where role <> 'owner' and status = 'approved' and id <> v_a order by created_at limit 1;
  if v_owner is null or v_a is null or v_b is null then return; end if;
  begin
    perform set_config('request.jwt.claim.sub', v_owner::text, true);
    perform set_config('request.jwt.claims', jsonb_build_object('sub', v_owner, 'role', 'authenticated')::text, true);

    v_got := public.owner_assign_ai_account(v_a, v_test);
    if v_got ->> 'status' <> 'assigned' or not exists (select 1 from public.profiles where id = v_a and assigned_ai_email = v_test and ai_account_reserved) then
      raise exception 'Self-check: assigning did not work (%).', v_got using errcode = 'ZZ001';
    end if;
    if not exists (select 1 from public.owner_ai_accounts() x where x.email = v_test and x.holder_id = v_a and x.reserved) then
      raise exception 'Self-check: the assigned account is missing from the list.' using errcode = 'ZZ001';
    end if;
    v_got := public.owner_assign_ai_account(v_b, v_test);
    if v_got ->> 'status' <> 'taken' or (v_got ->> 'holder_id')::uuid <> v_a then
      raise exception 'Self-check: an account in use was not reported (%).', v_got using errcode = 'ZZ001';
    end if;

    -- As the person: only the assigned account passes, and disconnecting keeps it theirs
    perform set_config('request.jwt.claim.sub', v_a::text, true);
    perform set_config('request.jwt.claims', jsonb_build_object('sub', v_a, 'role', 'authenticated')::text, true);
    if public.verify_ai_account(v_test) ->> 'verdict' <> 'ok' or public.verify_ai_account('someone-else@example.invalid') ->> 'verdict' <> 'wrong' then
      raise exception 'Self-check: the connect check is wrong.' using errcode = 'ZZ001';
    end if;
    perform public.report_claude_connection('signed_out');
    if not exists (select 1 from public.profiles where id = v_a and assigned_ai_email = v_test) then
      raise exception 'Self-check: disconnecting freed an assigned account.' using errcode = 'ZZ001';
    end if;
    begin
      perform public.owner_assign_ai_account(v_b, v_test, true);
      raise exception 'Self-check: someone other than the Owner could assign AI accounts.' using errcode = 'ZZ001';
    exception when insufficient_privilege then null;
    end;
    perform set_config('request.jwt.claim.sub', v_b::text, true);
    perform set_config('request.jwt.claims', jsonb_build_object('sub', v_b, 'role', 'authenticated')::text, true);
    if public.verify_ai_account(v_test) ->> 'verdict' <> 'taken' then
      raise exception 'Self-check: another person could use an assigned account.' using errcode = 'ZZ001';
    end if;

    -- Moving and taking away
    perform set_config('request.jwt.claim.sub', v_owner::text, true);
    perform set_config('request.jwt.claims', jsonb_build_object('sub', v_owner, 'role', 'authenticated')::text, true);
    v_got := public.owner_assign_ai_account(v_b, v_test, true);
    if v_got ->> 'status' <> 'moved'
       or exists (select 1 from public.profiles where id = v_a and assigned_ai_email is not null)
       or not exists (select 1 from public.profiles where id = v_b and assigned_ai_email = v_test and ai_account_reserved) then
      raise exception 'Self-check: moving did not work (%).', v_got using errcode = 'ZZ001';
    end if;
    perform public.owner_unassign_ai_account(v_b);
    if exists (select 1 from public.profiles where id = v_b and (assigned_ai_email = v_test or ai_account_reserved)) then
      raise exception 'Self-check: taking the account away did not work.' using errcode = 'ZZ001';
    end if;

    raise exception 'undo' using errcode = 'ZZ002';
  exception when sqlstate 'ZZ002' then null;
  end;
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claims', '', true);
end $check$;
