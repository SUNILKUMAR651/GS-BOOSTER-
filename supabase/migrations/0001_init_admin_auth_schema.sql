-- Initial Admin Authentication & Access Control Schema for GS Pointer PDF Studio

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

create or replace function private.set_updated_at()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  name text not null check (char_length(trim(name)) between 1 and 120),
  email text not null unique,
  role text not null check (role in ('superadmin', 'admin')),
  status text not null default 'active' check (status in ('active', 'disabled')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  last_login_at timestamptz
);

create index if not exists idx_profiles_role_status on public.profiles (role, status);
create index if not exists idx_profiles_email_lower on public.profiles (lower(email));
create unique index if not exists idx_profiles_single_superadmin on public.profiles (role) where role = 'superadmin';

drop trigger if exists trg_profiles_updated_at on public.profiles;
create trigger trg_profiles_updated_at
  before update on public.profiles
  for each row execute function private.set_updated_at();

create table if not exists public.app_settings (
  id integer primary key default 1 check (id = 1),
  site_lock_for_admins boolean not null default false,
  updated_at timestamptz not null default now()
);

drop trigger if exists trg_app_settings_updated_at on public.app_settings;
create trigger trg_app_settings_updated_at
  before update on public.app_settings
  for each row execute function private.set_updated_at();

insert into public.app_settings (id, site_lock_for_admins)
values (1, false)
on conflict (id) do nothing;

alter table public.profiles enable row level security;
alter table public.app_settings enable row level security;

revoke all on public.profiles from public, anon, authenticated;
revoke all on public.app_settings from public, anon, authenticated;

grant select on public.profiles to authenticated;
grant select on public.app_settings to authenticated;
grant all on public.profiles to service_role;
grant all on public.app_settings to service_role;

drop policy if exists "Users can read own profile" on public.profiles;
create policy "Users can read own profile"
  on public.profiles
  for select
  to authenticated
  using ( (select auth.uid()) = id );

drop policy if exists "Active registered users can read app_settings" on public.app_settings;
create policy "Active registered users can read app_settings"
  on public.app_settings
  for select
  to authenticated
  using (
    exists (
      select 1
      from public.profiles p
      where p.id = (select auth.uid())
        and p.status = 'active'
    )
  );
