-- Alerts say who answered, and where.
--
-- Tested on an iPhone, an alert said "one reply is waiting" and nothing else.
-- The person chose to be told who and where — "wallqa replied in poker/11" —
-- and not what: the words stay off the lock screen. So the claim now returns
-- the names of whoever it is announcing, newest first, and whether they all
-- answered your reply rather than your post. Still no words.
--
-- Everything else is 20261110010000 unchanged: the same filters, the same
-- ten-minute cover per thread, the same twenty an hour.
--
-- Safe in either order with the deploy. The app reads the two new columns when
-- they are there and says "one reply is waiting" when they are not.

-- Dropped because a return type cannot be changed in place. Its grants go with
-- it and are given back below.
drop function if exists public.claim_pushes (integer);

create function public.claim_pushes (p_limit integer default 60)
returns table (
  profile_id uuid,
  post_id    bigint,
  room       citext,
  post_no    integer,
  unread     integer,
  devices    jsonb,
  -- Who is being announced, newest first, each once. Names only, never words.
  authors    text[],
  -- True when every one of them answered your reply rather than your post.
  on_your_reply boolean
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
  owed as (
    select a.person, a.post_id, a.room, a.post_no, a.created_at, a.author_id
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
  ),
  due as (
    select o.person,
           o.post_id,
           (array_agg(o.room))[1] as room,
           min(o.post_no) as post_no,
           max(o.created_at) as created_at,
           (select array_agg(who.name order by who.latest desc)
              from (select pr.name::text as name, max(x.created_at) as latest
                      from owed x
                      join public.profiles pr on pr.id = x.author_id
                     where x.person = o.person and x.post_id = o.post_id
                     group by pr.name) who) as authors,
           bool_and(po.author_id is distinct from o.person) as on_your_reply
      from owed o
      join public.posts po on po.id = o.post_id
     group by o.person, o.post_id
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
           where s.profile_id = c.person),
         c.authors,
         c.on_your_reply
    from chosen c;
end;
$$;

revoke all on function public.claim_pushes (integer) from public, anon, authenticated;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.claim_pushes (integer) to service_role;
  end if;
end;
$$;
