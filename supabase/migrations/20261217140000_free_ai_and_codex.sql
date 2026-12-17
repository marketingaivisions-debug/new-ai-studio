-- Free AI and each person's own Codex (ChatGPT) account.
--
-- Free AI: everyone can build with OpenRouter's free models on one company OpenRouter key.
-- A Super Admin saves the company's OpenRouter key in Admin -> Settings (encrypted by the AI Studio server
-- first, like the workspace AI key: this table only ever holds ciphertext), turns Free AI on, and sets how
-- many free builds each person gets per day. The database counts builds per person per day (UTC) and
-- refuses once the limit is reached (use_free_ai). Super Admins have no daily limit.

create table if not exists public.free_ai (
  id boolean primary key default true check (id),
  ciphertext text,
  key_hint text,
  added_by uuid references public.profiles(id) on delete set null,
  added_at timestamptz,
  enabled boolean not null default false,
  daily_limit integer not null default 10 check (daily_limit between 1 and 500),
  updated_at timestamptz not null default now()
);

create table if not exists public.free_ai_usage (
  user_id uuid not null references public.profiles(id) on delete cascade,
  day date not null,
  builds integer not null default 0,
  last_build_at timestamptz,
  primary key (user_id, day)
);

alter table public.free_ai enable row level security;
alter table public.free_ai_usage enable row level security;
revoke all on public.free_ai from anon, authenticated;
revoke all on public.free_ai_usage from anon, authenticated;

insert into public.free_ai (id) values (true) on conflict (id) do nothing;

-- What admins see. Never the key itself.
create or replace function public.admin_free_ai_status()
returns jsonb
language plpgsql
stable security definer
set search_path = ''
as $$
declare
  v public.free_ai;
  v_day date := (now() at time zone 'utc')::date;
begin
  perform public.require_permission('ai.manage');
  select * into v from public.free_ai where id;
  return jsonb_build_object(
    'connected', v.ciphertext is not null,
    'hint', v.key_hint,
    'added_by', (select email from public.profiles where id = v.added_by),
    'added_at', v.added_at,
    'enabled', coalesce(v.enabled, false),
    'daily_limit', coalesce(v.daily_limit, 10),
    'builds_today', (select coalesce(sum(builds), 0) from public.free_ai_usage where day = v_day),
    'people_today', (select count(*) from public.free_ai_usage where day = v_day and builds > 0)
  );
end $$;

create or replace function public.admin_set_free_ai_key(p_ciphertext text, p_hint text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_old text;
begin
  perform public.require_permission('settings.manage');
  if p_ciphertext is null or char_length(p_ciphertext) not between 40 and 2000
     or p_ciphertext !~ '^v1:[A-Za-z0-9_-]+:[A-Za-z0-9_-]+:[A-Za-z0-9_-]+$' then
    raise exception 'The key must be encrypted by the AI Studio server before it is saved.' using errcode = '22023';
  end if;
  if p_hint is null or p_hint !~ '^[A-Za-z0-9_-]{4}$' then
    raise exception 'The key hint is not valid.' using errcode = '22023';
  end if;
  select key_hint into v_old from public.free_ai where id;
  update public.free_ai
     set ciphertext = p_ciphertext, key_hint = p_hint, added_by = auth.uid(), added_at = now(), updated_at = now()
   where id;
  perform public.write_audit('settings.free_ai_key', null,
    jsonb_build_object('change', case when v_old is null then 'connected' else 'replaced' end, 'hint', p_hint, 'from_hint', v_old));
end $$;

create or replace function public.admin_remove_free_ai_key()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare v_hint text;
begin
  perform public.require_permission('settings.manage');
  select key_hint into v_hint from public.free_ai where id;
  update public.free_ai set ciphertext = null, key_hint = null, added_by = null, added_at = null, enabled = false, updated_at = now() where id;
  if v_hint is not null then
    perform public.write_audit('settings.free_ai_key', null, jsonb_build_object('change', 'removed', 'hint', v_hint));
  end if;
end $$;

create or replace function public.admin_set_free_ai(p_enabled boolean, p_daily_limit integer)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.free_ai;
begin
  perform public.require_permission('settings.manage');
  if p_daily_limit is null or p_daily_limit not between 1 and 500 then
    raise exception 'The daily limit must be between 1 and 500.' using errcode = '22023';
  end if;
  select * into v from public.free_ai where id;
  if coalesce(p_enabled, false) and v.ciphertext is null then
    raise exception 'Save the company OpenRouter key first.' using errcode = '22023';
  end if;
  update public.free_ai set enabled = coalesce(p_enabled, false), daily_limit = p_daily_limit, updated_at = now() where id;
  perform public.write_audit('settings.free_ai', null,
    jsonb_build_object('enabled', coalesce(p_enabled, false), 'daily_limit', p_daily_limit,
                       'was_enabled', v.enabled, 'was_daily_limit', v.daily_limit));
end $$;

-- What the signed-in person sees: whether Free AI is open to them, and today's count
create or replace function public.my_free_ai()
returns jsonb
language plpgsql
stable security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_profile public.profiles;
  v public.free_ai;
  v_day date := (now() at time zone 'utc')::date;
begin
  if v_uid is null then return jsonb_build_object('available', false); end if;
  select * into v_profile from public.profiles where id = v_uid;
  select * into v from public.free_ai where id;
  return jsonb_build_object(
    'available', coalesce(v.enabled, false) and v.ciphertext is not null
                 and v_profile.status = 'approved' and not coalesce(v_profile.ai_paused, false),
    'limit', case when v_profile.role = 'super_admin' then null else v.daily_limit end,
    'used', coalesce((select builds from public.free_ai_usage where user_id = v_uid and day = v_day), 0)
  );
end $$;

-- Used by the AI Studio server for each request with Free AI. p_count: this request is a new build
-- (refused once today's limit is reached). A step inside a build that was already counted passes false.
create or replace function public.use_free_ai(p_count boolean default true)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_profile public.profiles;
  v public.free_ai;
  v_day date := (now() at time zone 'utc')::date;
  v_limit integer;
  v_used integer;
begin
  if v_uid is null then return jsonb_build_object('ok', false, 'reason', 'signed_out'); end if;
  select * into v_profile from public.profiles where id = v_uid;
  if not found or v_profile.status <> 'approved' then return jsonb_build_object('ok', false, 'reason', 'not_approved'); end if;
  if v_profile.ai_paused then return jsonb_build_object('ok', false, 'reason', 'ai_paused'); end if;
  select * into v from public.free_ai where id;
  if not coalesce(v.enabled, false) or v.ciphertext is null then
    return jsonb_build_object('ok', false, 'reason', 'free_ai_off');
  end if;
  v_limit := case when v_profile.role = 'super_admin' then null else v.daily_limit end;

  if coalesce(p_count, true) then
    insert into public.free_ai_usage as u (user_id, day, builds, last_build_at)
    values (v_uid, v_day, 1, now())
    on conflict (user_id, day) do update
      set builds = u.builds + 1, last_build_at = now()
      where v_limit is null or u.builds < v_limit
    returning u.builds into v_used;
    if v_used is null then
      select builds into v_used from public.free_ai_usage where user_id = v_uid and day = v_day;
      return jsonb_build_object('ok', false, 'reason', 'limit_reached', 'used', v_used, 'limit', v_limit);
    end if;
  else
    v_used := coalesce((select builds from public.free_ai_usage where user_id = v_uid and day = v_day), 0);
    if v_limit is not null and v_used > v_limit then
      return jsonb_build_object('ok', false, 'reason', 'limit_reached', 'used', v_used, 'limit', v_limit);
    end if;
  end if;
  return jsonb_build_object('ok', true, 'ciphertext', v.ciphertext, 'used', v_used, 'limit', v_limit);
end $$;

revoke all on function public.admin_free_ai_status() from public, anon;
revoke all on function public.admin_set_free_ai_key(text, text) from public, anon;
revoke all on function public.admin_remove_free_ai_key() from public, anon;
revoke all on function public.admin_set_free_ai(boolean, integer) from public, anon;
revoke all on function public.my_free_ai() from public, anon;
revoke all on function public.use_free_ai(boolean) from public, anon;
grant execute on function public.admin_free_ai_status() to authenticated;
grant execute on function public.admin_set_free_ai_key(text, text) to authenticated;
grant execute on function public.admin_remove_free_ai_key() to authenticated;
grant execute on function public.admin_set_free_ai(boolean, integer) to authenticated;
grant execute on function public.my_free_ai() to authenticated;
grant execute on function public.use_free_ai(boolean) to authenticated;

-- Codex: each person connects their own ChatGPT account inside AI Studio. One ChatGPT account belongs to one
-- AI Studio account at a time (sharing one plan between people is not allowed). Only a hash of the account's
-- email is kept, never the email or the sign-in.
create table if not exists public.codex_accounts (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  account_hash text not null unique check (account_hash ~ '^[0-9a-f]{64}$'),
  connected_at timestamptz not null default now()
);
alter table public.codex_accounts enable row level security;
revoke all on public.codex_accounts from anon, authenticated;

-- 'ok' when the account is now (or already was) the caller's, 'taken' when another AI Studio account has it
create or replace function public.claim_codex_account(p_account_hash text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_owner uuid;
begin
  if v_uid is null then raise exception 'Sign in first.' using errcode = '42501'; end if;
  if p_account_hash is null or p_account_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'Not a valid account.' using errcode = '22023';
  end if;
  select user_id into v_owner from public.codex_accounts where account_hash = p_account_hash;
  if v_owner is not null and v_owner <> v_uid then return jsonb_build_object('verdict', 'taken'); end if;
  insert into public.codex_accounts as c (user_id, account_hash) values (v_uid, p_account_hash)
  on conflict (user_id) do update set account_hash = excluded.account_hash,
    connected_at = case when c.account_hash = excluded.account_hash then c.connected_at else now() end;
  return jsonb_build_object('verdict', 'ok');
end $$;

create or replace function public.release_codex_account()
returns void
language sql
security definer
set search_path = ''
as $$
  delete from public.codex_accounts where user_id = auth.uid();
$$;

revoke all on function public.claim_codex_account(text) from public, anon;
revoke all on function public.release_codex_account() from public, anon;
grant execute on function public.claim_codex_account(text) to authenticated;
grant execute on function public.release_codex_account() to authenticated;
