-- An answer to your reply is mail.
--
-- `what mail` says "replies to things you said", and it only ever counted
-- replies to posts you started. So somebody could reply, have that reply
-- answered by number, and never hear about it. Direct answers only: being in a
-- thread does not make every later reply yours.
--
-- The badge, the listing and the daily email each carried their own copy of who
-- a reply is for. It is one view now, and the alerts that come next use it too,
-- so the four cannot disagree.
--
-- Safe in either order with the deploy: nothing in the app changes shape.

create or replace view public.answers as
select p.author_id as person,
       r.id        as reply_id,
       r.post_id,
       p.room_slug as room,
       p.post_no,
       r.author_id,
       r.body,
       r.created_at
  from public.replies r
  join public.posts p on p.id = r.post_id
  join public.rooms rm on rm.slug = p.room_slug
 where r.author_id <> p.author_id
   and r.hidden_at is null
   and p.hidden_at is null
   and rm.hidden_at is null
-- `union`, not `union all`: an answer to your reply under your own post is one
-- piece of mail.
union
select target.author_id,
       r.id,
       r.post_id,
       p.room_slug,
       p.post_no,
       r.author_id,
       r.body,
       r.created_at
  from public.replies r
  join public.replies target on target.post_id = r.post_id and target.reply_no = r.to_reply_no
  join public.posts p on p.id = r.post_id
  join public.rooms rm on rm.slug = p.room_slug
 where r.to_reply_no is not null
   and r.author_id <> target.author_id
   and r.hidden_at is null
   and p.hidden_at is null
   and rm.hidden_at is null;

comment on view public.answers is
  'Who each reply is for: the author of the post, and the author of the reply it '
  'answers. Read only through security definer functions.';

revoke all on public.answers from public, anon, authenticated;

create index if not exists replies_answering
  on public.replies (post_id, to_reply_no)
  where to_reply_no is not null;

create or replace function public.mail ()
returns table (
  room       citext,
  post_no    integer,
  author     citext,
  body       text,
  created_at timestamptz
)
language sql
stable
security definer
set search_path = public
as $$
  select a.room, a.post_no, author.name, a.body, a.created_at
    from public.answers a
    join public.profiles author on author.id = a.author_id
   where a.person = auth.uid ()
     and a.created_at > (select mail_seen_at from public.profiles where id = auth.uid ())
   order by a.created_at desc
   -- Reading is what marks mail read, so a cap that is hit clears replies nobody
   -- saw. The command says so out loud when it is reached.
   limit 100;
$$;

create or replace function public.mail_count ()
returns integer
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(count(*), 0)::integer
    from public.answers a
   where a.person = auth.uid ()
     and a.created_at > (select mail_seen_at from public.profiles where id = auth.uid ());
$$;

-- Everything but the source of the rows is as 20260809000000 left it, and the
-- reasoning for each filter is written there.
create or replace function public.pending_digests ()
returns table (
  profile_id uuid,
  name       citext,
  email      text,
  unread     integer,
  token      uuid
)
language sql
stable
security definer
set search_path = public
as $$
  select p.id,
         p.name,
         u.email::text,
         count(*)::integer,
         n.token
    from public.notify_settings n
    join public.profiles p on p.id = n.profile_id
    join auth.users u on u.id = p.id
    join public.answers a on a.person = p.id
   where n.daily
     and p.banned_at is null
     and p.verified_at is not null
     and u.email is not null
     and u.email !~* '(@|\.)(example\.com|example\.net|example\.org)$'
     and u.email !~* '\.(test|example|invalid|localhost)$'
     and (n.notified_at is null or n.notified_at < now() - interval '20 hours')
     and a.created_at > p.mail_seen_at
   group by p.id, p.name, u.email, n.token, n.notified_at
  having count(*) filter (
    where a.created_at > greatest(p.mail_seen_at, n.notified_at)
  ) > 0;
$$;
