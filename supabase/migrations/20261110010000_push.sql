-- Alerts on your phone when somebody answers you.
--
-- §4.1 leaned "pull-only, no push", in the same section that says "no
-- notification means no reason to return". README §4.1 records why that is
-- reversed. What stays is the shape: you ask for it, it says nothing about what
-- was said or who said it, and everything else is decided here.
--
-- Sending is immediate without a secret anywhere near the database. A new reply
-- makes the database send an empty POST to /api/push/kick. That request proves
-- nothing and asks for nothing: it only makes the server look at `claim_pushes`,
-- which works out for itself who is owed an alert. A forged one finds nothing
-- new. The repository is public and the trigger is in a migration, so anything
-- it sent would have to be worth nothing anyway.
--
-- Nothing sends until somebody fills in `push_settings.kick_url`. It starts
-- empty so a local or preview database cannot signal production.
--
-- Safe in either order with the deploy. The app asks before it offers, and says
-- alerts are not switched on while any of this is missing.

-- pg_net makes web requests from the database. Supabase has it; a plain Postgres
-- does not, and the trigger below copes with its absence.
do $$
begin
  create extension if not exists pg_net;
exception when others then
  raise notice 'pg_net is not available here, so replies will not signal alerts';
end;
$$;

-- One row per browser that said yes. No grants and no policies: the keys in it
-- are what lets somebody send to that phone.
create table if not exists public.push_subscriptions (
  endpoint     text primary key,
  profile_id   uuid not null references public.profiles (id) on delete cascade,
  p256dh       text not null,
  auth         text not null,
  created_at   timestamptz not null default now(),
  last_used_at timestamptz not null default now()
);

create index if not exists push_subscriptions_profile
  on public.push_subscriptions (profile_id, last_used_at desc);

alter table public.push_subscriptions enable row level security;
revoke all on public.push_subscriptions from public, anon, authenticated;

-- What has been sent, which is both the thread cool-down and the hourly ceiling.
create table if not exists public.push_alerts (
  id         bigint generated always as identity primary key,
  profile_id uuid not null references public.profiles (id) on delete cascade,
  post_id    bigint not null references public.posts (id) on delete cascade,
  alerted_at timestamptz not null default now()
);

create index if not exists push_alerts_thread
  on public.push_alerts (profile_id, post_id, alerted_at desc);
create index if not exists push_alerts_recent
  on public.push_alerts (profile_id, alerted_at desc);

alter table public.push_alerts enable row level security;
revoke all on public.push_alerts from public, anon, authenticated;

create table if not exists public.push_settings (
  id             boolean primary key default true check (id),
  kick_url       text,
  window_started timestamptz not null default now(),
  kicks          integer not null default 0
);

insert into public.push_settings (id) values (true) on conflict (id) do nothing;

alter table public.push_settings enable row level security;
revoke all on public.push_settings from public, anon, authenticated;

-- Only addresses real push services hand out. The server POSTs to whatever is
-- stored here, so without this anybody signed in could point it at any URL.
-- `lib/push/endpoints.ts` holds the same list and a test compares the two.
create or replace function public.push_endpoint_ok (p_endpoint text)
returns boolean
language sql
immutable
set search_path = public
as $$
  select char_length(p_endpoint) <= 2048
     and p_endpoint ~ '^https://(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|web\.push\.apple\.com|[a-z0-9-]+\.notify\.windows\.com)/';
$$;

revoke all on function public.push_endpoint_ok (text) from public, anon, authenticated;

-- From the browser ---------------------------------------------------------------

-- Also how the app learns these functions exist at all.
create or replace function public.push_state (p_endpoint text default null)
returns table (verified boolean, devices integer, this_device boolean)
language sql
stable
security definer
set search_path = public
as $$
  select p.verified_at is not null,
         (select count(*)::integer from public.push_subscriptions s where s.profile_id = p.id),
         exists (select 1 from public.push_subscriptions s
                  where s.profile_id = p.id and s.endpoint = p_endpoint)
    from public.profiles p
   where p.id = auth.uid ();
$$;

-- True when a sixth device pushed out the least recently used one.
create or replace function public.push_subscribe (p_endpoint text, p_key text, p_auth text)
returns boolean
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_id       uuid := auth.uid ();
  v_verified timestamptz;
  v_banned   timestamptz;
  v_dropped  integer;
begin
  if v_id is null then
    raise exception 'you have to be signed in for alerts.' using errcode = 'insufficient_privilege';
  end if;

  select verified_at, banned_at into v_verified, v_banned from public.profiles where id = v_id;
  if v_banned is not null then
    raise exception 'this account can’t have alerts.' using errcode = 'insufficient_privilege';
  end if;
  if v_verified is null then
    raise exception 'check your email first, then ask for alerts.' using errcode = 'insufficient_privilege';
  end if;

  if not public.push_endpoint_ok (p_endpoint)
     or char_length(p_key) > 256 or char_length(p_auth) > 256 then
    raise exception 'that isn’t a push service this site can use.' using errcode = 'check_violation';
  end if;

  -- One at a time per account, or two devices at once could both count four.
  perform pg_advisory_xact_lock(hashtext('thewall.push.devices'), hashtext(v_id::text));

  -- A browser that changed hands starts counting from now, so nothing sent
  -- before it was theirs reaches the new owner.
  insert into public.push_subscriptions as s (endpoint, profile_id, p256dh, auth)
  values (p_endpoint, v_id, p_key, p_auth)
  on conflict (endpoint) do update
     set profile_id   = excluded.profile_id,
         p256dh       = excluded.p256dh,
         auth         = excluded.auth,
         created_at   = case when s.profile_id = excluded.profile_id then s.created_at else now() end,
         last_used_at = now();

  delete from public.push_subscriptions
   where endpoint in (
     select s.endpoint from public.push_subscriptions s
      where s.profile_id = v_id
      order by s.last_used_at desc, s.created_at desc
      offset 5
   );
  get diagnostics v_dropped = row_count;
  return v_dropped > 0;
end;
$$;

create or replace function public.push_touch (p_endpoint text)
returns void
language sql
volatile
security definer
set search_path = public
as $$
  update public.push_subscriptions set last_used_at = now()
   where endpoint = p_endpoint and profile_id = auth.uid ();
$$;

create or replace function public.push_unsubscribe (p_endpoint text)
returns void
language sql
volatile
security definer
set search_path = public
as $$
  delete from public.push_subscriptions
   where endpoint = p_endpoint and profile_id = auth.uid ();
$$;

create or replace function public.push_unsubscribe_all ()
returns void
language sql
volatile
security definer
set search_path = public
as $$
  delete from public.push_subscriptions where profile_id = auth.uid ();
$$;

revoke all on function public.push_state (text) from public, anon;
revoke all on function public.push_subscribe (text, text, text) from public, anon;
revoke all on function public.push_touch (text) from public, anon;
revoke all on function public.push_unsubscribe (text) from public, anon;
revoke all on function public.push_unsubscribe_all () from public, anon;
grant execute on function public.push_state (text) to authenticated;
grant execute on function public.push_subscribe (text, text, text) to authenticated;
grant execute on function public.push_touch (text) to authenticated;
grant execute on function public.push_unsubscribe (text) to authenticated;
grant execute on function public.push_unsubscribe_all () to authenticated;

-- From the server only -------------------------------------------------------------

/*
 * Who is owed an alert, marked as sent before anyone sends it.
 *
 * Marked first because two kicks can arrive together and each must not send the
 * other's alerts. A send that then fails loses that alert, and the count at the
 * prompt is still right.
 *
 * It returns no words and no names, so the sender has nothing to leak.
 *
 * One alert per thread per burst: a reply is covered by any alert on its thread
 * sent less than ten minutes before it, or at any time after it. Covered is
 * permanent, so a reply bundled into an alert cannot come back as a late one.
 * Waiting to summarise the burst would need something to fire when it ended.
 *
 * Twenty an hour per person is the abuse ceiling. There is no block or mute, and
 * bundling works per thread, so without it one account replying across twenty
 * posts could buzz a phone twenty times in five minutes, indefinitely.
 *
 * Two hours back is how far a missed signal can be recovered. Anything older
 * waits for `mail` rather than arriving as a surprise.
 */
create or replace function public.claim_pushes (p_limit integer default 60)
returns table (
  profile_id uuid,
  post_id    bigint,
  room       citext,
  post_no    integer,
  unread     integer,
  devices    jsonb
)
language plpgsql
volatile
security definer
set search_path = public
as $$
#variable_conflict use_column
begin
  -- Waits rather than gives up: a kick that arrives during a claim may be for a
  -- reply the claim could not see, and this statement's snapshot comes after.
  perform pg_advisory_xact_lock(hashtext('thewall.push.claim'));

  delete from public.push_alerts where alerted_at < now() - interval '1 day';

  return query
  with subscribers as (
    select s.profile_id, min(s.created_at) as since
      from public.push_subscriptions s
     group by s.profile_id
  ),
  due as (
    select distinct on (a.person, a.post_id)
           a.person, a.post_id, a.room, a.post_no, a.created_at
      from public.answers a
      join subscribers sub on sub.profile_id = a.person
      join public.profiles p on p.id = a.person
     where p.banned_at is null
       and p.verified_at is not null
       and a.created_at > sub.since
       and a.created_at > p.mail_seen_at
       and a.created_at > now() - interval '2 hours'
       and not exists (
         select 1 from public.push_alerts sent
          where sent.profile_id = a.person
            and sent.post_id = a.post_id
            and sent.alerted_at > a.created_at - interval '10 minutes'
       )
     order by a.person, a.post_id, a.created_at desc
  ),
  ranked as (
    select due.*,
           row_number() over (partition by due.person order by due.created_at) as nth,
           (select count(*) from public.push_alerts sent
             where sent.profile_id = due.person
               and sent.alerted_at > now() - interval '1 hour') as used
      from due
  ),
  chosen as (
    select * from ranked where nth + used <= 20 order by created_at limit greatest(p_limit, 0)
  ),
  marked as (
    insert into public.push_alerts (profile_id, post_id)
    select person, post_id from chosen
  )
  select c.person,
         c.post_id,
         c.room,
         c.post_no,
         (select count(*)::integer
            from public.answers x
            join public.profiles pr on pr.id = x.person
           where x.person = c.person and x.created_at > pr.mail_seen_at),
         (select jsonb_agg(jsonb_build_object('endpoint', s.endpoint, 'p256dh', s.p256dh, 'auth', s.auth))
            from public.push_subscriptions s
           where s.profile_id = c.person)
    from chosen c;
end;
$$;

-- A push service saying this address is gone.
create or replace function public.drop_push_endpoint (p_endpoint text)
returns void
language sql
volatile
security definer
set search_path = public
as $$
  delete from public.push_subscriptions where endpoint = p_endpoint;
$$;

-- The kick route is public, so this bounds what anybody can make it do.
create or replace function public.push_kick_allowed ()
returns boolean
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_kicks integer;
begin
  update public.push_settings
     set kicks = case when window_started < now() - interval '1 minute' then 1 else kicks + 1 end,
         window_started = case when window_started < now() - interval '1 minute' then now() else window_started end
   where id
  returning kicks into v_kicks;
  return coalesce(v_kicks, 61) <= 60;
end;
$$;

revoke all on function public.claim_pushes (integer) from public, anon, authenticated;
revoke all on function public.drop_push_endpoint (text) from public, anon, authenticated;
revoke all on function public.push_kick_allowed () from public, anon, authenticated;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.claim_pushes (integer) to service_role;
    grant execute on function public.drop_push_endpoint (text) to service_role;
    grant execute on function public.push_kick_allowed () to service_role;
    grant select on public.push_settings to service_role;
  end if;
end;
$$;

-- The signal ----------------------------------------------------------------------

/*
 * Nothing here may ever stop a reply. Every failure, including pg_net not being
 * installed, ends in the exception handler, and the reply carries on.
 *
 * pg_net only sends once the transaction commits, so a reply that rolls back
 * signals nothing and the server can already see any reply it is told about.
 */
create or replace function public.push_signal ()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_url text;
begin
  begin
    select kick_url into v_url from public.push_settings where id;
    if v_url is null or btrim(v_url) = '' then
      return null;
    end if;

    if exists (
      select 1 from public.push_subscriptions s
       where s.profile_id in (
         select p.author_id from public.posts p where p.id = new.post_id
         union
         select t.author_id from public.replies t
          where t.post_id = new.post_id and t.reply_no = new.to_reply_no
       )
    ) then
      perform net.http_post(
        url := v_url,
        body := '{}'::jsonb,
        headers := jsonb_build_object('content-type', 'application/json'),
        timeout_milliseconds := 5000
      );
    end if;
  exception when others then
    return null;
  end;
  return null;
end;
$$;

revoke all on function public.push_signal () from public, anon, authenticated;

drop trigger if exists replies_push_signal on public.replies;
create trigger replies_push_signal
  after insert on public.replies
  for each row execute function public.push_signal ();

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
