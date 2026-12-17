-- Google Antigravity: each person connects their own Google account inside AI Studio. One Google account belongs to
-- one AI Studio account at a time (sharing one account between people is not allowed). Only a hash of the account's
-- email is kept, never the email or the sign-in.
create table if not exists public.antigravity_accounts (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  account_hash text not null unique check (account_hash ~ '^[0-9a-f]{64}$'),
  connected_at timestamptz not null default now()
);
alter table public.antigravity_accounts enable row level security;
revoke all on public.antigravity_accounts from anon, authenticated;

create or replace function public.claim_antigravity_account(p_account_hash text)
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
  select user_id into v_owner from public.antigravity_accounts where account_hash = p_account_hash;
  if v_owner is not null and v_owner <> v_uid then return jsonb_build_object('verdict', 'taken'); end if;
  insert into public.antigravity_accounts as a (user_id, account_hash) values (v_uid, p_account_hash)
  on conflict (user_id) do update set account_hash = excluded.account_hash,
    connected_at = case when a.account_hash = excluded.account_hash then a.connected_at else now() end;
  return jsonb_build_object('verdict', 'ok');
end $$;

create or replace function public.release_antigravity_account()
returns void
language sql
security definer
set search_path = ''
as $$
  delete from public.antigravity_accounts where user_id = auth.uid();
$$;

revoke all on function public.claim_antigravity_account(text) from public, anon;
revoke all on function public.release_antigravity_account() from public, anon;
grant execute on function public.claim_antigravity_account(text) to authenticated;
grant execute on function public.release_antigravity_account() to authenticated;
