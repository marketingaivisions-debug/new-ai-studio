-- Publishing like a website builder: every site has an address of its own, hosting is connected from
-- AI Studio (the workspace's account by an admin, or a person's own Vercel account), and a published
-- site can be taken offline again.
--
-- Safe to run more than once. Nothing here changes or removes existing rows.

-- ---------------------------------------------------------------- sites

-- address: the site's own host name (name.vercel.app, or name.<the workspace's domain>), chosen by its owner.
-- hosting: whose hosting account the site lives in.
alter table public.sites
  add column if not exists address text,
  add column if not exists hosting text not null default 'workspace';

alter table public.sites drop constraint if exists sites_address_key;
alter table public.sites add constraint sites_address_key unique (address);
alter table public.sites drop constraint if exists sites_address_check;
alter table public.sites add constraint sites_address_check
  check (address is null or (address = lower(address) and char_length(address) between 4 and 253));
alter table public.sites drop constraint if exists sites_hosting_check;
alter table public.sites add constraint sites_hosting_check check (hosting in ('workspace', 'own'));

-- 'offline': published before, taken offline by its owner. Publishing again brings it back.
alter table public.sites drop constraint if exists sites_status_check;
alter table public.sites add constraint sites_status_check
  check (status = any (array['new', 'building', 'live', 'error', 'offline']));

comment on column public.sites.address is 'The site''s own host name, chosen by its owner. Custom domains are in site_domains.';
comment on column public.sites.hosting is 'workspace: in the workspace''s hosting account. own: in its owner''s own Vercel account.';

-- ---------------------------------------------------------------- hosting accounts

-- One row for the workspace (owner_id is null) and one per person who connected their own Vercel account.
-- The access token itself is in Vault, encrypted; here is only what may be shown.
create table if not exists public.hosting_accounts (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid references public.profiles(id) on delete cascade,
  secret_id uuid,
  hint text check (char_length(hint) <= 40),
  team_id text check (char_length(team_id) <= 100),
  account_name text check (char_length(account_name) <= 120),
  -- The workspace's own domain for site addresses (optional), and what the last check of its DNS record said
  base_domain text check (base_domain = lower(base_domain) and char_length(base_domain) between 4 and 253),
  base_ok boolean not null default false,
  base_target text check (char_length(base_target) <= 253),
  base_problem text check (char_length(base_problem) <= 300),
  base_checked_at timestamptz,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint hosting_accounts_base_only_workspace check (owner_id is null or base_domain is null)
);
create unique index if not exists hosting_accounts_owner_key on public.hosting_accounts (owner_id) where owner_id is not null;
create unique index if not exists hosting_accounts_workspace_key on public.hosting_accounts ((owner_id is null)) where owner_id is null;
-- No policies: only the lumen-cloud function (service role) reads or writes this table.
alter table public.hosting_accounts enable row level security;

comment on table public.hosting_accounts is 'Hosting accounts that published sites live in. Tokens are in Vault; only the lumen-cloud function may use this table.';

-- What the function needs to work with an account, token included. Null when nothing is saved.
create or replace function public.hosting_account_get(p_owner uuid) returns jsonb
language sql stable security definer set search_path to ''
as $$
  select jsonb_build_object(
    'token', d.decrypted_secret,
    'team_id', a.team_id,
    'account_name', a.account_name,
    'hint', a.hint,
    'base_domain', a.base_domain,
    'base_ok', a.base_ok,
    'base_target', a.base_target,
    'base_problem', a.base_problem,
    'base_checked_at', a.base_checked_at)
  from public.hosting_accounts a
  left join vault.decrypted_secrets d on d.id = a.secret_id
  where a.owner_id is not distinct from p_owner;
$$;

-- Saves (or replaces) an account's token. p_owner null = the workspace's account.
create or replace function public.hosting_account_set(p_owner uuid, p_token text, p_team text, p_name text, p_hint text, p_actor uuid) returns void
language plpgsql security definer set search_path to ''
as $$
declare
  v_row public.hosting_accounts%rowtype;
  v_secret uuid;
  v_label text := 'hosting:' || coalesce(p_owner::text, 'workspace');
begin
  if coalesce(p_token, '') = '' then
    raise exception 'A token is required';
  end if;
  -- One at a time per account, also while its row does not exist yet
  perform pg_advisory_xact_lock(hashtext(v_label));
  select * into v_row from public.hosting_accounts a where a.owner_id is not distinct from p_owner for update;
  if not found then
    delete from vault.secrets where name = v_label;
    v_secret := vault.create_secret(p_token, v_label, 'Hosting access token saved in AI Studio');
    insert into public.hosting_accounts (owner_id, secret_id, hint, team_id, account_name, created_by)
    values (p_owner, v_secret, p_hint, p_team, p_name, p_actor);
    return;
  end if;
  if v_row.secret_id is null then
    delete from vault.secrets where name = v_label;
    v_secret := vault.create_secret(p_token, v_label, 'Hosting access token saved in AI Studio');
  else
    v_secret := v_row.secret_id;
    perform vault.update_secret(v_secret, p_token);
  end if;
  update public.hosting_accounts a set
    secret_id = v_secret,
    hint = p_hint,
    team_id = p_team,
    account_name = p_name,
    updated_at = now(),
    -- Another team is another account: whether it can use the workspace's domain has to be seen again
    base_ok = case when a.team_id is distinct from p_team then false else a.base_ok end,
    base_checked_at = case when a.team_id is distinct from p_team then null else a.base_checked_at end
  where a.id = v_row.id;
end $$;

-- Forgets an account's token. The workspace's domain setting, when there is one, stays for the next account.
create or replace function public.hosting_account_clear(p_owner uuid) returns void
language plpgsql security definer set search_path to ''
as $$
declare
  v_row public.hosting_accounts%rowtype;
begin
  select * into v_row from public.hosting_accounts a where a.owner_id is not distinct from p_owner for update;
  if not found then
    return;
  end if;
  if v_row.owner_id is null and v_row.base_domain is not null then
    update public.hosting_accounts a
    set secret_id = null, hint = null, team_id = null, account_name = null, updated_at = now()
    where a.id = v_row.id;
    if v_row.secret_id is not null then
      delete from vault.secrets where id = v_row.secret_id;
    end if;
  else
    delete from public.hosting_accounts a where a.id = v_row.id;
  end if;
end $$;

-- Removing an account (or the person it belongs to) also removes its token from Vault
create or replace function public.hosting_accounts_forget() returns trigger
language plpgsql security definer set search_path to ''
as $$
begin
  if old.secret_id is not null then
    delete from vault.secrets where id = old.secret_id;
  end if;
  return old;
end $$;
drop trigger if exists hosting_accounts_forget on public.hosting_accounts;
create trigger hosting_accounts_forget after delete on public.hosting_accounts for each row execute function public.hosting_accounts_forget();

-- ---------------------------------------------------------------- only the lumen-cloud function may use these

do $$
declare
  f record;
begin
  revoke all on table public.hosting_accounts from public, anon, authenticated;
  grant all on table public.hosting_accounts to service_role;
  for f in
    select p.oid::regprocedure as sig from pg_proc p
    where p.pronamespace = 'public'::regnamespace
      and p.proname in ('hosting_account_get', 'hosting_account_set', 'hosting_account_clear', 'hosting_accounts_forget')
  loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
    execute format('grant execute on function %s to service_role', f.sig);
  end loop;
end $$;
