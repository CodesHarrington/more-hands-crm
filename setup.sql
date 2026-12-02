-- More Hands CRM: database setup. Run once in Supabase: SQL Editor > New query > paste > Run.
-- Safe to run again. Contains no client data and no email addresses.

-- 1. The CRM records: one row per company, details stored as JSON (same shape as the old claude.ai CRM).
create table if not exists public.leads (
  id text primary key,
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

-- 2. Who may use the CRM (add Cody and OJ's emails separately, see step 5).
create table if not exists public.allowed_users (
  email text primary key
);

-- 3. "Is the signed-in person on the list?"
create or replace function public.is_allowed()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.allowed_users
    where lower(email) = lower(coalesce(auth.jwt() ->> 'email', ''))
  );
$$;
revoke all on function public.is_allowed() from public;
grant execute on function public.is_allowed() to authenticated;

-- 4. Lock everything down: only signed-in people on the list can read or change records. Nobody can read the list itself.
alter table public.leads enable row level security;
alter table public.allowed_users enable row level security;

drop policy if exists "team reads leads" on public.leads;
drop policy if exists "team adds leads" on public.leads;
drop policy if exists "team edits leads" on public.leads;
drop policy if exists "team deletes leads" on public.leads;
create policy "team reads leads"   on public.leads for select to authenticated using (public.is_allowed());
create policy "team adds leads"    on public.leads for insert to authenticated with check (public.is_allowed());
create policy "team edits leads"   on public.leads for update to authenticated using (public.is_allowed()) with check (public.is_allowed());
create policy "team deletes leads" on public.leads for delete to authenticated using (public.is_allowed());

-- Let signed-in people reach the table through the website (the rules above still decide what they can see).
-- New Supabase projects don't do this automatically. Signed-out visitors get nothing.
grant usage on schema public to authenticated;
grant select, insert, update, delete on public.leads to authenticated;
revoke all on public.leads from anon;
revoke all on public.allowed_users from anon, authenticated;

-- Live updates, so Cody and OJ see each other's changes straight away.
do $$ begin
  alter publication supabase_realtime add table public.leads;
exception when duplicate_object then null; end $$;

-- 5. Then run this separately with the real addresses:
-- insert into public.allowed_users (email) values ('cody@morehands.com.au'), ('oj@morehands.com.au') on conflict do nothing;
