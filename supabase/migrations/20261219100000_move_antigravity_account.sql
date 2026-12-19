-- A Google account can move to the AI Studio account its owner has just signed in to it from. It still belongs to one
-- AI Studio account at a time: the earlier one loses it. The server calls this only right after a finished Google
-- sign-in (app/api/antigravity-plan); builds and status checks keep using claim_antigravity_account.
create or replace function public.move_antigravity_account(p_account_hash text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_moved boolean;
begin
  if v_uid is null then raise exception 'Sign in first.' using errcode = '42501'; end if;
  if p_account_hash is null or p_account_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'Not a valid account.' using errcode = '22023';
  end if;
  delete from public.antigravity_accounts where account_hash = p_account_hash and user_id <> v_uid;
  v_moved := found;
  insert into public.antigravity_accounts as a (user_id, account_hash) values (v_uid, p_account_hash)
  on conflict (user_id) do update set account_hash = excluded.account_hash,
    connected_at = case when a.account_hash = excluded.account_hash then a.connected_at else now() end;
  return jsonb_build_object('verdict', 'ok', 'moved', v_moved);
end $$;

revoke all on function public.move_antigravity_account(text) from public, anon;
grant execute on function public.move_antigravity_account(text) to authenticated;
