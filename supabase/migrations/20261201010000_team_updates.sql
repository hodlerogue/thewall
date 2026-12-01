-- The occasional update from the team, for people who asked for it.
--
-- Opt-in. Nobody gets one unless they typed yes: at signup, when asked once the
-- account exists, or with `news on`. There is no default to flip and no backfill:
-- an account with no row here has not said yes, which is every account that
-- exists when this is applied.
--
-- Separate from `notify_settings`. That table is about replies to you and is on
-- by default; this is about news from the team and is off. Sharing a row or a
-- token would let one switch, or one unsubscribe link, quietly reach the other.
--
-- What is kept is the consent itself: when it was given, how, and when it was
-- withdrawn. Nothing sends anything yet. `news_recipients` is the one query a
-- sender may use, and it honours the flag and the rest of the rules the daily
-- email follows.
--
-- Safe in either order with the deploy. The app asks for `news_state` first and
-- says updates are not switched on here when it is missing.

create table if not exists public.news_settings (
  profile_id      uuid primary key references public.profiles (id) on delete cascade,
  subscribed      boolean not null default false,
  -- When and how the most recent yes was given. Null until there is one.
  subscribed_at   timestamptz,
  subscribed_via  text check (subscribed_via in ('signup', 'news on')),
  -- When it was last turned off, by `news off` or the link in an email.
  unsubscribed_at timestamptz,
  -- For the link at the bottom of each update. Its own, not the digest's.
  token           uuid not null default gen_random_uuid(),
  created_at      timestamptz not null default now(),
  -- A yes always says when and how. A row cannot claim consent without them.
  constraint news_settings_consent_recorded
    check (not subscribed or (subscribed_at is not null and subscribed_via is not null))
);

create unique index if not exists news_settings_token on public.news_settings (token);

alter table public.news_settings enable row level security;
revoke all on public.news_settings from public, anon, authenticated;

comment on table public.news_settings is
  'Team updates, opt-in. No row means no. Read and written only through functions.';

-- From the browser ------------------------------------------------------------

create or replace function public.news_state ()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((select subscribed from public.news_settings where profile_id = auth.uid ()), false);
$$;

-- `p_via` is how the yes was given: the signup question, or `news on`.
create or replace function public.set_news (p_on boolean, p_via text default 'news on')
returns boolean
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_id uuid := auth.uid ();
begin
  if v_id is null then
    raise exception 'you have to be signed in for that.' using errcode = 'insufficient_privilege';
  end if;
  if p_on and coalesce(p_via, '') not in ('signup', 'news on') then
    raise exception 'that is not a way of saying yes this knows about.' using errcode = 'check_violation';
  end if;

  insert into public.news_settings as n (profile_id, subscribed, subscribed_at, subscribed_via, unsubscribed_at)
  values (
    v_id,
    p_on,
    case when p_on then now() end,
    case when p_on then p_via end,
    case when p_on then null else now() end
  )
  on conflict (profile_id) do update
     set subscribed      = excluded.subscribed,
         subscribed_at   = case when excluded.subscribed then now() else n.subscribed_at end,
         subscribed_via  = case when excluded.subscribed then excluded.subscribed_via else n.subscribed_via end,
         unsubscribed_at = case when excluded.subscribed then n.unsubscribed_at else now() end;

  return p_on;
end;
$$;

revoke all on function public.news_state () from public, anon;
revoke all on function public.set_news (boolean, text) from public, anon;
grant execute on function public.news_state () to authenticated;
grant execute on function public.set_news (boolean, text) to authenticated;

-- From the server only ----------------------------------------------------------

-- The link at the bottom of an update. Like the digest's, it only ever turns
-- things off, and it needs no session: it is followed on whatever device the
-- email was opened on.
create or replace function public.news_unsubscribe (p_token uuid)
returns boolean
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_found boolean;
begin
  update public.news_settings
     set subscribed = false,
         unsubscribed_at = case when subscribed then now() else unsubscribed_at end
   where token = p_token
  returning true into v_found;
  return coalesce(v_found, false);
end;
$$;

-- Who may be sent an update: said yes, followed their key, not banned, and at an
-- address that can receive mail. The same rules as the daily email, because an
-- address nobody has proved they read is no address to send news to either.
create or replace function public.news_recipients ()
returns table (profile_id uuid, name citext, email text, token uuid)
language sql
stable
security definer
set search_path = public
as $$
  select p.id, p.name, u.email::text, n.token
    from public.news_settings n
    join public.profiles p on p.id = n.profile_id
    join auth.users u on u.id = p.id
   where n.subscribed
     and p.banned_at is null
     and p.verified_at is not null
     and u.email is not null
     and u.email !~* '(@|\.)(example\.com|example\.net|example\.org)$'
     and u.email !~* '\.(test|example|invalid|localhost)$'
   order by p.id;
$$;

revoke all on function public.news_unsubscribe (uuid) from public, anon, authenticated;
revoke all on function public.news_recipients () from public, anon, authenticated;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.news_unsubscribe (uuid) to service_role;
    grant execute on function public.news_recipients () to service_role;
  end if;
end;
$$;

-- Anything keyed on a profile has to be listed in `forget`, because erasure
-- keeps the row and the cascade never runs. This is now the copy that is live.
create or replace function public.forget (p_name citext)
returns citext
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_id       uuid;
  v_tombname citext;
begin
  select id into v_id from public.profiles where name = p_name;
  if v_id is null then
    raise exception 'no one called %', p_name using errcode = 'no_data_found';
  end if;

  -- Short and random rather than sequential: `deleted_1` next to `deleted_2`
  -- tells you the order people left, which is information about them.
  --
  -- md5 rather than gen_random_bytes because pgcrypto lives in the `extensions`
  -- schema on a hosted project and this function pins search_path to public.
  v_tombname := 'deleted_' || substr(md5(random()::text || clock_timestamp()::text), 1, 8);

  -- Every handle they have ever held goes, including the ones in the history
  -- table. Leaving those behind would let name_changed_hands point back at a
  -- person who asked to be gone.
  delete from public.name_history where profile_id = v_id;

  -- Added with the daily email. Anything keyed on a profile has to be listed
  -- here, because the cascade this schema would otherwise rely on never runs.
  delete from public.notify_settings where profile_id = v_id;

  -- Added with alerts, for the same reason.
  delete from public.push_subscriptions where profile_id = v_id;
  delete from public.push_alerts where profile_id = v_id;

  -- Added with team updates, for the same reason.
  delete from public.news_settings where profile_id = v_id;

  update public.profiles
     set name          = v_tombname,
         name_since    = now(),
         banned_at     = now(),
         banned_reason = 'account closed',
         verified_at   = null
   where id = v_id;

  -- The address is the personal datum that matters most, and it lives in
  -- auth.users rather than here. Overwritten rather than nulled: GoTrue reads
  -- these columns as non-nullable strings, and a null breaks sign-in for
  -- everybody rather than just this row.
  --
  -- On a hosted project auth.users is owned by supabase_auth_admin, which may
  -- refuse this. A half-finished erasure that reported success would be the
  -- worst outcome available, so it warns loudly and names the other route
  -- rather than failing silently or rolling the anonymisation back.
  begin
    update auth.users
       set email              = v_tombname || '@deleted.invalid',
           raw_user_meta_data = '{}'::jsonb,
           raw_app_meta_data  = '{}'::jsonb
     where id = v_id;
  exception
    when insufficient_privilege then
      raise warning 'THE ADDRESS WAS NOT ERASED: this role may not write auth.users. Delete user % through the Auth admin API to finish.', v_id;
  end;

  return v_tombname;
end;
$$;
