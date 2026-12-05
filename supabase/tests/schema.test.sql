-- Schema tests, run against the real migration.
--
-- These check the two properties the decision document treats as correctness
-- rather than preference — permanent post addresses (§3.4) and a commons that
-- keeps nothing (§3.10) — plus the RLS posture that makes reading anonymous
-- and writing accountable (§3.9).
--
-- Run with: npm run test:db

\set ON_ERROR_STOP on

create schema if not exists tests;

create or replace function tests.ok (condition boolean, what text)
returns void
language plpgsql
as $$
begin
  if condition then
    raise notice '  ok    %', what;
  else
    raise exception 'FAILED: %', what;
  end if;
end;
$$;

create or replace function tests.raises (statement text, what text)
returns void
language plpgsql
as $$
begin
  execute statement;
  raise exception 'FAILED: % (it was allowed)', what;
exception
  when others then
    if sqlerrm like 'FAILED:%' then
      raise;
    end if;
    raise notice '  ok    % [%]', what, left(sqlerrm, 60);
end;
$$;

-- RLS filters an UPDATE rather than rejecting it: a statement aimed at rows you
-- may not touch simply matches nothing. So "you cannot edit that" is checked as
-- "nothing changed", not as an error.
create or replace function tests.changes_nothing (statement text, what text)
returns void
language plpgsql
as $$
declare
  affected integer;
begin
  execute statement;
  get diagnostics affected = row_count;
  if affected = 0 then
    raise notice '  ok    % [0 rows]', what;
  else
    raise exception 'FAILED: % (% rows changed)', what, affected;
  end if;
end;
$$;

-- The assertions themselves run while impersonating anon/authenticated, so
-- those roles need to be able to call them.
grant usage on schema tests to anon, authenticated;
grant execute on all functions in schema tests to anon, authenticated;

-- A real account to act as.
insert into auth.users (id, aud, role, email)
values ('99999999-9999-4999-8999-999999999999', 'authenticated', 'authenticated', 'tester@seed.invalid')
on conflict (id) do nothing;

-- Verified, because these tests are about everything other than verification;
-- the §4.7 rule has its own section at the end.
insert into public.profiles (id, name, verified_at)
values ('99999999-9999-4999-8999-999999999999', 'tester', now())
on conflict (id) do nothing;


\echo ''
\echo '§3.4 — post numbers are permanent addresses, never positions'

begin;
  set local role authenticated;
  set local request.jwt.claim.sub = '99999999-9999-4999-8999-999999999999';

  -- The seed leaves music at 13.
  select tests.ok((public.create_post('music', 'first')).post_no = 13, 'create_post allocates 13');
  select tests.ok((public.create_post('music', 'second')).post_no = 14, 'create_post allocates 14');
  select tests.ok((public.create_post('music', 'third')).post_no = 15, 'create_post allocates 15');
commit;

-- Delete the middle one. Nothing after it may shift.
delete from public.posts where room_slug = 'music' and post_no = 14;

select tests.ok(
  (select body from public.posts where room_slug = 'music' and post_no = 15) = 'third',
  'deleting 14 leaves 15 exactly where it was'
);

begin;
  set local role authenticated;
  set local request.jwt.claim.sub = '99999999-9999-4999-8999-999999999999';
  -- The gap is not refilled: 14 is spent forever.
  select tests.ok((public.create_post('music', 'fourth')).post_no = 16, 'the next post is 16, not the freed 14');
commit;

-- A reply aimed at 15 lands on 15, which is the bug §9 names.
insert into public.replies (post_id, author_id, body)
select id, '99999999-9999-4999-8999-999999999999', 'aimed at fifteen'
  from public.posts where room_slug = 'music' and post_no = 15;

select tests.ok(
  (select p.post_no
     from public.replies r join public.posts p on p.id = r.post_id
    where r.body = 'aimed at fifteen') = 15,
  'a reply to 15 is attached to 15'
);

select tests.ok(
  (select count(*) from (
     select room_slug, post_no from public.posts group by room_slug, post_no having count(*) > 1
   ) dupes) = 0,
  'no room ever holds the same address twice'
);


\echo ''
\echo '§3.10 — commons keeps nothing'

insert into public.posts (room_slug, post_no, author_id, body, created_at)
values ('commons', 99, '99999999-9999-4999-8999-999999999999', 'stale', now() - interval '25 hours');

begin;
  set local role anon;
  select tests.ok(
    (select count(*) from public.posts where room_slug = 'commons' and post_no = 99) = 0,
    'a 25-hour-old commons post is invisible'
  );
  select tests.ok(
    (select count(*) from public.posts where room_slug = 'commons') = 2,
    'the fresh commons posts are still there'
  );
  select tests.ok(
    (select count(*) from public.posts where room_slug = 'music') >= 2,
    'expiry does not touch rooms that keep things'
  );
commit;

begin;
  set local role authenticated;
  set local request.jwt.claim.sub = '99999999-9999-4999-8999-999999999999';
  select tests.raises(
    $sql$insert into public.replies (post_id, author_id, body)
         select id, '99999999-9999-4999-8999-999999999999', 'threading the hallway'
           from public.posts where room_slug = 'commons' limit 1$sql$,
    'commons refuses replies, so it cannot grow threads'
  );
commit;


\echo ''
\echo '§3.9 — reading is anonymous, writing is accountable'

-- Counted as postgres first, then compared as anon.
--
-- This was `= 7`, which is the same sentence as "sees every room" right up
-- until a room is added — and then it is a failing test about nothing, which
-- teaches whoever added the room to edit assertions without reading them. A
-- session setting rather than a temp table, because anon would need a grant on
-- the table and needs nothing to read a GUC.
select set_config(
  'tests.room_count',
  (select count(*)::text from public.rooms where owner_id is null),
  false
);

begin;
  set local role anon;
  select tests.ok(
    (select count(*) from public.rooms where owner_id is null)
      = current_setting('tests.room_count')::int,
    'anonymous readers see every room');
  -- Including the ones that are somebody's wall: a wall is not private, it is
  -- just not in the lobby.
  select tests.ok(
    (select count(*) from public.rooms where owner_id is not null) > 0,
    'and every wall, which is public like everything else here');
  select tests.ok((select count(*) from public.posts) > 0, 'anonymous readers see posts');
  select tests.ok((select count(*) from public.replies) > 0, 'anonymous readers see replies');
  select tests.ok((select count(*) from public.profiles) > 0, 'anonymous readers see who people are');

  select tests.raises(
    $sql$select public.create_post('music', 'anonymous words')$sql$,
    'an anonymous visitor cannot post'
  );
  select tests.raises(
    $sql$insert into public.replies (post_id, author_id, body)
         values ((select id from public.posts limit 1),
                 '99999999-9999-4999-8999-999999999999', 'anonymous reply')$sql$,
    'an anonymous visitor cannot reply'
  );
commit;

begin;
  set local role authenticated;
  set local request.jwt.claim.sub = '99999999-9999-4999-8999-999999999999';

  select tests.raises(
    $sql$insert into public.replies (post_id, author_id, body)
         values ((select id from public.posts where room_slug = 'music' limit 1),
                 '11111111-1111-4111-8111-111111111111', 'signed as someone else')$sql$,
    'you cannot write under another name'
  );

  select tests.raises(
    $sql$insert into public.posts (room_slug, post_no, author_id, body)
         values ('music', 500, '99999999-9999-4999-8999-999999999999', 'hand-numbered')$sql$,
    'nobody may choose their own post number'
  );

  select tests.raises(
    $sql$update public.posts set body = 'edited by a stranger'
          where author_id = '11111111-1111-4111-8111-111111111111'$sql$,
    'you cannot edit someone else''s post'
  );
commit;

select tests.ok(
  (select count(*) from public.posts where body = 'edited by a stranger') = 0,
  'the stranger''s post survived the attempt untouched'
);


\echo ''
\echo 'columns, not just rows — what the grants used to allow'

-- These are the assertions whose absence let two invariants be bypassed from
-- the browser console. Every one targets the user's OWN row: ownership was
-- never the hole, column scope was.

begin;
  set local role authenticated;
  set local request.jwt.claim.sub = '99999999-9999-4999-8999-999999999999';

  select tests.raises(
    $sql$update public.profiles set verified_at = now() where id = auth.uid()$sql$,
    'you cannot verify yourself — the §4.7 gate is not yours to open'
  );

  select tests.raises(
    $sql$update public.profiles set name = 'someone_else' where id = auth.uid()$sql$,
    'you cannot rename yourself at will (§4.6 will add exactly one)'
  );

  select tests.raises(
    $sql$update public.posts set created_at = now() + interval '1 year'
          where author_id = auth.uid()$sql$,
    'you cannot future-date your own post to outlive commons (§3.10)'
  );

  select tests.raises(
    $sql$update public.posts set body = 'quietly rewritten' where author_id = auth.uid()$sql$,
    'you cannot silently rewrite your own post after it was replied to'
  );

  select tests.raises(
    $sql$update public.posts set room_slug = 'poker' where author_id = auth.uid()$sql$,
    'you cannot move your own post to another room'
  );

  select tests.raises(
    $sql$update public.posts set post_no = 999 where author_id = auth.uid()$sql$,
    'you cannot squat an address the allocator has not reached (§3.4)'
  );
commit;

select tests.ok(
  (select count(*) from public.posts
    where created_at > now() + interval '1 hour') = 0,
  'no post anywhere is dated into the future'
);


\echo ''
\echo 'bodies have to be something'

begin;
  set local role authenticated;
  set local request.jwt.claim.sub = '99999999-9999-4999-8999-999999999999';

  select tests.raises(
    $sql$select public.create_post('music', '    ')$sql$,
    'a whitespace-only post is refused rather than eating an address'
  );

  select tests.raises(
    $sql$select public.create_post('music', repeat(E'\n', 200))$sql$,
    'a newline flood is refused — the one griefing primitive this design has'
  );

  select tests.ok(
    (public.create_post('music', E'two\nlines is fine')).post_no is not null,
    'ordinary line breaks still work'
  );
commit;


\echo ''
\echo '§3.11 — the lobby shows proof of life'

begin;
  set local role anon;
  /*
   * By name, and by what is MISSING — not by a count.
   *
   * This said `count(*) ... = 7` and passed for a fortnight while three rooms
   * in the lobby were empty. A count answers "how many worked", which is the
   * same number whether seven of seven worked or seven of ten, so adding
   * crypto, movies and feedback to `rooms` without adding anything to say in
   * them moved the answer from right to right.
   *
   * What §5 actually asks is that *none* is empty, so that is what is asserted:
   * the set of curated rooms with nothing to show, which must be empty and
   * which names the offender when it is not. This is the rule already written
   * down here after the last time — assert sets by name, never counts.
   *
   * Found by generating supabase/setup.sql and running it against a blank
   * database, which prints a post count per room. No test could see it: the
   * fixtures had content for all three.
   */
  select tests.ok(
    not exists (
      select 1 from public.room_overview where latest_body is null
    ),
    'no room in the lobby is empty — ' || coalesce(
      (select string_agg(slug::text, ', ' order by slug)
         from public.room_overview where latest_body is null),
      'none are')
  );
  select tests.ok(
    (select latest_author from public.room_overview where slug = 'music') is not null,
    'the lobby can say who said it'
  );
  -- The view must not become a way around the policies it reads from.
  select tests.ok(
    (select latest_body from public.room_overview where slug = 'commons') is distinct from 'stale',
    'an expired commons post never surfaces in the lobby'
  );
commit;


\echo ''
\echo '§4.3 — replies are flat, permanently'

select tests.ok(
  (select count(*) from information_schema.columns
    where table_schema = 'public' and table_name = 'replies'
      and column_name in ('parent_id', 'reply_to', 'depth')) = 0,
  'replies carry no parent pointer, so threading cannot appear by accident'
);


\echo ''
\echo '§4.7 (revised) — one contribution, then check your email'

insert into auth.users (id, aud, role, email)
values ('88888888-8888-4888-8888-888888888888', 'authenticated', 'authenticated', 'newcomer@seed.invalid')
on conflict (id) do nothing;

-- Deliberately no verified_at: this is someone who just signed up.
insert into public.profiles (id, name)
values ('88888888-8888-4888-8888-888888888888', 'newcomer')
on conflict (id) do nothing;

begin;
  set local role authenticated;
  set local request.jwt.claim.sub = '88888888-8888-4888-8888-888888888888';

  -- §3.9 is untouched: the held sentence goes through.
  select tests.ok(
    (public.create_post('music', 'the thing i was trying to say')).post_no is not null,
    'an unverified newcomer''s first post goes through'
  );

  select tests.raises(
    $sql$select public.create_post('music', 'and another thing')$sql$,
    'the second one asks them to check their email'
  );

  select tests.raises(
    $sql$insert into public.replies (post_id, author_id, body)
         values ((select id from public.posts where room_slug = 'music' limit 1),
                 '88888888-8888-4888-8888-888888888888', 'a reply instead')$sql$,
    'and so does replying — the free contribution is one, not one of each'
  );
commit;

-- They click the link.
update public.profiles set verified_at = now()
 where id = '88888888-8888-4888-8888-888888888888';

begin;
  set local role authenticated;
  set local request.jwt.claim.sub = '88888888-8888-4888-8888-888888888888';

  select tests.ok(
    (public.create_post('music', 'now that i am verified')).post_no is not null,
    'verifying lets them carry on'
  );

  select tests.ok(
    (select count(*) from public.replies where author_id = '88888888-8888-4888-8888-888888888888') = 0,
    'the refused reply was never written'
  );
commit;

select tests.ok(
  (select count(*) from public.posts
    where author_id = '88888888-8888-4888-8888-888888888888') = 2,
  'exactly the two posts that were allowed exist'
);

\echo ''
\echo '§4.1 — mail is replies to you, that you have not read'

-- jameson wrote music/12. tester replies to it; jameson should have mail.
begin;
  set local role authenticated;
  set local request.jwt.claim.sub = '99999999-9999-4999-8999-999999999999';
  -- Through `create_reply`, which is the only door a browser has now. The
  -- direct insert grant is gone: a reply has a number within its post, and a
  -- number has to be allocated somewhere that two people cannot race.
  select public.create_reply('music'::citext, 12, 'a reply that should show up as mail');
commit;

begin;
  set local role authenticated;
  set local request.jwt.claim.sub = '11111111-1111-4111-8111-111111111111';

  select tests.ok(public.mail_count() >= 1, 'a reply to your post is mail');

  select tests.ok(
    (select count(*) from public.mail() where body = 'a reply that should show up as mail') = 1,
    'and it comes back with the words'
  );

  select tests.ok(
    (select room || '/' || post_no from public.mail()
      where body = 'a reply that should show up as mail') = 'music/12',
    'carrying the address to walk to — a notification you cannot reach is an alert'
  );
commit;

-- Reading is the only signal there is, since §4.1 is pull-only.
begin;
  set local role authenticated;
  set local request.jwt.claim.sub = '11111111-1111-4111-8111-111111111111';
  select public.mark_mail_seen();
  select tests.ok(public.mail_count() = 0, 'reading it clears the count');
commit;

begin;
  set local role authenticated;
  set local request.jwt.claim.sub = '99999999-9999-4999-8999-999999999999';
  -- The replier is not the recipient.
  select tests.ok(
    (select count(*) from public.mail() where body = 'a reply that should show up as mail') = 0,
    'your own reply is not mail for you'
  );
commit;

begin;
  set local role authenticated;
  set local request.jwt.claim.sub = '22222222-2222-4222-8222-222222222222';
  select tests.ok(
    (select count(*) from public.mail() where body = 'a reply that should show up as mail') = 0,
    'and it is nobody else''s mail either'
  );
commit;

begin;
  set local role anon;
  select tests.raises(
    $sql$select public.mail_count()$sql$,
    'a guest has no mail to read'
  );
commit;


\echo ''
\echo '§6 — the manual kill switch, and nothing destroyed by using it'

-- Somebody to remove, with a post that other people have replied to. That is
-- the case the whole design of this turns on: the wrong lever takes their
-- neighbours' words with it.
insert into auth.users (id, aud, role, email)
values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'authenticated', 'authenticated', 'nuisance@seed.invalid')
on conflict (id) do nothing;
insert into public.profiles (id, name, verified_at)
values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'nuisance', now())
on conflict (id) do nothing;

insert into public.posts (room_slug, post_no, author_id, body)
values ('poker', 900, 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'something worth removing');

insert into public.replies (post_id, author_id, body)
select id, '99999999-9999-4999-8999-999999999999', 'a bystander answering'
  from public.posts where room_slug = 'poker' and post_no = 900;

select tests.ok(public.hide_post('poker', 900) = 1, 'hide_post hides exactly one post');

begin;
  set local role anon;
  select tests.ok(
    (select count(*) from public.posts where room_slug = 'poker' and post_no = 900) = 0,
    'a hidden post is gone for readers'
  );
  select tests.ok(
    (select count(*) from public.replies where body = 'a bystander answering') = 0,
    'and so is the conversation under it'
  );
commit;

-- The point of a soft delete: the bystander's words are still there.
select tests.ok(
  (select count(*) from public.replies where body = 'a bystander answering') = 1,
  'but nothing was destroyed — the reply is still in the table'
);

-- A hidden post cannot be found, so an insert that looks it up matches nothing
-- and is refused only in the sense that it wrote nothing. The claim worth
-- testing is the other one: somebody who kept the internal id is stopped by the
-- policy itself, not by being unable to see it.
create table if not exists tests.ids (k text primary key, v bigint);
grant select on tests.ids to anon, authenticated;
insert into tests.ids (k, v)
select 'hidden_post', id from public.posts where room_slug = 'poker' and post_no = 900
on conflict (k) do update set v = excluded.v;

begin;
  set local role authenticated;
  set local request.jwt.claim.sub = '99999999-9999-4999-8999-999999999999';
  select tests.raises(
    $sql$insert into public.replies (post_id, author_id, body)
         values ((select v from tests.ids where k = 'hidden_post'),
                 '99999999-9999-4999-8999-999999999999', 'still talking')$sql$,
    'a hidden post cannot be replied to, even by someone who kept its id'
  );
commit;

select tests.ok(public.hide_post('poker', 900, false) = 1, 'unhiding puts it back');

begin;
  set local role anon;
  select tests.ok(
    (select count(*) from public.posts where room_slug = 'poker' and post_no = 900) = 1,
    'the post returns'
  );
  select tests.ok(
    (select count(*) from public.replies where body = 'a bystander answering') = 1,
    'with the conversation it had'
  );
commit;

-- §3.4 — hiding is not deleting, and neither one moves an address.
select public.hide_post('poker', 900);
select tests.ok(
  (select count(*) from public.posts where room_slug = 'poker' and post_no = 900) = 1,
  'a hidden post keeps its row, so nothing after it renumbers'
);
select tests.raises(
  $sql$insert into public.posts (room_slug, post_no, author_id, body)
       values ('poker', 900, '99999999-9999-4999-8999-999999999999', 'taking the empty seat')$sql$,
  'and it keeps its address, which cannot be reissued while it is hidden'
);
select public.hide_post('poker', 900, false);

\echo ''
\echo '§6 — banning somebody keeps their name and their neighbors'

select tests.ok(
  public.ban('nuisance', 'flooding poker') = 1,
  'ban hides what they said, and says how much'
);

begin;
  set local role authenticated;
  set local request.jwt.claim.sub = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

  select tests.raises(
    $sql$select public.create_post('poker', 'back again')$sql$,
    'a banned account cannot post'
  );
  select tests.raises(
    $sql$insert into public.replies (post_id, author_id, body)
         select id, 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'back again'
           from public.posts where room_slug = 'music' and post_no = 12$sql$,
    'or reply'
  );
commit;

select tests.ok(
  (select count(*) from public.profiles where name = 'nuisance') = 1,
  'the account is still there — the name stays reserved and dead (§4.6)'
);

-- The reply was written by the bystander, not by the banned account, so it must
-- survive the ban. Deleting the account would have cascaded it away.
select tests.ok(
  (select count(*) from public.replies where body = 'a bystander answering') = 1,
  'and nobody else lost what they wrote'
);

select tests.ok(public.unban('nuisance') = 1, 'unban restores what ban hid');

begin;
  set local role authenticated;
  set local request.jwt.claim.sub = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  select tests.ok(
    (public.create_post('poker', 'trying again politely')).post_no is not null,
    'and lets them speak again'
  );
commit;

begin;
  set local role authenticated;
  set local request.jwt.claim.sub = '99999999-9999-4999-8999-999999999999';
  select tests.raises($sql$select public.ban('nuisance')$sql$, 'the levers are not reachable by a signed-in user');
commit;

begin;
  set local role anon;
  select tests.raises($sql$select public.hide_room('poker')$sql$, 'nor by anyone reading');
commit;

\echo ''
\echo '§6 — hiding a whole room'

select tests.ok(public.hide_room('latenight') = 1, 'hide_room hides it');

begin;
  set local role anon;
  select tests.ok(
    (select count(*) from public.rooms where slug = 'latenight') = 0,
    'a hidden room does not exist for readers'
  );
  select tests.ok(
    (select count(*) from public.posts where room_slug = 'latenight') = 0,
    'and neither does anything inside it'
  );
  select tests.ok(
    (select count(*) from public.room_overview where slug = 'latenight') = 0,
    'and it is not in the lobby'
  );
commit;

begin;
  set local role authenticated;
  set local request.jwt.claim.sub = '99999999-9999-4999-8999-999999999999';
  -- create_post is security definer, so the read policy does not protect it.
  -- Anyone who remembered the name could otherwise keep posting into it.
  select tests.raises(
    $sql$select public.create_post('latenight', 'anyone still awake')$sql$,
    'and nobody who remembers the name can post into it'
  );
commit;

select public.hide_room('latenight', false);

\echo ''
\echo '§4.2 — decay rules, written and not enabled'

select tests.ok(
  public.archive_quiet_rooms(interval '1 second') > 0,
  'a room nobody has posted in goes quiet'
);

begin;
  set local role anon;
  select tests.ok(
    (select count(*) from public.room_overview where slug = 'latenight') = 0,
    'an archived room drops out of the lobby'
  );
  select tests.ok(
    (select count(*) from public.rooms where slug = 'latenight') = 1,
    'but is still reachable by name — archived, not deleted'
  );
  select tests.ok(
    (select count(*) from public.posts where room_slug = 'latenight') > 0,
    'and everything in it is still readable'
  );
commit;

begin;
  set local role authenticated;
  set local request.jwt.claim.sub = '99999999-9999-4999-8999-999999999999';
  select public.create_post('latenight', 'still awake, as it happens');
commit;

begin;
  set local role anon;
  select tests.ok(
    (select count(*) from public.room_overview where slug = 'latenight') = 1,
    'and saying something in it brings it back'
  );
commit;

-- Commons is empty by design every morning (§3.10); archiving the front door
-- would be a bug, not decay.
select tests.ok(
  (select archived_at from public.rooms where slug = 'commons') is null,
  'commons is never archived for being quiet'
);

\echo ''
\echo 'a rate limit on saying things, which there was none of'

insert into auth.users (id, aud, role, email)
values ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'authenticated', 'authenticated', 'flood@seed.invalid')
on conflict (id) do nothing;
insert into public.profiles (id, name, verified_at)
values ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'flood', now())
on conflict (id) do nothing;

begin;
  set local role authenticated;
  set local request.jwt.claim.sub = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

  -- Nineteen posts and one reply: twenty contributions, which is the whole
  -- allowance, and it has to be one allowance rather than two.
  select public.create_post('poker', 'flooding ' || g) from generate_series(1, 19) g;

  select public.create_reply('music'::citext, 12, 'and a reply');

  select tests.raises(
    $sql$select public.create_post('poker', 'and one more')$sql$,
    'the twenty-first contribution in five minutes is refused'
  );
  select tests.raises(
    $sql$insert into public.replies (post_id, author_id, body)
         select id, 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'or a reply'
           from public.posts where room_slug = 'music' and post_no = 12$sql$,
    'and replying does not have its own separate allowance'
  );
commit;

-- The window is what makes it a rate limit rather than a quota.
update public.posts   set created_at = created_at - interval '10 minutes' where author_id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
update public.replies set created_at = created_at - interval '10 minutes' where author_id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

begin;
  set local role authenticated;
  set local request.jwt.claim.sub = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  select tests.ok(
    (public.create_post('poker', 'later, calmly')).post_no is not null,
    'and once the window passes they can speak again'
  );
commit;

\echo ''
\echo '§4.7 — the gate holds inside a single statement, not just between them'

insert into auth.users (id, aud, role, email)
values ('66666666-6666-4666-8666-666666666666', 'authenticated', 'authenticated', 'batch@seed.invalid')
on conflict (id) do nothing;
insert into public.profiles (id, name)
values ('66666666-6666-4666-8666-666666666666', 'batch')
on conflict (id) do nothing;

begin;
  set local role authenticated;
  set local request.jwt.claim.sub = '66666666-6666-4666-8666-666666666666';

  -- may_contribute was STABLE, so every call in one statement read the snapshot
  -- taken before it began and each of them saw an account that had written
  -- nothing. One free contribution became as many as fitted in a select.
  select tests.raises(
    $sql$select public.create_post('poker', 'batched ' || g) from generate_series(1, 3) g$sql$,
    'three posts in one statement cannot all be the free one'
  );
commit;

select tests.ok(
  (select count(*) from public.posts where author_id = '66666666-6666-4666-8666-666666666666') = 0,
  'and the statement that tried it wrote nothing at all'
);

\echo ''
\echo '§4.6 revised — rename as often as you like, and the old name goes free'

insert into auth.users (id, aud, role, email)
values ('dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'authenticated', 'authenticated', 'renamer@seed.invalid')
on conflict (id) do nothing;
insert into public.profiles (id, name, verified_at)
values ('dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'firstname', now())
on conflict (id) do nothing;

begin;
  set local role authenticated;
  set local request.jwt.claim.sub = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';

  select tests.ok(public.change_name('secondname') = 'secondname', 'change_name changes it');

  -- Unlimited is the whole revision: the second one has to work as easily.
  select tests.ok(public.change_name('thirdname') = 'thirdname', 'and again, with no cap');

  select tests.raises(
    $sql$select public.change_name('tester')$sql$,
    'a name somebody is using is refused'
  );

  select tests.raises(
    $sql$select public.change_name('thirdname')$sql$,
    'and so is the one you already have'
  );
commit;

-- Attribution follows the person, not the post. This is the consequence the
-- prompt states out loud when you rename, and it is why it is worth asserting.
begin;
  set local role authenticated;
  set local request.jwt.claim.sub = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
  select public.create_post('kitchen', 'said under the third name');
commit;

select tests.ok(
  (select a.name from public.posts p join public.profiles a on a.id = p.author_id
    where p.body = 'said under the third name') = 'thirdname',
  'everything they said carries the name they have now'
);

-- Nobody may change a name any other way: there is no UPDATE grant on profiles,
-- which is what makes the history record impossible to route around.
begin;
  set local role authenticated;
  set local request.jwt.claim.sub = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
  select tests.raises(
    $sql$update public.profiles set name = 'sneaky' where id = auth.uid()$sql$,
    'and the only door to a rename is the one that records it'
  );
commit;

\echo ''
\echo 'a released name is free, and whoever takes it is disclosed'

select tests.ok(
  public.name_changed_hands('firstname') is null,
  'a released name nobody has taken yet warns about nothing'
);

-- Somebody else picks it up. This is the case the doc's "old name stays
-- reserved and dead" was written to prevent, now allowed on purpose.
insert into auth.users (id, aud, role, email)
values ('eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', 'authenticated', 'authenticated', 'taker@seed.invalid')
on conflict (id) do nothing;
insert into public.profiles (id, name, verified_at)
values ('eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', 'firstname', now())
on conflict (id) do nothing;

select tests.ok(
  public.name_changed_hands('firstname') is not null,
  'once somebody else takes it, the profile says the name changed hands'
);

-- The disclosure is a date and never a person. Publishing whose it was would
-- make renaming useless to the one person §4.6 exists for.
begin;
  set local role anon;
  select tests.raises(
    $sql$select count(*) from public.name_history$sql$,
    'and nobody can read who held it before'
  );
commit;

begin;
  set local role authenticated;
  set local request.jwt.claim.sub = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
  select tests.raises(
    $sql$select count(*) from public.name_history$sql$,
    'not even signed in'
  );
commit;

select tests.ok(
  public.name_changed_hands('thirdname') is null,
  'and renaming away from a name you still hold is not a change of hands'
);

\echo ''
\echo 'renaming is gated by the same things saying anything is'

begin;
  set local role anon;
  select tests.raises($sql$select public.change_name('anonymous')$sql$, 'a guest cannot rename');
commit;

select public.ban('thirdname', 'testing');
begin;
  set local role authenticated;
  set local request.jwt.claim.sub = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
  select tests.raises(
    $sql$select public.change_name('escaping')$sql$,
    'and a banned account cannot rename its way out of it'
  );
commit;
select public.unban('thirdname');

\echo ''
\echo 'erasure — the address goes, the conversation around it does not'

insert into public.replies (post_id, author_id, body)
select id, '99999999-9999-4999-8999-999999999999', 'somebody else answering the leaver'
  from public.posts where body = 'said under the third name';

select tests.ok(
  public.forget('thirdname') like 'deleted_%',
  'forget returns the handle that is now nobody'
);

select tests.ok(
  (select count(*) from public.profiles where name = 'thirdname') = 0,
  'the name they used is gone'
);

select tests.ok(
  (select count(*) from public.name_history
    where profile_id = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd') = 0,
  'and so is every name they ever held'
);

select tests.ok(
  public.name_changed_hands('firstname') is null,
  'so nothing can point back at them through a name they released'
);

select tests.ok(
  (select email from auth.users where id = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd')
    like '%@deleted.invalid',
  'the address is overwritten, not left behind'
);

-- The reason this is anonymisation rather than a delete: the cascade would
-- have taken this with it, and it was written by somebody who did not leave.
select tests.ok(
  (select count(*) from public.replies where body = 'somebody else answering the leaver') = 1,
  'the reply somebody else wrote is still there'
);

select tests.ok(
  (select count(*) from public.posts where body = 'said under the third name') = 1,
  'and so is the post it hangs off — taking it down is a separate request'
);

begin;
  set local role authenticated;
  set local request.jwt.claim.sub = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
  select tests.raises(
    $sql$select public.create_post('kitchen', 'back from the dead')$sql$,
    'a closed account cannot post'
  );
commit;

begin;
  set local role authenticated;
  set local request.jwt.claim.sub = '99999999-9999-4999-8999-999999999999';
  select tests.raises($sql$select public.forget('tester')$sql$, 'erasure is not a lever users hold');
commit;

\echo ''
\echo 'walls — §3.10 reversed, and the geography kept anyway'

insert into auth.users (id, aud, role, email)
values ('ffffffff-ffff-4fff-8fff-ffffffffffff', 'authenticated', 'authenticated', 'waller@seed.invalid')
on conflict (id) do nothing;
insert into public.profiles (id, name, verified_at)
values ('ffffffff-ffff-4fff-8fff-ffffffffffff', 'waller', now())
on conflict (id) do nothing;

begin;
  set local role authenticated;
  set local request.jwt.claim.sub = 'ffffffff-ffff-4fff-8fff-ffffffffffff';

  -- Made on first use, not at signup: everybody starting with an empty room
  -- they never asked for is the §5 failure mode, once per account.
  select tests.ok(
    (public.create_post('~waller', 'the first thing on my wall')).post_no = 1,
    'a wall is created by putting something on it'
  );
  select tests.ok(
    (public.create_post('~waller', 'and a second')).post_no = 2,
    'and it allocates addresses like any other room (§3.4)'
  );
commit;

select tests.ok(
  (select owner_id from public.rooms where slug = '~waller')
    = 'ffffffff-ffff-4fff-8fff-ffffffffffff',
  'the wall belongs to them'
);

-- §4.2 — forty rooms with three people each kills the feeling, and a room per
-- person is exactly that. A wall is reached through its owner, never browsed.
begin;
  set local role anon;
  select tests.ok(
    (select count(*) from public.room_overview where slug = '~waller') = 0,
    'and it is not in the lobby'
  );
  select tests.ok(
    (select count(*) from public.posts where room_slug = '~waller') = 2,
    'but everything on it is public, like everything else here'
  );
commit;

\echo ''
\echo 'a wall is yours to start things on, and everyone else’s to answer'

begin;
  set local role authenticated;
  set local request.jwt.claim.sub = '99999999-9999-4999-8999-999999999999';

  select tests.raises(
    $sql$select public.create_post('~waller', 'posting on your wall as if it were mine')$sql$,
    'somebody else cannot post to your wall'
  );

  -- The whole point of it being a wall rather than a diary.
  select public.create_reply('~waller'::citext, 1, 'answering on somebody''s wall');
commit;

select tests.ok(
  (select count(*) from public.replies where body = 'answering on somebody''s wall') = 1,
  'but anybody may reply to what is on it'
);

begin;
  set local role authenticated;
  set local request.jwt.claim.sub = '99999999-9999-4999-8999-999999999999';
  select tests.raises(
    $sql$select public.create_post('~nobodyatall', 'a wall for somebody who is not me')$sql$,
    'and nobody can make a wall in another name'
  );
commit;

\echo ''
\echo 'a wall follows its owner’s name (§4.6)'

begin;
  set local role authenticated;
  set local request.jwt.claim.sub = 'ffffffff-ffff-4fff-8fff-ffffffffffff';
  select public.change_name('walled');
commit;

select tests.ok(
  (select count(*) from public.rooms where slug = '~walled') = 1,
  'renaming moves the wall to the new address'
);
select tests.ok(
  (select count(*) from public.posts where room_slug = '~walled') = 2,
  'and every post on it comes along — the address is a name, and names move'
);
select tests.ok(
  (select count(*) from public.rooms where slug = '~waller') = 0,
  'nothing is left at the old one'
);

-- One each, and it has to look like what it is.
select tests.raises(
  $sql$insert into public.rooms (slug, gloss, ephemeral, owner_id)
       values ('~walled2', 'a second wall', false, 'ffffffff-ffff-4fff-8fff-ffffffffffff')$sql$,
  'nobody gets two walls'
);
select tests.raises(
  $sql$insert into public.rooms (slug, gloss, ephemeral, owner_id)
       values ('sneaky', 'a wall pretending to be a room', false, '99999999-9999-4999-8999-999999999999')$sql$,
  'a wall cannot be disguised as a room'
);
select tests.raises(
  $sql$insert into public.rooms (slug, gloss, ephemeral) values ('~orphan', 'a wall with no owner', false)$sql$,
  'and a room cannot be disguised as a wall'
);

-- §4.2 — room creation is closed, and closed means from the browser.
--
-- Every assertion above runs as the owner and tests a *constraint*. That is a
-- different question from what somebody with the anon key and a signed-in
-- session can do, and answering the first as though it settled the second is
-- exactly how the verified_at bypass shipped: a row policy says whose row it
-- is and nothing about which verbs anyone holds.
begin;
  set local role authenticated;
  set local request.jwt.claim.sub = '99999999-9999-4999-8999-999999999999';

  select tests.raises(
    $sql$insert into public.rooms (slug, gloss, ephemeral, sort_order)
         values ('mine', 'a room i made from the console', false, 99)$sql$,
    'a signed-in user cannot open a room'
  );
  -- `raises`, not `changes_nothing`. An UPDATE the policy filters matches no
  -- rows and succeeds quietly; these are refused outright, because there is no
  -- UPDATE grant on rooms for anybody. That is the stronger of the two answers
  -- and worth asserting as the stronger one — if a grant is ever added, this
  -- fails rather than passing on a policy that might have holes in it.
  select tests.raises(
    $sql$update public.rooms set gloss = 'mine now' where slug = 'music'$sql$,
    'nor rewrite what a room is for'
  );
  select tests.raises(
    $sql$update public.rooms set owner_id = '99999999-9999-4999-8999-999999999999'
          where slug = 'music'$sql$,
    'nor claim one as a wall, which would take it out of the lobby'
  );
  select tests.raises(
    $sql$delete from public.rooms where slug = 'music'$sql$,
    'nor close one'
  );

  -- The one path that does create a room from a user action, held to its shape:
  -- it is reachable only through create_post, only for a `~` slug, and only for
  -- your own name. Every other spelling is "no room called that".
  select tests.raises(
    $sql$select public.create_post('brandnew', 'a room by writing to it')$sql$,
    'and posting to a name that is not a room does not conjure one'
  );
commit;

select tests.ok(
  (select count(*) from public.rooms where slug in ('mine', 'brandnew')) = 0,
  'none of that left a room behind'
);
select tests.ok(
  (select gloss from public.rooms where slug = 'music') = 'what you are listening to',
  'and music is still what it was'
);

\echo ''
\echo '§4.2, reopened — anybody verified may make a room, three a week'

-- An unverified account, because "you may post once before checking your email"
-- (§4.7) must not extend to opening a permanent address in a shared space.
insert into auth.users (
  id, instance_id, aud, role, email, encrypted_password, email_confirmed_at,
  confirmation_token, recovery_token, email_change, email_change_token_new,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
values ('cccccccc-cccc-4ccc-8ccc-cccccccccccc', '00000000-0000-0000-0000-000000000000',
        'authenticated', 'authenticated', 'unverified@seed.invalid', '', now(),
        '', '', '', '', '{}'::jsonb, '{}'::jsonb, now(), now())
on conflict (id) do nothing;
insert into public.profiles (id, name) values ('cccccccc-cccc-4ccc-8ccc-cccccccccccc', 'unverified')
on conflict (id) do nothing;

begin;
  set local role authenticated;
  set local request.jwt.claim.sub = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
  select tests.raises(
    $sql$select public.create_room('mine'::citext, 'a room by somebody who never followed the key')$sql$,
    'an unverified account cannot make a room'
  );
commit;

begin;
  set local role authenticated;
  set local request.jwt.claim.sub = '99999999-9999-4999-8999-999999999999';

  -- Every name rule, each with its own message rather than one constraint.
  select tests.raises(
    $sql$select public.create_room('terms'::citext, 'what the rules are')$sql$,
    'a reserved name is refused, and says which route owns it'
  );
  select tests.raises(
    $sql$select public.create_room('a'::citext, 'too short a name')$sql$,
    'a one-character name is refused'
  );
  select tests.raises(
    $sql$select public.create_room('~someone'::citext, 'a wall in disguise')$sql$,
    'a ~ name is refused — that spelling belongs to walls'
  );
  select tests.raises(
    $sql$select public.create_room('music'::citext, 'a second music')$sql$,
    'a name already taken is refused'
  );
  select tests.raises(
    $sql$select public.create_room('marisol'::citext, 'a room wearing a person''s name')$sql$,
    'somebody''s name is not available as a room'
  );
  select tests.raises(
    $sql$select public.create_room('garden'::citext, 'x')$sql$,
    'and a room with no gloss is refused — the lobby is built out of them'
  );

  select tests.ok(
    public.create_room('garden'::citext, 'what you are growing') = 'garden',
    'a verified account makes a room'
  );
  -- Not owner_id. That column means "this is their wall" and carries a `~`
  -- address; making a room does not make it yours.
  select tests.ok(
    (select owner_id from public.rooms where slug = 'garden') is null,
    'without making it theirs — a room has no owner'
  );

  select tests.ok(
    public.create_room('cycling'::citext, 'two wheels and a headwind') = 'cycling',
    'a second is fine'
  );
  select tests.ok(
    public.create_room('film'::citext, 'what you watched') = 'film',
    'and a third'
  );
  select tests.raises(
    $sql$select public.create_room('books'::citext, 'what you are reading')$sql$,
    'the fourth this week is refused'
  );
commit;

-- As the owner, because `created_by` is deliberately unreadable by the browser
-- — asserted below, and the reason this one cannot sit in the block above.
select tests.ok(
  (select created_by from public.rooms where slug = 'garden')
    = '99999999-9999-4999-8999-999999999999',
  'and it records who opened it'
);

-- The bypass that defeated the §4.7 gate, aimed at this one. A STABLE function
-- reads the snapshot from the start of the statement, so all twenty-five calls
-- would see "no rooms yet" and all twenty-five would be allowed.
begin;
  set local role authenticated;
  set local request.jwt.claim.sub = '44444444-4444-4444-8444-444444444444';
  select tests.raises(
    $sql$select public.create_room(('flood' || g)::citext, 'a room number ' || g)
           from generate_series(1, 25) g$sql$,
    'twenty-five in one statement is still three'
  );
commit;

select tests.ok(
  (select count(*) from public.rooms where slug like 'flood%') = 0,
  'and the whole statement rolled back, so none of them exist'
);

\echo ''
\echo '§4.2 — the lobby is what the warning is about, so the lobby is what is defended'

-- An earlier block ran `archive_quiet_rooms(interval '1 second')` to prove the
-- manual decay lever works, which left most of the seeded rooms archived. These
-- assertions are about the *automatic* fade in the lobby query, so they start
-- from an un-archived building rather than inheriting that one.
update public.rooms set archived_at = null;

-- The furniture, by name.
--
-- This counted them (`= 7`), which meant adding a room made a passing test fail
-- for no reason and a *removed* one could be hidden by a newly added one. The
-- set is what matters: these exact rooms are the ones that are always there,
-- and the lobby reading the same each time you walk in is the whole of §3.11's
-- argument.
select tests.ok(
  (select array_agg(slug::text order by sort_order) from public.room_overview where curated)
    = array['commons', 'music', 'builders', 'poker', 'kitchen', 'latenight',
            'crypto', 'movies', 'feedback', 'feed'],
  'the curated rooms are all in the lobby, in the order the seed sets'
);
select tests.ok(
  (select count(*) from public.room_overview where not curated) = 3,
  'and so are the new ones, while they are new'
);

-- Fade: a user room with nothing said in it for a fortnight leaves the listing.
update public.rooms set created_at = now() - interval '15 days' where slug = 'film';

select tests.ok(
  not exists (select 1 from public.room_overview where slug = 'film'),
  'a room nobody has been in for a fortnight leaves the lobby'
);
select tests.ok(
  exists (select 1 from public.rooms where slug = 'film' and hidden_at is null),
  'but it is still there, and still answers to its name'
);
select tests.ok(
  exists (select 1 from public.find_rooms('film') where slug = 'film' and not in_lobby),
  'and search still finds it, saying it is quiet'
);
select tests.ok(
  (select count(*) from public.room_overview where curated)
    = (select count(*) from public.rooms where curated and hidden_at is null),
  'a curated room never fades, however quiet'
);

-- Who opened a room is not public.
--
-- `grant select on public.rooms` is table-wide, so adding created_by handed
-- every column to anon and authenticated alike — the same shape as the bug that
-- made verified_at settable from a browser console, where a row policy answers
-- "whose row" and nothing answers "which columns". It is shown nowhere in the
-- interface, and "a room has no owner" is meant to be true of the data.
begin;
  set local role authenticated;
  set local request.jwt.claim.sub = '55555555-5555-4555-8555-555555555555';

  select tests.raises(
    $sql$select created_by from public.rooms where slug = 'garden'$sql$,
    'who opened a room is not readable from the browser'
  );
  -- And everything the interface actually needs still is.
  select tests.ok(
    (select gloss from public.rooms where slug = 'garden') = 'what you are growing',
    'while the room itself reads exactly as before'
  );
  select tests.ok(
    (select count(*) from public.room_overview) > 0,
    'and the lobby still answers'
  );
commit;

-- `curated` is its own column and not `created_by is null`, and this is why.
-- created_by is `on delete set null`, so erasing whoever opened a room would
-- otherwise promote it to furniture: permanently in the lobby, never fading,
-- chosen by nobody.
update public.rooms set created_by = null where slug = 'cycling';

select tests.ok(
  (select curated from public.rooms where slug = 'cycling') = false,
  'a room whose creator was erased does not become curated'
);
update public.rooms set created_at = now() - interval '20 days' where slug = 'cycling';
select tests.ok(
  not exists (select 1 from public.room_overview where slug = 'cycling'),
  'and it still fades when it goes quiet, like the user room it is'
);

-- The other direction — a seeded *name* that exists because somebody typed
-- `make builders` rather than because the seed inserted it — cannot be tested
-- from here, and the attempt is recorded because it looked like it could.
--
-- This file runs against a database built migrations-then-seed, and the seed
-- ends with `update ... set curated = true where created_by is null`. That
-- statement runs last and fixes every seeded room, so the broken state never
-- exists here however it is provoked: un-curating a room inside a migration is
-- undone before the first assertion. Three assertions were written, all passed,
-- and none of them failed when the repair they were guarding was deleted.
--
-- The guard that does bite is `furniture.test.ts`, which reads the seed and the
-- migration and checks the permanent set is named in both.

-- A banned account asking for a room gets told it is banned, rather than being
-- sent to look for an email that would not have helped.
--
-- Banned as the owner, because `authenticated` has no update on profiles at all
-- — which is itself asserted further up, and is why a first draft of this block
-- failed with "permission denied" rather than proving anything.
update public.profiles set banned_at = now() where id = '99999999-9999-4999-8999-999999999999';

begin;
  set local role authenticated;
  set local request.jwt.claim.sub = '99999999-9999-4999-8999-999999999999';
  select tests.raises(
    $sql$select public.create_room('banned'::citext, 'a room from a banned account')$sql$,
    'a banned account is refused, and not told to check its email'
  );
commit;
update public.profiles set banned_at = null where id = '99999999-9999-4999-8999-999999999999';

\echo ''
\echo 'finding a room, and finding what was said in one'

select tests.ok(
  exists (select 1 from public.find_rooms('growing') where slug = 'garden'),
  'a room is findable by what it is for, not only by its name'
);
select tests.ok(
  not exists (select 1 from public.find_rooms('marisol') where slug::text like '~%'),
  'a wall is never a room search result'
);
select tests.ok(
  (select count(*) from public.find_rooms('100%')) = 0,
  'a % in the term is a literal %, not a wildcard that matches everything'
);

-- The hole that mattered most: `find` read the posts table and therefore never
-- returned a single reply, on a site whose shape is a post and a flat list of
-- answers (§4.3).
select tests.ok(
  exists (select 1 from public.search_said('law of bicycles') where is_reply),
  'search reaches replies'
);
select tests.ok(
  (select room || '/' || post_no from public.search_said('law of bicycles') limit 1) = 'builders/2',
  'and a reply carries the address of the post it is under, since it has none of its own'
);
-- QA: a post and a reply under it both read `builders/2`, which looked like
-- the same line twice. The reply's own number is what tells them apart.
select tests.ok(
  (select reply_no from public.search_said('law of bicycles') where is_reply limit 1)
    = (select r.reply_no from public.replies r where r.body ilike '%law of bicycles%' limit 1),
  'a reply hit says which reply it is'
);
select tests.ok(
  not exists (select 1 from public.search_said(null, null, null, null, 50) where not is_reply and reply_no is not null)
  and not exists (select 1 from public.search_said(null, null, null, null, 50) where is_reply and reply_no is null),
  'and only replies carry a reply number'
);
select tests.ok(
  not exists (select 1 from public.search_said('super keeps saying')),
  'commons is never searchable — nothing there has an address to go to'
);
select tests.ok(
  exists (select 1 from public.search_said(null, '~walled'::citext)),
  'a wall is searchable, because it is a room'
);
select tests.ok(
  (select count(*) from public.search_said('100%')) = 0,
  'and a % in the term is a literal there too'
);

\echo ''
\echo '§4.1 — the kill switch reaches the inbox'

-- Mail is the one surface that reaches out and taps somebody on the shoulder,
-- and it was the one surface hiding did not reach: neither mail() nor
-- mail_count() looked at hidden_at, on the reply, the post or the room. So
-- hiding abuse — or banning whoever wrote it, which hides everything they said
-- — left it sitting in the target's inbox, still counted, still delivered.
insert into public.posts (room_slug, post_no, author_id, body)
values ('music', 900, '99999999-9999-4999-8999-999999999999', 'something to be replied to')
on conflict do nothing;

insert into public.replies (post_id, author_id, body)
select p.id, '22222222-2222-4222-8222-222222222222', 'a reply that will be hidden'
  from public.posts p where p.room_slug = 'music' and p.post_no = 900;

update public.profiles set mail_seen_at = now() - interval '1 day'
 where id = '99999999-9999-4999-8999-999999999999';

begin;
  set local role authenticated;
  set local request.jwt.claim.sub = '99999999-9999-4999-8999-999999999999';
  select tests.ok(
    (select count(*) from public.mail() where body = 'a reply that will be hidden') = 1,
    'a reply arrives in the inbox of whoever it answers'
  );
  select tests.ok(public.mail_count() >= 1, 'and is counted');
commit;

update public.replies set hidden_at = now() where body = 'a reply that will be hidden';

begin;
  set local role authenticated;
  set local request.jwt.claim.sub = '99999999-9999-4999-8999-999999999999';
  select tests.ok(
    not exists (select 1 from public.mail() where body = 'a reply that will be hidden'),
    'hiding it takes it out of the inbox'
  );
  select tests.ok(public.mail_count() = 0, 'and out of the count, which has to agree');
commit;

-- A reply under a hidden post is a notification pointing at nothing.
update public.replies set hidden_at = null where body = 'a reply that will be hidden';
update public.posts set hidden_at = now() where room_slug = 'music' and post_no = 900;

begin;
  set local role authenticated;
  set local request.jwt.claim.sub = '99999999-9999-4999-8999-999999999999';
  select tests.ok(
    not exists (select 1 from public.mail() where body = 'a reply that will be hidden'),
    'hiding the post it hangs under takes it out too'
  );
commit;

-- And a closed room is gone for everybody, including whoever was notified.
update public.posts set hidden_at = null where room_slug = 'music' and post_no = 900;
select public.hide_room('music');

begin;
  set local role authenticated;
  set local request.jwt.claim.sub = '99999999-9999-4999-8999-999999999999';
  select tests.ok(
    not exists (select 1 from public.mail() where body = 'a reply that will be hidden'),
    'closing the room takes it out as well'
  );
  select tests.ok(public.mail_count() = 0, 'and the count still agrees');
commit;

select public.hide_room('music', false);
delete from public.replies where body = 'a reply that will be hidden';
delete from public.posts where room_slug = 'music' and post_no = 900;

\echo ''
\echo 'agreeing to the terms is recorded, and cannot be forged'

-- The record is written by the signup route under the service role, on the same
-- statement that creates the account. What matters here is the other half: that
-- nothing lets a browser write or rewrite it. A consent record a user controls
-- is not a consent record.
begin;
  set local role authenticated;
  set local request.jwt.claim.sub = '99999999-9999-4999-8999-999999999999';

  select tests.raises(
    $sql$update public.profiles set terms_accepted_at = now()
          where id = '99999999-9999-4999-8999-999999999999'$sql$,
    'nobody can record their own agreement'
  );
  select tests.raises(
    $sql$update public.profiles set terms_version = 'whatever i like'
          where id = '99999999-9999-4999-8999-999999999999'$sql$,
    'nor change which version they agreed to'
  );
  -- Readable, though: it is your own data, and "what did I agree to, and when"
  -- is a question somebody is entitled to ask.
  select tests.ok(
    (select count(*) from public.profiles
      where id = '99999999-9999-4999-8999-999999999999') = 1,
    'while your own row still reads'
  );
commit;

select tests.ok(
  (select terms_accepted_at from public.profiles
    where id = '99999999-9999-4999-8999-999999999999') is null,
  'and an account made before the record existed is null, not backdated'
);

\echo ''
\echo 'columns, on the way in as well as on the way out'

-- The UPDATE half of this was closed long ago; INSERT was left table-wide, and
-- it is the same hole. A session with no profile row could create one with any
-- column set — verified_at included — and walk through the §4.7 gate without an
-- inbox. A session with no profile row is reachable: this app always creates it
-- server-side, but the anon key can talk to GoTrue's own signup endpoint, which
-- makes a user and no profile.
insert into auth.users (
  id, instance_id, aud, role, email, encrypted_password, email_confirmed_at,
  confirmation_token, recovery_token, email_change, email_change_token_new,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
values ('eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', '00000000-0000-0000-0000-000000000000',
        'authenticated', 'authenticated', 'noprofile@seed.invalid', '', now(),
        '', '', '', '', '{}'::jsonb, '{}'::jsonb, now(), now())
on conflict (id) do nothing;

begin;
  set local role authenticated;
  set local request.jwt.claim.sub = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';

  select tests.raises(
    $sql$insert into public.profiles (id, name, verified_at)
         values ('eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', 'selfmade', now())$sql$,
    'nobody can insert themselves a profile, verified or otherwise'
  );
commit;

select tests.ok(
  not exists (select 1 from public.profiles where name = 'selfmade'),
  'and none was made'
);

begin;
  set local role authenticated;
  set local request.jwt.claim.sub = '99999999-9999-4999-8999-999999999999';

  /*
   * The column-scoped insert grant on `replies` is gone, and this asserts the
   * stronger thing that replaced it: `authenticated` cannot write this table at
   * all. `create_reply` is the only door.
   *
   * The grant used to allow (post_id, author_id, body) and nothing else, which
   * kept `created_at` and `hidden_at` out of a caller's hands — a reply dated
   * next year sits in an inbox permanently (§4.1), and a pre-hidden one is the
   * operator's column being set on the way in. Those are still refused, now by
   * there being nothing to refuse with.
   *
   * Why it changed: a reply has a number within its post now, and a number has
   * to be allocated somewhere two people cannot race for it.
   */
  select tests.raises(
    $sql$insert into public.replies (post_id, author_id, body)
         select id, '99999999-9999-4999-8999-999999999999', 'straight in'
           from public.posts where room_slug = 'music' limit 1$sql$,
    'a browser cannot write a reply directly at all any more'
  );
  select tests.raises(
    $sql$insert into public.replies (post_id, author_id, body, created_at)
         select id, '99999999-9999-4999-8999-999999999999', 'from the future',
                now() + interval '1 year'
           from public.posts where room_slug = 'music' limit 1$sql$,
    'nor choose when their own reply was written'
  );
  select tests.raises(
    $sql$insert into public.replies (post_id, author_id, body, hidden_at)
         select id, '99999999-9999-4999-8999-999999999999', 'pre-hidden', now()
           from public.posts where room_slug = 'music' limit 1$sql$,
    'nor set the operator''s column on the way in'
  );

  -- And the door that is open still works.
  select public.create_reply('music'::citext, 12, 'an ordinary reply');
  select tests.ok(
    exists (select 1 from public.replies where body = 'an ordinary reply'),
    'while an ordinary reply, through create_reply, is unaffected'
  );
commit;

select tests.ok(
  not has_table_privilege('authenticated', 'public.replies', 'insert'),
  'and the grant it used to need is gone rather than narrowed'
);

delete from public.replies where body = 'an ordinary reply';

\echo ''
\echo '§4.3, revisited — a reply you can answer'

/*
 * "I want to be able to reply to replies."
 *
 * §4.3 gave replies no address, which is why there was nothing to answer. That
 * half is reversed; the half about nesting is not. A reply is numbered within
 * its post — `music/12` still addresses the whole conversation — and
 * `to_reply_no` is a pointer for reading, never a parent in a tree.
 */
\set answerer '99999999-9999-4999-8999-999999999999'

insert into public.posts (room_slug, post_no, author_id, body)
select 'music', 960, '11111111-1111-4111-8111-111111111111'::uuid, 'a post with a conversation under it'
 where not exists (select 1 from public.posts where room_slug = 'music' and post_no = 960);

begin;
  set local role authenticated;
  set local request.jwt.claim.sub = :'answerer';

  select tests.ok(
    public.create_reply('music'::citext, 960, 'the first answer') = 1,
    'the first reply on a post is 1'
  );
  select tests.ok(
    public.create_reply('music'::citext, 960, 'the second answer') = 2,
    'and they count up within the post, not across the site'
  );
  select tests.ok(
    public.create_reply('music'::citext, 960, 'answering the first one', 1) = 3,
    'answering a reply is still just the next reply'
  );
commit;

select tests.ok(
  (select to_reply_no from public.replies r
     join public.posts p on p.id = r.post_id
    where p.room_slug = 'music' and p.post_no = 960 and r.reply_no = 3) = 1,
  'and it records which one it answers'
);
select tests.ok(
  (select to_reply_no from public.replies r
     join public.posts p on p.id = r.post_id
    where p.room_slug = 'music' and p.post_no = 960 and r.reply_no = 1) is null,
  'while one that answers the post itself points at nothing'
);

-- Numbering is per post. A second post's replies start at 1 again, or the
-- number on screen would be a global counter wearing a local number's clothes.
insert into public.posts (room_slug, post_no, author_id, body)
select 'music', 961, '11111111-1111-4111-8111-111111111111'::uuid, 'a different post'
 where not exists (select 1 from public.posts where room_slug = 'music' and post_no = 961);

begin;
  set local role authenticated;
  set local request.jwt.claim.sub = :'answerer';
  select tests.ok(
    public.create_reply('music'::citext, 961, 'first here too') = 1,
    'a different post starts at 1 again'
  );
commit;

/*
 * An address is never reused, one level down (§3.4). The allocator lives on the
 * post rather than being derived from max(reply_no), because a hidden reply
 * leaves a gap that max cannot see — and handing the next person an address
 * somebody else already had is how a thread starts pointing at the wrong words.
 */
update public.replies r
   set hidden_at = now()
  from public.posts p
 where p.id = r.post_id and p.room_slug = 'music' and p.post_no = 960 and r.reply_no = 3;

begin;
  set local role authenticated;
  set local request.jwt.claim.sub = :'answerer';
  select tests.ok(
    public.create_reply('music'::citext, 960, 'after one was hidden') = 4,
    'hiding reply 3 does not free the number 3'
  );
commit;

-- A pointer at a reply that is not there is dropped rather than refused: the
-- same trade a room's `from_room` makes, and for the same reason — losing
-- somebody's sentence over a mistyped label is the worse outcome.
begin;
  set local role authenticated;
  set local request.jwt.claim.sub = :'answerer';
  select tests.ok(
    public.create_reply('music'::citext, 960, 'answering nothing', 99) = 5,
    'a pointer at a reply that does not exist still writes the reply'
  );
commit;

select tests.ok(
  (select to_reply_no from public.replies r
     join public.posts p on p.id = r.post_id
    where p.room_slug = 'music' and p.post_no = 960 and r.reply_no = 5) is null,
  'with the pointer dropped, rather than pointing at nothing'
);

-- And a pointer at a hidden reply is dropped too, or the operator's lever
-- leaves an arrow aimed at words nobody can read.
begin;
  set local role authenticated;
  set local request.jwt.claim.sub = :'answerer';
  select public.create_reply('music'::citext, 960, 'answering the hidden one', 3);
commit;

select tests.ok(
  (select to_reply_no from public.replies r
     join public.posts p on p.id = r.post_id
    where p.room_slug = 'music' and p.post_no = 960 and r.reply_no = 6) is null,
  'a pointer at a hidden reply is dropped as well'
);

/*
 * Every gate `create_post` has, one level down.
 *
 * A purpose-made account rather than one of the ones above, because §4.7 allows
 * exactly one free contribution before asking for the email — so whether an
 * existing unverified account is refused depends on what it has already done
 * earlier in this file. This one spends its free contribution first, which is
 * what makes the refusal about verification rather than about arithmetic.
 */
insert into auth.users (id, aud, role, email)
values ('c1c1c1c1-c1c1-4c1c-8c1c-c1c1c1c1c1c1', 'authenticated', 'authenticated', 'unproved@deliverable.seed')
on conflict (id) do nothing;
insert into public.profiles (id, name)
values ('c1c1c1c1-c1c1-4c1c-8c1c-c1c1c1c1c1c1', 'unproved')
on conflict (id) do nothing;

begin;
  set local role authenticated;
  set local request.jwt.claim.sub = 'c1c1c1c1-c1c1-4c1c-8c1c-c1c1c1c1c1c1';

  select tests.ok(
    public.create_reply('music'::citext, 960, 'the one free contribution') > 0,
    'an unverified account gets its one free contribution here too (§4.7)'
  );
  select tests.raises(
    $sql$select public.create_reply('music'::citext, 960, 'and a second')$sql$,
    'and the second is stopped at the same gate as a post'
  );
commit;

begin;
  set local role anon;
  select tests.raises(
    $sql$select public.create_reply('music'::citext, 960, 'from nobody')$sql$,
    'and a signed-out reader cannot reach it at all'
  );
commit;

select tests.ok(
  not has_function_privilege('anon', 'public.create_reply(citext, integer, text, integer)', 'execute'),
  'which is a grant, not a check that could be forgotten'
);

delete from public.replies r using public.posts p
 where p.id = r.post_id and p.room_slug = 'music' and p.post_no in (960, 961);
delete from public.posts where room_slug = 'music' and post_no in (960, 961);

\echo ''
\echo 'feed — every wall in one place, and nothing of its own'

select tests.ok(
  exists (select 1 from public.room_overview where slug = 'feed'),
  'feed is in the lobby, which is what lets the walls stay out of it'
);
select tests.ok(
  (select curated from public.rooms where slug = 'feed'),
  'and never fades, whatever it is holding'
);

-- The lobby line for it comes from the walls, not from feed's own posts, of
-- which there are none. Without that it reads "quiet in here" under a room that
-- is not — the §5 failure mode, on the busiest thing on the site.
select tests.ok(
  (select latest_body from public.room_overview where slug = 'feed') is not null,
  'its lobby line comes from the walls, since it has no posts of its own'
);
select tests.ok(
  (select count(*) from public.posts where room_slug = 'feed') = 0,
  'and it really has none'
);

select tests.ok(
  (select count(*) from public.wall_feed()) >= 2,
  'the feed shows what is on the walls'
);
select tests.ok(
  not exists (select 1 from public.wall_feed() where room::text not like '~%'),
  'and only walls — a room post is not wall content'
);
select tests.ok(
  (select room::text from public.wall_feed() limit 1) like '~%',
  'every line carries the wall it is on, because a bare number is ambiguous'
);

begin;
  set local role authenticated;
  set local request.jwt.claim.sub = '99999999-9999-4999-8999-999999999999';
  -- A post addressed to feed would sit in a room that shows everything except
  -- itself, with an address nobody could reason about.
  select tests.raises(
    $sql$select public.create_post('feed', 'this should not land')$sql$,
    'nothing can be posted into the feed'
  );
  -- Rewriting create_post to add that refusal is the sort of edit that quietly
  -- loses a branch, so the two it must not lose are checked right here.
  select tests.ok(
    (public.create_post('music', 'still works after the rewrite')).post_no > 0,
    'and an ordinary room still takes one'
  );
  select tests.raises(
    $sql$select public.create_post('nosuchroom', 'nowhere')$sql$,
    'and a room that is not there still says so'
  );
commit;

-- The lobby line and the feed itself must agree about what they are showing.
select tests.ok(
  (select latest_body from public.room_overview where slug = 'feed')
    = (select body from public.wall_feed() limit 1),
  'the lobby line for feed is the newest thing the feed itself shows'
);

-- Moderation reaches it, like everywhere else.
insert into public.posts (room_slug, post_no, author_id, body)
select '~walled', 99, owner_id, 'a wall post to hide'
  from public.rooms where slug = '~walled';

select tests.ok(
  exists (select 1 from public.wall_feed() where body = 'a wall post to hide'),
  'a wall post reaches the feed'
);
update public.posts set hidden_at = now() where body = 'a wall post to hide';
select tests.ok(
  not exists (select 1 from public.wall_feed() where body = 'a wall post to hide'),
  'and hiding it takes it out of the feed too'
);
delete from public.posts where body = 'a wall post to hide';

-- Decay is about rooms going cold. A quiet wall is a person who has not posted
-- lately, which is not a problem and not anybody's to tidy up.
select public.archive_quiet_rooms(interval '1 second');
select tests.ok(
  (select archived_at from public.rooms where slug = '~walled') is null,
  'a quiet wall is never archived'
);

-- Every lever in §7 still reaches it, because a wall is a room.
select tests.ok(public.hide_post('~walled', 1) = 1, 'the kill switch reaches a wall');
begin;
  set local role anon;
  select tests.ok(
    (select count(*) from public.posts where room_slug = '~walled' and post_no = 1) = 0,
    'and hiding works there exactly as it does anywhere'
  );
commit;
select public.hide_post('~walled', 1, false);

\echo ''
\echo '§4.1, decided differently — one email a day, unless you say otherwise'

\set jameson '11111111-1111-4111-8111-111111111111'
\set marisol '22222222-2222-4222-8222-222222222222'

/*
 * A person with an address that can actually receive mail.
 *
 * These tests used jameson, and jameson is one of the seeded five — his address
 * is `jameson@seed.invalid`, a TLD the standards reserve so it can never
 * resolve. Once `pending_digests` learned to skip undeliverable addresses, "is
 * this person due an email" became permanently false for him, and half this
 * section failed.
 *
 * Which is the guard working, not the guard being wrong: a test that asserts
 * mail is due to an address nothing can deliver to was asserting something the
 * site must never do. So the subject moves to somebody real, and jameson keeps
 * the two assertions that are *about* being undeliverable, further down.
 */
-- `.seed` is not a real TLD and not a reserved one, which is the whole point:
-- the filter has to accept it. `example.test` was the first attempt and is
-- reserved twice over — that is how easy it is to write a "real" address that
-- the thing under test correctly refuses.
insert into auth.users (id, aud, role, email)
values ('b1b1b1b1-b1b1-4b1b-8b1b-b1b1b1b1b1b1', 'authenticated', 'authenticated', 'reachable@deliverable.seed')
on conflict (id) do nothing;
insert into public.profiles (id, name, verified_at)
values ('b1b1b1b1-b1b1-4b1b-8b1b-b1b1b1b1b1b1', 'reachable', now())
on conflict (id) do nothing;
\set reachable 'b1b1b1b1-b1b1-4b1b-8b1b-b1b1b1b1b1b1'

-- A post of jameson's and a fresh reply to it, rather than the seeded pair.
-- `mail_seen_at` defaults to when the profile row was made, and the seed
-- backdates its content, so everything shipped with the site is already read —
-- which is right, and makes it useless for testing "waiting".
insert into public.posts (room_slug, post_no, author_id, body)
select 'music', 900, :'reachable'::uuid, 'a post of reachable''s, with something waiting on it'
 where not exists (select 1 from public.posts where room_slug = 'music' and post_no = 900);

insert into public.replies (post_id, author_id, body)
select id, :'marisol'::uuid, 'a reply that has not been read'
  from public.posts where room_slug = 'music' and post_no = 900;

/*
 * On by default now, and the assertions below are the whole of what that means
 * — because "on by default" is one sentence and four separate things have to be
 * true for it to be safe.
 *
 * Everybody has a row, and it says on. The absence of a row used to mean off;
 * it now means nothing at all, because there is a trigger making one.
 */
select tests.ok(
  (select count(*) from public.notify_settings)
    = (select count(*) from public.profiles where banned_at is null),
  'everybody with an account has a setting, rather than nobody'
);
select tests.ok(
  not exists (
    select 1 from public.notify_settings n
      join public.profiles p on p.id = n.profile_id
     where not n.daily
  ),
  'and it is on for all of them — nobody has turned it off yet'
);

-- A profile made from here gets one too. The trigger is why this cannot be
-- forgotten by a route: signup is not the only thing that makes a profile, and
-- a second path that skipped this would leave somebody silently unreachable.
insert into auth.users (id, aud, role, email)
values ('a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1', 'authenticated', 'authenticated', 'fresh@seed.invalid')
on conflict (id) do nothing;
insert into public.profiles (id, name, verified_at)
values ('a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1', 'freshface', now())
on conflict (id) do nothing;

select tests.ok(
  (select daily from public.notify_settings
    where profile_id = 'a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1'::uuid) = true,
  'a brand new account is on without asking'
);
select tests.ok(
  (select token from public.notify_settings
    where profile_id = 'a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1'::uuid) is not null,
  'and has an unsubscribe token, so its first email can be stopped'
);

/*
 * The guard that makes defaulting on defensible rather than rude, and the one
 * to break first if this is ever revisited: nothing is sent to an address until
 * somebody has followed a key that arrived in it.
 *
 * Being on and being unverified is a normal state — you are enrolled from the
 * moment the account exists, and the account exists before the key is followed.
 * What must not happen is mail going to an address a stranger typed into a
 * signup box.
 */
insert into auth.users (id, aud, role, email)
-- Deliverable on purpose. On a reserved TLD this account would be skipped by
-- the address filter, and the assertion below would pass whether or not the
-- verified gate existed — a test proving the wrong thing.
values ('a2a2a2a2-a2a2-4a2a-8a2a-a2a2a2a2a2a2', 'authenticated', 'authenticated', 'unproven@deliverable.seed')
on conflict (id) do nothing;
insert into public.profiles (id, name)
values ('a2a2a2a2-a2a2-4a2a-8a2a-a2a2a2a2a2a2', 'unproven')
on conflict (id) do nothing;

insert into public.posts (room_slug, post_no, author_id, body)
select 'music', 901, 'a2a2a2a2-a2a2-4a2a-8a2a-a2a2a2a2a2a2'::uuid, 'a post by somebody who never followed the key'
 where not exists (select 1 from public.posts where room_slug = 'music' and post_no = 901);
insert into public.replies (post_id, author_id, body)
select id, :'marisol'::uuid, 'an answer they will never be emailed about'
  from public.posts where room_slug = 'music' and post_no = 901;

select tests.ok(
  (select daily from public.notify_settings
    where profile_id = 'a2a2a2a2-a2a2-4a2a-8a2a-a2a2a2a2a2a2'::uuid) = true,
  'an unverified account is on, like everybody else'
);
select tests.ok(
  not exists (
    select 1 from public.pending_digests()
     where profile_id = 'a2a2a2a2-a2a2-4a2a-8a2a-a2a2a2a2a2a2'::uuid
  ),
  'and is sent nothing, because nobody has proved they can read that address'
);

-- The table is not readable from a browser. Every column in it is one somebody
-- would rather not publish, and the unsubscribe token is one nobody else may
-- have at all.
select tests.ok(
  not has_table_privilege('anon', 'public.notify_settings', 'select'),
  'anon cannot read who gets email, or their unsubscribe token'
);
select tests.ok(
  not has_table_privilege('authenticated', 'public.notify_settings', 'select'),
  'and neither can a signed-in reader'
);
select tests.ok(
  not has_table_privilege('authenticated', 'public.notify_settings', 'update'),
  'nor turn it on for somebody else by writing the row directly'
);
select tests.ok(
  not has_function_privilege('authenticated', 'public.pending_digests()', 'execute'),
  'and cannot ask the site for every address on it'
);

begin;
  set local role authenticated;
  set local request.jwt.claim.sub = :'reachable';

  select tests.ok(public.notify_state() = true, 'it is on without being asked for');

  /*
   * Off, and then still off. This is the assertion the whole migration turns
   * on: a default flip must never re-enable somebody who said no.
   *
   * It cannot here, and not by being careful — `set_notify(false)` writes a row
   * saying false rather than deleting one, so "off" is a stored fact and only
   * the absence of a fact becomes on. If off were ever implemented as a delete,
   * the trigger and the backfill would both undo it, and this is what would
   * notice.
   */
  select tests.ok(public.set_notify(false) = false, 'and can be turned off');
  select tests.ok(public.notify_state() = false, 'which sticks');
  select tests.ok(public.set_notify(true) = true, 'and back on');
  select tests.ok(public.notify_state() = true, 'which also sticks');
commit;

select tests.ok(
  exists (select 1 from public.notify_settings
           where profile_id = :'reachable'::uuid),
  'turning it off leaves a row saying so, rather than removing the row'
);

select tests.ok(
  (select count(*) from public.pending_digests() where profile_id = :'reachable'::uuid) = 1,
  'somebody with replies waiting is due an email'
);
select tests.ok(
  (select unread from public.pending_digests() where profile_id = :'reachable'::uuid) > 0,
  'and it says how many'
);

-- The number in the email and the number in the badge are the same number, or
-- an email saying "3 replies" opens onto an empty `mail`.
-- Read as postgres, compared as jameson. `pending_digests` is service-role
-- only, so calling it inside the role block is exactly what the revoke above
-- forbids — which is how the first version of this assertion failed, and is
-- worth leaving written down: the guard caught its own test.
select set_config(
  'tests.digest_unread',
  (select unread::text from public.pending_digests() where profile_id = :'reachable'::uuid),
  false
);

begin;
  set local role authenticated;
  set local request.jwt.claim.sub = :'reachable';
  select tests.ok(
    public.mail_count() = current_setting('tests.digest_unread')::int,
    'the digest count is the badge count, filter for filter'
  );
commit;

/*
 * This used to assert `count(*) = 1` — "nobody who did not ask is in the list",
 * which was the point of an opt-in and is meaningless now that everybody is in
 * by default. Replaced rather than deleted, because the *inverse* is the
 * assertion the new default lives or dies on: somebody who said no is sent
 * nothing, however much is piled up waiting for them.
 *
 * A purpose-made person with purpose-made mail, rather than one of the seed
 * five. Their replies are backdated and `mail_seen_at` defaults to when the
 * profile row was made, so everything shipped with the site counts as already
 * read — which is right, and makes the seed useless for testing "waiting". That
 * is the lesson this file learned the hard way once already: three attempts at
 * the digest test passed against a broken function because seeded people have
 * replies at assorted ages.
 */
insert into auth.users (id, aud, role, email)
values ('a3a3a3a3-a3a3-4a3a-8a3a-a3a3a3a3a3a3', 'authenticated', 'authenticated', 'optout@deliverable.seed')
on conflict (id) do nothing;
insert into public.profiles (id, name, verified_at)
values ('a3a3a3a3-a3a3-4a3a-8a3a-a3a3a3a3a3a3', 'optout', now())
on conflict (id) do nothing;

insert into public.posts (room_slug, post_no, author_id, body)
select 'music', 902, 'a3a3a3a3-a3a3-4a3a-8a3a-a3a3a3a3a3a3'::uuid, 'a post belonging to somebody who wants no email'
 where not exists (select 1 from public.posts where room_slug = 'music' and post_no = 902);
insert into public.replies (post_id, author_id, body)
select id, :'marisol'::uuid, 'an answer that is genuinely waiting'
  from public.posts where room_slug = 'music' and post_no = 902;

select tests.ok(
  exists (select 1 from public.pending_digests()
           where profile_id = 'a3a3a3a3-a3a3-4a3a-8a3a-a3a3a3a3a3a3'::uuid),
  'they are due an email without ever having asked for one'
);

begin;
  set local role authenticated;
  set local request.jwt.claim.sub = 'a3a3a3a3-a3a3-4a3a-8a3a-a3a3a3a3a3a3';
  select tests.ok(public.set_notify(false) = false, 'and they can say no');
commit;

select tests.ok(
  not exists (select 1 from public.pending_digests()
               where profile_id = 'a3a3a3a3-a3a3-4a3a-8a3a-a3a3a3a3a3a3'::uuid),
  'after which they are sent nothing, however much is waiting'
);

-- And the link in the email does the same without a session, which is the only
-- way an unsubscribe link is not a lie.
update public.notify_settings set daily = true
 where profile_id = 'a3a3a3a3-a3a3-4a3a-8a3a-a3a3a3a3a3a3'::uuid;
select tests.ok(
  public.unsubscribe(
    (select token from public.notify_settings
      where profile_id = 'a3a3a3a3-a3a3-4a3a-8a3a-a3a3a3a3a3a3'::uuid)
  ),
  'the token at the bottom of the email turns it off too'
);
select tests.ok(
  not exists (select 1 from public.pending_digests()
               where profile_id = 'a3a3a3a3-a3a3-4a3a-8a3a-a3a3a3a3a3a3'::uuid),
  'and that stops the mail just as surely'
);
select tests.ok(
  public.unsubscribe(
    (select token from public.notify_settings where profile_id = :'marisol'::uuid)
  ),
  'the token in the email turns it off too'
);
select tests.ok(
  not exists (select 1 from public.pending_digests() where profile_id = :'marisol'::uuid),
  'and that also stops the mail'
);
update public.notify_settings set daily = true where profile_id = :'marisol'::uuid;

-- One a day, and the stamp is what enforces it.
select tests.ok(
  public.mark_digested(array[:'reachable'::uuid]) = 1,
  'sending stamps the person who was sent to'
);
select tests.ok(
  not exists (select 1 from public.pending_digests() where profile_id = :'reachable'::uuid),
  'and they are not due again the same day'
);
update public.notify_settings set notified_at = now() - interval '25 hours';
select tests.ok(
  exists (select 1 from public.pending_digests() where profile_id = :'reachable'::uuid),
  'but they are tomorrow'
);

-- The same pile does not get emailed about twice ------------------------------
--
-- The one that made this a nag rather than a notification. Somebody who is sent
-- a digest and never reads their mail still has those replies waiting
-- tomorrow — and the first version of `pending_digests` gated only on unread,
-- so it sent the identical email every day for as long as the pile sat there.
-- That is exactly what `notify`'s own output promises it does not do.
--
-- Its own person, because everybody in the seed has replies at assorted recent
-- ages and none of the ones above could isolate this. The first three attempts
-- at this assertion all passed against the broken function.
insert into auth.users (id, email)
values ('77777777-7777-4777-8777-777777777777', 'quiet@deliverable.seed')
on conflict (id) do nothing;
insert into public.profiles (id, name, verified_at, mail_seen_at)
values ('77777777-7777-4777-8777-777777777777', 'quiet', now(), now() - interval '10 days')
on conflict (id) do nothing;
insert into public.posts (room_slug, post_no, author_id, body, created_at)
values ('music', 950, '77777777-7777-4777-8777-777777777777', 'a post of quiet''s', now() - interval '9 days');
insert into public.replies (post_id, author_id, body, created_at)
select id, :'marisol'::uuid, 'answered days ago, never read', now() - interval '3 days'
  from public.posts where room_slug = 'music' and post_no = 950;

-- Emailed yesterday, about that reply.
--
-- An upsert rather than an insert: the row already exists, put there by the
-- trigger the moment the profile was made. What this is setting is
-- `notified_at`, which is the only part of it this test cares about.
insert into public.notify_settings (profile_id, daily, notified_at)
values ('77777777-7777-4777-8777-777777777777', true, now() - interval '25 hours')
on conflict (profile_id) do update
  set daily = excluded.daily, notified_at = excluded.notified_at;

select tests.ok(
  not exists (
    select 1 from public.pending_digests()
     where profile_id = '77777777-7777-4777-8777-777777777777'::uuid
  ),
  'a pile nobody has added to is not emailed about a second time'
);

-- Somebody answers again today. Now there is something to say.
insert into public.replies (post_id, author_id, body)
select id, :'marisol'::uuid, 'and again today'
  from public.posts where room_slug = 'music' and post_no = 950;

select tests.ok(
  exists (
    select 1 from public.pending_digests()
     where profile_id = '77777777-7777-4777-8777-777777777777'::uuid
  ),
  'and a new reply is'
);
select tests.ok(
  (select unread from public.pending_digests()
    where profile_id = '77777777-7777-4777-8777-777777777777'::uuid) = 2,
  'and the number is everything waiting, not just what is new — it has to match the badge'
);

delete from public.posts where room_slug = 'music' and post_no = 950;
delete from public.notify_settings where profile_id = '77777777-7777-4777-8777-777777777777'::uuid;

-- Hiding reaches this too. It is the surface that taps somebody on the
-- shoulder, so §6's lever has to arrive here as well as in the badge.
update public.replies set hidden_at = now()
 where post_id = (select id from public.posts where room_slug = 'music' and post_no = 900);
select tests.ok(
  not exists (select 1 from public.pending_digests() where profile_id = :'reachable'::uuid),
  'a hidden reply is not something anybody is emailed about'
);
update public.replies set hidden_at = null
 where post_id = (select id from public.posts where room_slug = 'music' and post_no = 900);

-- Banned, and it stops. Emailing somebody who has been removed is the site
-- keeping in touch with a person it has just shown the door.
update public.profiles set banned_at = now() where id = :'reachable'::uuid;
select tests.ok(
  not exists (select 1 from public.pending_digests() where profile_id = :'reachable'::uuid),
  'a banned account is not emailed'
);
update public.profiles set banned_at = null where id = :'reachable'::uuid;

-- Unverified means an address nobody has proved they can read, which probably
-- belongs to somebody else.
update public.profiles set verified_at = null where id = :'reachable'::uuid;
select tests.ok(
  not exists (select 1 from public.pending_digests() where profile_id = :'reachable'::uuid),
  'an unproven address is never written to'
);
begin;
  set local role authenticated;
  set local request.jwt.claim.sub = :'reachable';
  select tests.raises(
    $$select public.set_notify(true)$$,
    'an unproven address cannot turn email on in the first place'
  );
commit;
update public.profiles set verified_at = now() where id = :'reachable'::uuid;

-- Unsubscribing works with no session at all, because the link is followed on
-- whatever device the email was opened on.
select tests.ok(
  public.unsubscribe((select token from public.notify_settings where profile_id = :'reachable'::uuid)),
  'the token in the email turns it off, with nobody signed in'
);
select tests.ok(
  (select daily from public.notify_settings where profile_id = :'reachable'::uuid) = false,
  'and it is really off'
);
select tests.ok(
  not public.unsubscribe('00000000-0000-4000-8000-000000000000'::uuid),
  'a token nobody was issued does nothing, and says so'
);

-- It only ever turns things off. A leaked token is a nuisance, never a way in.
select tests.ok(
  (select daily from public.notify_settings where profile_id = :'reachable'::uuid) = false,
  'and there is no token that turns it on'
);

/*
 * Never to an address that cannot receive it.
 *
 * The seeded five live at `@seed.invalid`, a TLD the standards reserve so that
 * it can never resolve. They are verified, their posts sit in the lobby, and
 * the daily email is on by default — so the first time a real person answers
 * jameson the job hands the sender `jameson@seed.invalid`, and does it again
 * every day there is something new. Every one is a hard bounce against a
 * freshly warmed sending domain, and enough of those means nobody gets a
 * sign-in key.
 *
 * Asserted by *behaviour*, not by the function's text. `migrations.sh` probes
 * this one by looking for the words in `pg_get_functiondef`, and that probe
 * passed against a first version whose regex was escaped wrong and matched
 * nothing — the words were there, the filter was not. A probe answers "was this
 * applied"; only this answers "does it work".
 */
-- A post of its own. Hung on music/12 first, which is jameson's and is counted
-- by three assertions above — so the extra reply moved a number they read and
-- broke them. A test that disturbs the fixture it shares is a test that will be
-- deleted by whoever it breaks next.
insert into public.posts (room_slug, post_no, author_id, body)
select 'music', 903, :'jameson'::uuid, 'a seeded account''s post, for the bounce test'
 where not exists (select 1 from public.posts where room_slug = 'music' and post_no = 903);
insert into public.replies (post_id, author_id, body)
select id, 'a3a3a3a3-a3a3-4a3a-8a3a-a3a3a3a3a3a3'::uuid, 'a real person answering a seeded post'
  from public.posts where room_slug = 'music' and post_no = 903;

select tests.ok(
  exists (
    select 1 from public.profiles p
      join auth.users u on u.id = p.id
      join public.notify_settings n on n.profile_id = p.id
     where u.email like '%@seed.invalid' and p.verified_at is not null
  ),
  'the seeded accounts are here, verified, and would otherwise qualify'
);
select tests.ok(
  not exists (
    select 1 from public.pending_digests() d
     where d.email like '%@seed.invalid'
  ),
  'and no undeliverable address is ever handed to the sender'
);
select tests.ok(
  not exists (
    select 1 from public.pending_digests() d
     where d.email ~* '\.(test|example|invalid|localhost)$'
        or d.email ~* '(@|\.)example\.(com|net|org)$'
  ),
  'nor any other address the standards reserve so it can never resolve'
);

-- Erasure takes it with the account ---------------------------------------------
--
-- `forget` anonymises rather than deletes, so `on delete cascade` never fires
-- and a table added after it was written survives an erasure untouched. No mail
-- would reach them either way — the query above skips banned and unverified
-- accounts — but a row about somebody who asked to be gone is a row that should
-- not be there, and the privacy policy names this one as data held.
insert into public.notify_settings (profile_id, daily)
values (:'marisol'::uuid, true)
on conflict (profile_id) do update set daily = true;

select tests.ok(
  exists (select 1 from public.notify_settings where profile_id = :'marisol'::uuid),
  'the setting is there to begin with'
);
select public.forget('marisol');
select tests.ok(
  not exists (select 1 from public.notify_settings where profile_id = :'marisol'::uuid),
  'and erasing the account takes the email setting and its token with it'
);

delete from public.notify_settings;
delete from public.posts where room_slug = 'music' and post_no = 900;

\echo ''


\echo 'rooms that grew out of a room — a label, never a nesting'

-- Nesting was asked for ("can you create a room within a room, 3-5 deep, for
-- subtopics") and argued down: an address that grows a segment per level stops
-- being typable, and `go` would need to mean two different things. What was
-- built instead is one nullable column. Everything below is about keeping it
-- one nullable column — a label for discovery that no address, permission or
-- listing is allowed to start depending on.
--
-- Each block rolls back rather than commits. Room creation is capped at three
-- a week per account and these blocks make more than three between them; a
-- committed room would also change the quota arithmetic of any test added
-- after this one, which is a fine way to hand somebody a failure that has
-- nothing to do with what they wrote.

\set ren '44444444-4444-4444-8444-444444444444'
\set tuck '33333333-3333-4333-8333-333333333333'

begin;
  set local role authenticated;
  set local request.jwt.claim.sub = :'ren';

  select tests.ok(
    public.create_room('bebop'::citext, 'the fast stuff', 'music'::citext) = 'bebop',
    'a room made while standing in another one is made'
  );
  select tests.ok(
    (select from_room from public.rooms where slug = 'bebop') = 'music'::citext,
    'and records where the person was standing'
  );
  -- The whole of the argument against nesting, in one assertion: the address is
  -- `bebop`, not `music/bebop`, and it is reachable without going through the
  -- parent at all.
  select tests.ok(
    exists (select 1 from public.rooms where slug = 'bebop'),
    'under its own plain top-level name'
  );
  select tests.ok(
    (select owner_id from public.rooms where slug = 'bebop') is null,
    'and it belongs to nobody, exactly like a room made from the lobby'
  );

  select tests.ok(
    public.create_room('ska'::citext, 'offbeat', null) = 'ska',
    'a room made from the lobby is made with no parent'
  );
  select tests.ok(
    (select from_room from public.rooms where slug = 'ska') is null,
    'and records none'
  );
rollback;

-- A parent the caller made up ------------------------------------------------
--
-- `p_from` arrives from a browser, so it is a claim rather than a fact. The
-- rule is that a bad claim is dropped and the room is still made: refusing here
-- would lose the sentence somebody typed over a label they never asked for,
-- which is the worst trade available.
begin;
  set local role authenticated;
  set local request.jwt.claim.sub = :'tuck';

  select tests.ok(
    public.create_room('dub'::citext, 'heavy on the bass', 'no-such-room'::citext) = 'dub',
    'a made-up parent does not stop the room being made'
  );
  select tests.ok(
    (select from_room from public.rooms where slug = 'dub') is null,
    'it is just dropped'
  );

  select tests.ok(
    public.create_room('jungle'::citext, 'breakbeats', 'jungle'::citext) = 'jungle',
    'nor does a room naming itself as its own parent'
  );
  select tests.ok(
    (select from_room from public.rooms where slug = 'jungle') is null,
    'which is also dropped, rather than making a room point at itself'
  );
rollback;

-- A wall as a parent ---------------------------------------------------------
--
-- Checked separately because it has to fail for the *right* reason. A wall that
-- does not exist is dropped by the existence check, which would let a broken
-- `~` check pass this unnoticed — so the wall is real here.
begin;
  insert into public.rooms (slug, gloss, ephemeral, sort_order, owner_id)
  values ('~ren', 'ren’s wall', false, 900, :'ren'::uuid)
  on conflict (slug) do nothing;

  select tests.ok(
    exists (select 1 from public.rooms where slug = '~ren'),
    'the wall is really there, so the next assertion is about ~ and not absence'
  );

  set local role authenticated;
  set local request.jwt.claim.sub = :'tuck';

  select tests.ok(
    public.create_room('garage'::citext, 'two-step', '~ren'::citext) = 'garage',
    'a wall named as a parent does not stop the room being made'
  );
  -- "garage grew out of ~ren" is not a thing anybody means, and a wall is one
  -- person's — it is the one place lineage would read as ownership.
  select tests.ok(
    (select from_room from public.rooms where slug = 'garage') is null,
    'and is dropped: a wall is nobody’s parent'
  );
rollback;

-- What the parent room lists -------------------------------------------------
begin;
  set local role authenticated;
  set local request.jwt.claim.sub = :'ren';
  select public.create_room('bebop'::citext, 'the fast stuff', 'music'::citext);
  set local role postgres;

  select tests.ok(
    (select count(*) from public.rooms_from('music'::citext)) = 1,
    'the parent room lists what grew out of it'
  );
  select tests.ok(
    (select slug from public.rooms_from('music'::citext)) = 'bebop'::citext,
    'by name'
  );
  select tests.ok(
    (select gloss from public.rooms_from('music'::citext)) = 'the fast stuff',
    'and with the gloss, which is what makes the line worth reading'
  );
  select tests.ok(
    (select count(*) from public.rooms_from('poker'::citext)) = 0,
    'and a room nobody branched off lists nothing'
  );

  -- §6's lever reaches this listing too. A room hidden by the operator that
  -- stayed visible as a child of somewhere busy would be the one place hiding
  -- did not hide.
  update public.rooms set hidden_at = now() where slug = 'bebop';
  select tests.ok(
    (select count(*) from public.rooms_from('music'::citext)) = 0,
    'a hidden room drops out of its parent’s listing'
  );
rollback;

-- Who may read the lineage, and who may write it ------------------------------
select tests.ok(
  has_function_privilege('anon', 'public.rooms_from(citext)', 'execute'),
  'a signed-out reader can see what grew out of a room'
);
-- The column is on `rooms`, whose select grant is column-scoped — so adding a
-- column there is a decision about what the browser can read, and this is that
-- decision written down. `from_room` is public: it is on the screen.
select tests.ok(
  has_column_privilege('anon', 'public.rooms', 'from_room', 'select'),
  'and can read the column the listing is built from'
);
-- Lineage is set once, by `create_room`, from where the person was standing.
-- Table-wide UPDATE is the exact shape of the two console bypasses closed
-- earlier; a writable `from_room` would let anybody hang their room off the
-- busiest room on the site.
select tests.ok(
  not has_column_privilege('authenticated', 'public.rooms', 'from_room', 'update'),
  'and nobody can reparent a room from the browser'
);
select tests.ok(
  not has_column_privilege('authenticated', 'public.rooms', 'from_room', 'insert'),
  'nor set it by writing the row directly'
);

-- The old two-argument signature is gone -------------------------------------
--
-- `create or replace function` cannot change an argument list, so this was a
-- drop and a create. If the drop were ever dropped, both signatures would exist
-- and PostgREST would resolve to whichever matched — silently ignoring `p_from`
-- forever, with every test above still passing.
select tests.ok(
  to_regprocedure('public.create_room(citext, text)') is null,
  'the two-argument create_room is gone, not shadowed'
);
select tests.ok(
  to_regprocedure('public.create_room(citext, text, citext)') is not null,
  'and the three-argument one is what is there'
);
select tests.ok(
  has_function_privilege('authenticated', 'public.create_room(citext, text, citext)', 'execute'),
  'with its grants reapplied — a drop takes them with it'
);
select tests.ok(
  not has_function_privilege('anon', 'public.create_room(citext, text, citext)', 'execute'),
  'and still closed to signed-out callers'
);

\echo ''
\echo '§4.7 and §3.9 — the grant layer, measured as a whole rather than case by case'

/*
 * Everything above this point asks "can this role do this one thing". That is
 * how forty assertions coexisted with `anon` holding INSERT, UPDATE, DELETE and
 * TRUNCATE on every table: nobody had asked the open question, which is what
 * these roles hold that nothing here mentions.
 *
 * A Supabase project grants ALL on every new object in `public` to anon and
 * authenticated before a migration runs. `_shim.sql` now does the same, so this
 * suite finally sees the permissions the real project will have — and the
 * question below is the one worth asking of them.
 */

-- The whole matrix, as one string. A privilege that appears from nowhere — a
-- new table, a default that came back, a `grant all` typed in haste — shows up
-- here as a diff rather than as nothing.
select tests.ok(
  (
    select coalesce(string_agg(line, E'\n' order by line), '')
      from (
        select c.relname || ' ' || r.rolname || ' ' || a.privilege_type as line
          from pg_class c
          join pg_namespace n on n.oid = c.relnamespace and n.nspname = 'public'
         cross join lateral aclexplode(
           coalesce(c.relacl, acldefault(
             (case c.relkind when 'S' then 'S' else 'r' end)::"char", c.relowner))) a
          join pg_roles r on r.oid = a.grantee
         where c.relkind in ('r', 'v', 'm', 'S')
           and r.rolname in ('anon', 'authenticated')
      ) held
  ) = concat_ws(E'\n',
    'posts anon SELECT',            'posts authenticated SELECT',
    'profiles anon SELECT',         'profiles authenticated SELECT',
    'replies anon SELECT',          'replies authenticated SELECT',
    'reserved_slugs anon SELECT',   'reserved_slugs authenticated SELECT',
    'room_overview anon SELECT',    'room_overview authenticated SELECT'
  ),
  'the browser roles hold SELECT on five relations and nothing else, anywhere'
);

/*
 * TRUNCATE deserves its own line even though the assertion above covers it,
 * because it is the one privilege row-level security does not filter. There is
 * no row to check, so the policies are simply not consulted: with the grant a
 * Supabase project hands out by default, `truncate public.posts cascade` from
 * the publishable key emptied the site — posts and replies both, verified
 * against a database built the way the real one is. PostgREST does not speak
 * the verb today, which is why this was survivable rather than fatal, and is
 * not a reason to keep holding it.
 */
select tests.ok(
  not exists (
    select 1
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace and n.nspname = 'public'
     cross join lateral unnest(array['anon', 'authenticated']) role
     where c.relkind = 'r'
       and has_table_privilege(role, c.oid, 'truncate')
  ),
  'and TRUNCATE nowhere — the one write RLS would not have filtered'
);

-- `rooms` is absent from the matrix above and readable all the same, because
-- its grant is per column. Which makes the omission the assertion: `created_by`
-- is the reason the table grant was taken away in the first place.
select tests.ok(
  has_column_privilege('anon', 'public.rooms', 'slug', 'select')
    and has_column_privilege('anon', 'public.rooms', 'curated', 'select'),
  'rooms is readable by the column, so the lobby still works'
);
select tests.ok(
  not has_column_privilege('anon', 'public.rooms', 'created_by', 'select')
    and not has_column_privilege('authenticated', 'public.rooms', 'created_by', 'select'),
  'and who opened a room is still not among the columns (§4.2)'
);

-- Reading a post reaches `rooms` through `is_visible()`, which runs as the
-- caller. So the column grant above is load-bearing for something that never
-- names it, and the failure mode is "posts are gone" rather than "rooms are".
set local role anon;
select tests.ok(
  (select count(*) from public.posts) > 0,
  'and a signed-out reader can still read posts, which needs both'
);
reset role;

/*
 * Verification, which you may not award yourself.
 *
 * `mark_verified()` took no arguments, marked whoever called it, and was
 * granted to `authenticated`. One line from the console of anyone signed in —
 * and §3.9 signs you in the moment you pick a name — passed the §4.7 gate
 * without an inbox ever being opened. The migration that introduced it argued
 * that `auth.uid()` meant a caller could only mark themselves, which is true
 * and answers the wrong question: the gate is about whether anybody read the
 * email, not about whose row is touched.
 *
 * Both signatures are checked. Leaving the old one behind would be worse than
 * never having changed it — PostgREST would resolve the no-argument call and
 * every assertion below would still pass.
 */
select tests.ok(
  to_regprocedure('public.mark_verified()') is null,
  'the self-service mark_verified is gone, not shadowed by the new one'
);
select tests.ok(
  to_regprocedure('public.mark_verified(uuid)') is not null,
  'and the caller now has to say who, which only the server can know'
);
select tests.ok(
  not has_function_privilege('anon', 'public.mark_verified(uuid)', 'execute')
    and not has_function_privilege('authenticated', 'public.mark_verified(uuid)', 'execute'),
  'no browser role may call it — the two routes that do hold the service key'
);
select tests.ok(
  has_function_privilege('service_role', 'public.mark_verified(uuid)', 'execute'),
  'and the service role, which has just watched a token be spent, may'
);

-- The other half of the same slip. `20260804020000` says it revokes this from
-- `public, anon` — a list that omits the one role a Supabase project grants to
-- by default, so on the real project any signed-in account could ask whether
-- an arbitrary user id was allowed to contribute.
select tests.ok(
  not has_function_privilege('authenticated', 'public.require_can_contribute(uuid)', 'execute'),
  'and the contribution check is not an oracle for signed-in callers'
);

/*
 * Writing, by contrast, is entirely functions: nine of them, and no table takes
 * a write from a browser at all. Asserted as a whole for the same reason as the
 * matrix above — a tenth granted by accident is invisible to a list of names.
 *
 * Phrased as the difference between the two roles rather than as what
 * `authenticated` holds. The reading functions and the trigger functions are
 * granted to PUBLIC, which every role inherits, so "what authenticated may
 * call" is twenty entries of which eleven say nothing. What signing in *buys*
 * you is the interesting set, and it should be exactly the verbs.
 */
select tests.ok(
  (
    select coalesce(string_agg(p.proname || '/' || p.pronargs, ',' order by p.proname, p.pronargs), '')
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace and n.nspname = 'public'
     where has_function_privilege('authenticated', p.oid, 'execute')
       and not has_function_privilege('anon', p.oid, 'execute')
  ) = 'admin_resolve/4,admin_review/0,admin_threshold/1,change_name/1,create_post/2,'
      || 'create_reply/4,create_room/3,describe_room/2,is_admin/0,mail/0,mail_count/0,'
      || 'mark_mail_seen/0,news_state/0,notify_state/0,push_state/1,push_subscribe/3,push_touch/1,'
      || 'push_unsubscribe/1,push_unsubscribe_all/0,report_content/4,set_news/2,set_notify/1',
  'and signing in buys exactly these twenty-two functions, and nothing else — the admin ones check admins themselves'
);

-- describe_room — a room's maker changing what it says it is for ---------------
--
-- The first thing a maker can do that nobody else can (20261015000000), so the
-- refusals matter more than the success. Accounts of its own, on ids nothing
-- above uses: the shared ones are banned and closed along the way, and an
-- `on conflict do nothing` onto a reused id quietly hands you one of those.
insert into auth.users (
  id, instance_id, aud, role, email, encrypted_password, email_confirmed_at,
  confirmation_token, recovery_token, email_change, email_change_token_new,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
values
  ('d1d1d1d1-d1d1-4d1d-8d1d-d1d1d1d1d1d1', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'describer@seed.invalid', '', now(),
   '', '', '', '', '{}'::jsonb, '{}'::jsonb, now(), now()),
  ('e2e2e2e2-e2e2-4e2e-8e2e-e2e2e2e2e2e2', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'bystander@seed.invalid', '', now(),
   '', '', '', '', '{}'::jsonb, '{}'::jsonb, now(), now())
on conflict (id) do nothing;
insert into public.profiles (id, name, verified_at) values
  ('d1d1d1d1-d1d1-4d1d-8d1d-d1d1d1d1d1d1', 'describer', now()),
  ('e2e2e2e2-e2e2-4e2e-8e2e-e2e2e2e2e2e2', 'bystander', now())
on conflict (id) do nothing;

begin;
  set local role authenticated;
  set local request.jwt.claim.sub = 'd1d1d1d1-d1d1-4d1d-8d1d-d1d1d1d1d1d1';

  select tests.ok(
    public.create_room('described'::citext, repeat('y', 100)) = 'described',
    'a room can be made with a 100-character description'
  );
  select tests.raises(
    $sql$select public.create_room('overdescribed'::citext, repeat('y', 101))$sql$,
    'and not with 101'
  );

  select tests.ok(
    public.describe_room('described'::citext, 'leave') = 'described',
    'its maker can change what it says it is for'
  );
  -- Two statements: one statement reads from the snapshot it started with, so
  -- checking the change in the same select as the call sees the old value.
  select public.describe_room('described'::citext, 'what it is really for');
  select tests.ok(
    (select gloss from public.rooms where slug = 'described') = 'what it is really for',
    'which is how `leave`, set by mistake, gets fixed'
  );
  select tests.raises(
    $sql$select public.describe_room('described'::citext, repeat('x', 101))$sql$,
    'not past 100 characters'
  );
  select tests.raises(
    $sql$select public.describe_room('described'::citext, 'x')$sql$,
    'nor under 3'
  );
  select tests.raises(
    $sql$select public.describe_room('music'::citext, 'all music, all the time')$sql$,
    'not one of the rooms that came with the building'
  );
commit;

-- The case the "came with the building" rule actually exists for. `music` has
-- no maker, so "only whoever made it" refuses it first and this rule never
-- runs. A permanent room somebody made by hand does have one — `builders`, on
-- a project seeded before builders was in the seed (20260907000000) — and its
-- maker must not get to rewrite one of the ten.
update public.rooms set created_by = 'd1d1d1d1-d1d1-4d1d-8d1d-d1d1d1d1d1d1' where slug = 'builders';

begin;
  set local role authenticated;
  set local request.jwt.claim.sub = 'd1d1d1d1-d1d1-4d1d-8d1d-d1d1d1d1d1d1';
  select tests.raises(
    $sql$select public.describe_room('builders'::citext, 'whatever i say it is')$sql$,
    'not even a permanent room its maker made by hand'
  );
  select tests.raises(
    $sql$select public.describe_room('~marisol'::citext, 'what i say marisol is saying')$sql$,
    'not somebody''s wall'
  );
  select tests.raises(
    $sql$select public.describe_room('nowhere-at-all'::citext, 'a room that is not there')$sql$,
    'not a room that does not exist'
  );
commit;

begin;
  set local role authenticated;
  set local request.jwt.claim.sub = 'e2e2e2e2-e2e2-4e2e-8e2e-e2e2e2e2e2e2';
  select tests.raises(
    $sql$select public.describe_room('described'::citext, 'mine now')$sql$,
    'and not by anybody else'
  );
commit;

begin;
  set local role anon;
  select tests.raises(
    $sql$select public.describe_room('described'::citext, 'nobody in particular')$sql$,
    'or anybody signed out'
  );
commit;

begin;
  set local role authenticated;
  set local request.jwt.claim.sub = 'e2e2e2e2-e2e2-4e2e-8e2e-e2e2e2e2e2e2';
  -- The refusal names the room and not its maker: who opened a room is
  -- deliberately unreadable (§4.2), and an error is a way of reading.
  select tests.ok(
    (select gloss from public.rooms where slug = 'described') = 'what it is really for',
    'none of the refusals changed anything'
  );
commit;

do $$
begin
  set local role authenticated;
  perform set_config('request.jwt.claim.sub', 'e2e2e2e2-e2e2-4e2e-8e2e-e2e2e2e2e2e2', true);
  perform public.describe_room('described'::citext, 'mine now');
exception when others then
  if sqlerrm like '%describer%' then
    raise exception 'FAILED: the refusal named who made the room: %', sqlerrm;
  end if;
  raise notice '  ok    the refusal does not say who made it';
end;
$$;

-- Reports, the threshold, and the dashboard (20261016000000) -------------------
--
-- Accounts of their own, on ids nothing above uses.
\echo ''
\echo 'reports — enough people hide it, an admin restores it'

insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at,
  confirmation_token, recovery_token, email_change, email_change_token_new,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
select ('f' || n || 'f' || n || 'f' || n || 'f' || n || '-0000-4000-8000-00000000000' || n)::uuid,
       '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
       'reporter' || n || '@seed.invalid', '', now(), '', '', '', '', '{}'::jsonb, '{}'::jsonb, now(), now()
  from generate_series(1, 7) n
on conflict (id) do nothing;

-- 1 makes things; 2, 3, 4 and 6 report; 5 never verified; 7 is the admin.
insert into public.profiles (id, name, verified_at)
select ('f' || n || 'f' || n || 'f' || n || 'f' || n || '-0000-4000-8000-00000000000' || n)::uuid,
       'reporter' || n, case when n = 5 then null else now() end
  from generate_series(1, 7) n
on conflict (id) do nothing;

insert into public.admins (profile_id) values ('f7f7f7f7-0000-4000-8000-000000000007');

begin;
  set local role authenticated;
  set local request.jwt.claim.sub = 'f1f1f1f1-0000-4000-8000-000000000001';
  select public.create_room('reportme'::citext, 'a room to be reported');
  select public.create_post('reportme'::citext, 'something people will object to');
  select public.create_post('reportme'::citext, 'something fine');
commit;
insert into public.replies (post_id, author_id, body)
select id, 'f2f2f2f2-0000-4000-8000-000000000002', 'a reply that will be reported'
  from public.posts where room_slug = 'reportme' and post_no = 2;

begin;
  set local role anon;
  select tests.raises(
    $sql$select public.report_content('reportme'::citext, 1)$sql$,
    'nobody signed out can report'
  );
commit;

begin;
  set local role authenticated;
  set local request.jwt.claim.sub = 'f5f5f5f5-0000-4000-8000-000000000005';
  select tests.raises(
    $sql$select public.report_content('reportme'::citext, 1)$sql$,
    'nor an account that never followed its key'
  );
commit;

begin;
  set local role authenticated;
  set local request.jwt.claim.sub = 'f2f2f2f2-0000-4000-8000-000000000002';
  select tests.ok(public.report_content('reportme'::citext, 1, null, 'rude') = 'reported',
    'a verified account reports a post');
  select tests.ok(public.report_content('reportme'::citext, 1) = 'already',
    'and reporting it twice counts once');
  select tests.ok(
    (select hidden_at from public.posts where room_slug = 'reportme' and post_no = 1) is null,
    'one report hides nothing');
  select tests.raises($sql$select public.report_content('music'::citext)$sql$,
    'a room that came with the building cannot be reported');
  select tests.raises($sql$select public.report_content('~marisol'::citext)$sql$,
    'nor a wall as a whole');
  select tests.raises($sql$select public.report_content('commons'::citext, 1)$sql$,
    'nor anything in commons');
  select tests.raises($sql$select public.report_content('reportme'::citext, 99)$sql$,
    'nor something that is not there');
  select tests.raises($sql$select public.report_content('reportme'::citext, 2, 1)$sql$,
    'nor your own words');
  select tests.raises($sql$select public.report_content('reportme'::citext, 2, null, repeat('x', 201))$sql$,
    'and a reason is 200 characters at most');
commit;

begin;
  set local role authenticated;
  set local request.jwt.claim.sub = 'f3f3f3f3-0000-4000-8000-000000000003';
  select tests.ok(public.report_content('reportme'::citext, 1) = 'reported', 'a second person reports it');
commit;

begin;
  set local role authenticated;
  set local request.jwt.claim.sub = 'f4f4f4f4-0000-4000-8000-000000000004';
  select tests.ok(public.report_content('reportme'::citext, 1) = 'hidden',
    'and the third hides it, at the default of three');
  -- Checked from here as well as below: to a signed-in reader it is simply gone.
  select tests.ok(
    not exists (select 1 from public.posts where room_slug = 'reportme' and post_no = 1),
    'and to everybody reading, it is gone');
commit;

select tests.ok(
  (select hidden_at from public.posts where room_slug = 'reportme' and post_no = 1) is not null,
  'which is hidden, not deleted: the row is still there');

begin;
  set local role authenticated;
  set local request.jwt.claim.sub = 'f4f4f4f4-0000-4000-8000-000000000004';
  select tests.ok(public.report_content('reportme'::citext, 2, 1) = 'reported', 'a reply can be reported');
  select tests.ok(public.report_content('reportme'::citext) = 'reported', 'and so can a room somebody made');

  select tests.raises($sql$select public.is_admin() or (select count(*) from public.admin_review()) >= 0$sql$,
    'the dashboard refuses somebody who is not an admin');
  select tests.ok(not public.is_admin(), 'and says they are not one');
  select tests.raises($sql$select public.admin_resolve('reportme'::citext, 1, null, 'restore')$sql$,
    'nor can they restore anything');
  select tests.raises($sql$select public.admin_threshold(1)$sql$,
    'nor change the threshold');
commit;

begin;
  set local role authenticated;
  set local request.jwt.claim.sub = 'f7f7f7f7-0000-4000-8000-000000000007';
  select tests.ok(public.is_admin(), 'an admin is told they are one');
  select tests.ok(
    (select reports from public.admin_review() where target = 'reportme/1') = 3
      and (select hidden_at from public.admin_review() where target = 'reportme/1') is not null
      and (select reporters from public.admin_review() where target = 'reportme/1')
          = array['reporter2', 'reporter3', 'reporter4']
      and (select author from public.admin_review() where target = 'reportme/1') = 'reporter1',
    'and sees what was hidden, by whom it was reported, and who wrote it');
  select tests.ok(
    (select reasons from public.admin_review() where target = 'reportme/1') = array['rude'],
    'with the reasons people gave');
commit;

-- Hidden by the old lever, with no reports at all: "restore anything".
select public.hide_post('kitchen'::citext, 1, true);

begin;
  set local role authenticated;
  set local request.jwt.claim.sub = 'f7f7f7f7-0000-4000-8000-000000000007';
  select tests.ok(exists (select 1 from public.admin_review() where target = 'kitchen/1'),
    'the dashboard lists anything hidden, not only what was reported');
  select public.admin_resolve('kitchen'::citext, 1, null, 'restore');
  select public.admin_resolve('reportme'::citext, 1, null, 'restore');
commit;

select tests.ok(
  (select hidden_at from public.posts where room_slug = 'reportme' and post_no = 1) is null
    and (select hidden_at from public.posts where room_slug = 'kitchen' and post_no = 1) is null,
  'restoring makes both visible again');
select tests.ok(
  not exists (select 1 from public.reports where target = 'reportme/1' and resolved_at is null)
    and (select count(*) from public.reports where target = 'reportme/1' and resolution = 'restored') = 3,
  'and closes the reports, keeping them');
select tests.ok(
  (select count(*) from public.moderation_log
    where admin_id = 'f7f7f7f7-0000-4000-8000-000000000007' and action = 'restore') = 2
    and exists (select 1 from public.moderation_log where admin_id is null and target = 'reportme/1'),
  'and every hide and restore is in the log, the automatic one too');

begin;
  set local role authenticated;
  set local request.jwt.claim.sub = 'f2f2f2f2-0000-4000-8000-000000000002';
  select tests.ok(public.report_content('reportme'::citext, 1) = 'already',
    'the same people cannot hide it again by reporting it again');
commit;

begin;
  set local role authenticated;
  set local request.jwt.claim.sub = 'f6f6f6f6-0000-4000-8000-000000000006';
  select tests.ok(public.report_content('reportme'::citext, 1) = 'reported',
    'somebody new can, and it starts counting from one');
commit;

begin;
  set local role authenticated;
  set local request.jwt.claim.sub = 'f7f7f7f7-0000-4000-8000-000000000007';
  select public.admin_resolve('reportme'::citext, 1, null, 'dismiss');
  select tests.ok(public.admin_threshold(1) = 1, 'an admin sets the threshold');
commit;
select tests.ok(
  (select hidden_at from public.posts where room_slug = 'reportme' and post_no = 1) is null,
  'dismissing leaves it as it was');

begin;
  set local role authenticated;
  set local request.jwt.claim.sub = 'f6f6f6f6-0000-4000-8000-000000000006';
  select tests.raises($sql$select public.report_content('reportme'::citext, 3)$sql$, 'post 3 is not there');
commit;

-- Twenty a day.
insert into public.reports (target, room_slug, post_no, reporter_id, created_at)
select 'reportme/' || (100 + n), 'reportme', 100 + n, 'f6f6f6f6-0000-4000-8000-000000000006', now()
  from generate_series(1, 20) n;
begin;
  set local role authenticated;
  set local request.jwt.claim.sub = 'f6f6f6f6-0000-4000-8000-000000000006';
  select tests.raises($sql$select public.report_content('reportme'::citext, 2)$sql$,
    'twenty reports a day, and then no more');
commit;

begin;
  set local role authenticated;
  set local request.jwt.claim.sub = 'f7f7f7f7-0000-4000-8000-000000000007';
  select public.admin_threshold(3);
commit;

-- Nothing a browser can call adds an admin.
begin;
  set local role authenticated;
  set local request.jwt.claim.sub = 'f2f2f2f2-0000-4000-8000-000000000002';
  select tests.raises(
    $sql$insert into public.admins (profile_id) values ('f2f2f2f2-0000-4000-8000-000000000002')$sql$,
    'nobody can make themselves an admin');
  select tests.raises($sql$select count(*) from public.reports$sql$,
    'nor read who reported what');
commit;

\echo ''
\echo '§4.2 — grown-out rooms are listed where they grew (20261022000000)'

-- Rolled back, like the other lineage blocks: these make rooms and age posts.
begin;
  insert into public.rooms (slug, gloss, sort_order, from_room, created_at)
  values ('lineparent', 'a room somebody made', 900, null, now()),
         ('linechild', 'grew out of it', 901, 'lineparent', now()),
         ('linegrand', 'grew out of the child', 902, 'linechild', now()),
         ('lineolder', 'an older sibling', 903, 'lineparent', now() - interval '3 days');

  select tests.ok(
    (select count(*) from public.room_overview where slug = 'linechild') = 0,
    'a room grown out of a living room is not in the lobby'
  );
  select tests.ok(
    (select count(*) from public.room_overview where slug = 'linegrand') = 0,
    'and neither is its own child, whose parent is alive though unlisted'
  );
  select tests.ok(
    (select not in_lobby and listed_in = 'lineparent'::citext from public.find_rooms('linechild')),
    'find_rooms says so, and names the room that lists it'
  );
  select tests.ok(
    (select array_agg(slug::text) from public.rooms_from('lineparent'::citext)) = array['linechild', 'lineolder'],
    'the parent lists the liveliest first'
  );

  update public.rooms set created_at = now() - interval '20 days' where slug = 'lineparent';
  select tests.ok(
    (select count(*) from public.room_overview where slug = 'linechild') = 1,
    'a parent that fades lets its lively child back into the lobby'
  );
  select tests.ok(
    (select in_lobby and listed_in is null from public.find_rooms('linechild')),
    'and find_rooms agrees'
  );

  update public.rooms set created_at = now(), hidden_at = now() where slug = 'lineparent';
  select tests.ok(
    (select count(*) from public.room_overview where slug = 'linechild') = 1,
    'so does a parent that is hidden'
  );

  update public.rooms set from_room = 'music' where slug = 'linechild';
  update public.rooms set curated = true where slug = 'linechild';
  select tests.ok(
    (select count(*) from public.room_overview where slug = 'linechild') = 1,
    'a permanent room is listed whatever it grew out of'
  );
rollback;

select tests.ok(
  has_function_privilege('anon', 'public.room_is_alive(citext)', 'execute'),
  'a signed-out reader can run the rule the lobby is drawn with'
);

begin;
  set local role anon;
  select tests.ok(
    (select count(*) from public.room_overview) > 0,
    'and the lobby still draws for one'
  );
rollback;

\echo ''
\echo '§4.1 — walking back through one person (20261023000000)'

begin;
  insert into public.posts (room_slug, post_no, author_id, body, created_at)
  select 'poker', 7000 + n, '44444444-4444-4444-8444-444444444444', 'paged ' || n,
         now() - (n || ' minutes')::interval
    from generate_series(1, 120) n;

  select tests.ok(
    (select count(*) from public.search_said(p_by := 'ren', p_text := 'paged', p_limit := 100)) = 100,
    'find --limit goes up to the 100 it promises'
  );
  select tests.ok(
    (select count(*) from public.search_said(p_by := 'ren', p_text := 'paged', p_limit := 500)) = 100,
    'and no further'
  );
  select tests.ok(
    not exists (
      select 1 from public.search_said(p_by := 'ren', p_text := 'paged', p_limit := 20,
                                       p_before := now() - interval '30 minutes')
       where created_at >= now() - interval '30 minutes'
    ),
    'p_before returns only what was said before it'
  );
  select tests.ok(
    (select count(*) from public.search_said(p_by := 'ren', p_text := 'paged', p_limit := 20,
                                             p_before := now() - interval '30 minutes')) = 20,
    'and a full page of it'
  );
  select tests.ok(
    (select count(*) from public.search_said('paged'::text, null::citext, 'ren'::citext, null::timestamptz, 20)) = 20,
    'the five arguments the app has always sent still resolve'
  );
rollback;

select tests.ok(
  has_function_privilege('anon', 'public.search_said(text, citext, citext, timestamptz, integer, timestamptz)', 'execute'),
  'and a signed-out reader can still search'
);

\echo ''
\echo '§4.1 — an answer to your reply is mail (20261110000000)'

-- Its own three people with every timestamp controlled: everybody in the seed
-- has replies at assorted recent ages, and the digest's filters have passed
-- against a broken function before for exactly that reason.
begin;
  insert into auth.users (id, aud, role, email) values
    ('a1a1a1a1-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'asker@mail.thewall.social'),
    ('a1a1a1a1-0000-4000-8000-000000000002', 'authenticated', 'authenticated', 'replier@mail.thewall.social'),
    ('a1a1a1a1-0000-4000-8000-000000000003', 'authenticated', 'authenticated', 'answerer@mail.thewall.social');
  insert into public.profiles (id, name, verified_at) values
    ('a1a1a1a1-0000-4000-8000-000000000001', 'mailasker', now()),
    ('a1a1a1a1-0000-4000-8000-000000000002', 'mailreplier', now()),
    ('a1a1a1a1-0000-4000-8000-000000000003', 'mailanswerer', now());
  update public.profiles set mail_seen_at = now() - interval '1 day'
   where name in ('mailasker', 'mailreplier', 'mailanswerer');

  insert into public.posts (room_slug, post_no, author_id, body)
  values ('poker', 7500, 'a1a1a1a1-0000-4000-8000-000000000001', 'the post');

  -- 1: the replier answers the post. 2: the answerer answers reply 1.
  -- 3: the answerer answers the post, which is not for the replier.
  insert into public.replies (post_id, author_id, body)
  select id, 'a1a1a1a1-0000-4000-8000-000000000002', 'the reply' from public.posts where post_no = 7500;
  insert into public.replies (post_id, author_id, body, to_reply_no)
  select id, 'a1a1a1a1-0000-4000-8000-000000000003', 'the direct answer', 1 from public.posts where post_no = 7500;
  insert into public.replies (post_id, author_id, body)
  select id, 'a1a1a1a1-0000-4000-8000-000000000003', 'to the post, not to you' from public.posts where post_no = 7500;
  -- 4: the replier answers their own reply, which is nobody's mail but the post's.
  insert into public.replies (post_id, author_id, body, to_reply_no)
  select id, 'a1a1a1a1-0000-4000-8000-000000000002', 'answering myself', 1 from public.posts where post_no = 7500;

  select tests.ok(
    (select count(*) from public.pending_digests () where name = 'mailreplier' and unread = 1) = 1,
    'the daily email counts a direct answer to your reply'
  );

  set local role authenticated;
  set local request.jwt.claim.sub = 'a1a1a1a1-0000-4000-8000-000000000002';
  select tests.ok(public.mail_count () = 1, 'and so does the badge, and only that one');
  select tests.ok(
    (select array_agg(body) from public.mail ()) = array['the direct answer'],
    'and so does mail'
  );

  set local request.jwt.claim.sub = 'a1a1a1a1-0000-4000-8000-000000000001';
  select tests.ok(
    public.mail_count () = 4,
    'the post’s author still gets every reply, once each'
  );

  -- An answer to your reply under your own post is one piece of mail.
  set local role postgres;
  insert into public.replies (post_id, author_id, body)
  select id, 'a1a1a1a1-0000-4000-8000-000000000001', 'the author joins in' from public.posts where post_no = 7500;
  insert into public.replies (post_id, author_id, body, to_reply_no)
  select id, 'a1a1a1a1-0000-4000-8000-000000000003', 'answering the author', 5 from public.posts where post_no = 7500;
  set local role authenticated;
  select tests.ok(public.mail_count () = 5, 'an answer under your own post counts once, and your own reply not at all');

  set local role postgres;
  update public.replies set hidden_at = now() where body = 'the direct answer';
  set local role authenticated;
  set local request.jwt.claim.sub = 'a1a1a1a1-0000-4000-8000-000000000002';
  select tests.ok(public.mail_count () = 0, 'a hidden answer is nobody’s mail');
rollback;

begin;
  set local role anon;
  select tests.raises($sql$select count(*) from public.answers$sql$, 'a browser cannot read the view directly');
rollback;

\echo ''
\echo '§4.1, reversed — alerts (20261110010000)'

\set sub  'b1b1b1b1-0000-4000-8000-000000000001'
\set rep  'b1b1b1b1-0000-4000-8000-000000000002'
\set bad  'b1b1b1b1-0000-4000-8000-000000000003'
\set url1 'https://fcm.googleapis.com/fcm/send/one'

-- Who is owed one. Every timestamp controlled, and all of it rolled back.
begin;
  insert into auth.users (id, aud, role, email) values
    (:'sub', 'authenticated', 'authenticated', 'sub@mail.thewall.social'),
    (:'rep', 'authenticated', 'authenticated', 'rep@mail.thewall.social');
  insert into public.profiles (id, name, verified_at) values
    (:'sub', 'pushsub', now()), (:'rep', 'pushrep', now());
  update public.profiles set mail_seen_at = now() - interval '1 day' where id = :'sub';
  insert into public.push_subscriptions (endpoint, profile_id, p256dh, auth, created_at)
  values (:'url1', :'sub', 'k', 'a', now() - interval '3 hours');
  -- An hour old, so the thirty do not count against the contribution limit when
  -- this person replies below. Only the replies' times matter here.
  insert into public.posts (room_slug, post_no, author_id, body, created_at)
  select 'poker', 7600 + n, :'sub', 'thread ' || n, now() - interval '1 hour' from generate_series(1, 30) n;

  create function pg_temp.say (p_post int, p_ago interval, p_body text default 'hello', p_author uuid default 'b1b1b1b1-0000-4000-8000-000000000002')
  returns void language sql as $f$
    insert into public.replies (post_id, author_id, body, created_at)
    select id, p_author, p_body, now() - p_ago from public.posts where post_no = p_post;
  $f$;

  select pg_temp.say(7601, interval '3 minutes');
  select tests.ok((select count(*) from public.claim_pushes ()) = 1, 'a new reply is owed an alert');
  select tests.ok(
    (select count(*) from public.claim_pushes ()) = 0,
    'and only once: claiming it marks it'
  );

  -- Same thread, inside the window: bundled, then and later.
  select pg_temp.say(7601, interval '1 minute');
  select tests.ok((select count(*) from public.claim_pushes ()) = 0, 'a burst on one thread is one alert');
  update public.push_alerts set alerted_at = now() - interval '9 minutes';
  select tests.ok((select count(*) from public.claim_pushes ()) = 0, 'and a bundled reply never comes back as a late alert');

  -- After the window a new reply is a new burst.
  update public.push_alerts set alerted_at = now() - interval '11 minutes';
  select pg_temp.say(7601, interval '0 minutes');
  select tests.ok((select count(*) from public.claim_pushes ()) = 1, 'ten minutes on, a new reply alerts again');

  -- What it says.
  delete from public.push_alerts;
  select tests.ok(
    (select post_no = 7601 and room = 'poker'::citext and unread = 3
       and devices -> 0 ->> 'endpoint' = 'https://fcm.googleapis.com/fcm/send/one'
       and authors = array['pushrep'] and not on_your_reply
       from public.claim_pushes ()),
    'it names the thread, who answered, the count and the device'
  );
  select tests.ok(
    pg_get_function_result('public.claim_pushes(integer)'::regprocedure) !~* 'body',
    'and has no words to give the sender, only names'
  );

  -- Who is not.
  select pg_temp.say(7602, interval '1 minute', 'mine', :'sub');
  select pg_temp.say(7603, interval '3 hours');
  select tests.ok((select count(*) from public.claim_pushes ()) = 0, 'not your own reply, and not one older than two hours');
  update public.push_subscriptions set created_at = now();
  select pg_temp.say(7604, interval '1 minute');
  select tests.ok((select count(*) from public.claim_pushes ()) = 0, 'not one from before you asked');
  update public.push_subscriptions set created_at = now() - interval '3 hours';
  delete from public.push_alerts;
  update public.profiles set mail_seen_at = now() where id = :'sub';
  select tests.ok((select count(*) from public.claim_pushes ()) = 0, 'not one you have already read');
  update public.profiles set mail_seen_at = now() - interval '1 day' where id = :'sub';
  update public.replies set hidden_at = now() where post_id in (select id from public.posts where post_no between 7601 and 7604);
  select tests.ok((select count(*) from public.claim_pushes ()) = 0, 'not a hidden one');
  update public.replies set hidden_at = null where post_id in (select id from public.posts where post_no between 7601 and 7604);
  delete from public.push_alerts;
  update public.profiles set verified_at = null where id = :'sub';
  select tests.ok((select count(*) from public.claim_pushes ()) = 0, 'not to somebody unverified');
  update public.profiles set verified_at = now(), banned_at = now() where id = :'sub';
  select tests.ok((select count(*) from public.claim_pushes ()) = 0, 'not to somebody banned');
  update public.profiles set banned_at = null where id = :'sub';

  -- A direct answer to your reply counts, on somebody else's post.
  delete from public.replies where post_id in (select id from public.posts where post_no between 7601 and 7604);
  insert into public.posts (room_slug, post_no, author_id, body) values ('poker', 7640, :'rep', 'theirs');
  select pg_temp.say(7640, interval '5 minutes', 'my reply', :'sub');
  insert into public.replies (post_id, author_id, body, to_reply_no)
  select id, :'rep', 'answering it', 1 from public.posts where post_no = 7640;
  select tests.ok(
    (select authors = array['pushrep'] and on_your_reply from public.claim_pushes () where post_no = 7640),
    'a direct answer to your reply alerts you, and says so'
  );

  -- The ceiling.
  delete from public.push_alerts;
  insert into public.push_alerts (profile_id, post_id)
  select :'sub', id from public.posts where post_no between 7610 and 7628;
  select pg_temp.say(7605, interval '2 minutes');
  select pg_temp.say(7606, interval '1 minute');
  select tests.ok(
    (select array_agg(post_no) from public.claim_pushes ()) = array[7605],
    'twenty an hour, and the twenty-first waits'
  );
  select tests.ok((select count(*) from public.claim_pushes ()) = 0, 'and the ceiling holds');
rollback;

-- Who an alert names (20261201000000).
begin;
  insert into auth.users (id, aud, role, email) values
    (:'sub', 'authenticated', 'authenticated', 'sub@mail.thewall.social'),
    (:'rep', 'authenticated', 'authenticated', 'rep@mail.thewall.social'),
    (:'bad', 'authenticated', 'authenticated', 'bad@mail.thewall.social');
  insert into public.profiles (id, name, verified_at) values
    (:'sub', 'pushsub', now()), (:'rep', 'pushrep', now()), (:'bad', 'pushthird', now());
  update public.profiles set mail_seen_at = now() - interval '1 day' where id = :'sub';
  insert into public.push_subscriptions (endpoint, profile_id, p256dh, auth, created_at)
  values (:'url1', :'sub', 'k', 'a', now() - interval '3 hours');
  insert into public.posts (room_slug, post_no, author_id, body, created_at)
  values ('poker', 7900, :'sub', 'who will answer', now() - interval '1 hour');

  -- Three replies waiting before any alert: two from one person, one from another.
  insert into public.replies (post_id, author_id, body, created_at)
  select id, :'rep', 'first', now() - interval '5 minutes' from public.posts where post_no = 7900;
  insert into public.replies (post_id, author_id, body, created_at)
  select id, :'bad', 'second', now() - interval '3 minutes' from public.posts where post_no = 7900;
  insert into public.replies (post_id, author_id, body, created_at)
  select id, :'rep', 'third', now() - interval '1 minute' from public.posts where post_no = 7900;

  select tests.ok(
    (select authors = array['pushrep', 'pushthird'] and not on_your_reply
       from public.claim_pushes () where post_no = 7900),
    'an alert names who answered your post, newest first, each once'
  );
rollback;

-- Who may do what, and which addresses are allowed.
begin;
  insert into auth.users (id, aud, role, email) values
    (:'sub', 'authenticated', 'authenticated', 'sub@mail.thewall.social'),
    (:'rep', 'authenticated', 'authenticated', 'rep@mail.thewall.social'),
    (:'bad', 'authenticated', 'authenticated', 'bad@mail.thewall.social');
  insert into public.profiles (id, name, verified_at) values
    (:'sub', 'pushsub', now()), (:'rep', 'pushrep', now()), (:'bad', 'pushbad', null);

  -- What it says when it refuses is what the site calls them (20261205000000).
  select tests.ok(
    (select prosrc like '%then ask for push notifications.%' and prosrc not like '%alerts%'
       from pg_proc where oid = 'public.push_subscribe(text, text, text)'::regprocedure),
    'push_subscribe says push notifications, never alerts'
  );

  set local role authenticated;
  set local request.jwt.claim.sub = :'sub';
  select tests.ok(public.push_subscribe (:'url1', 'k', 'a') = false, 'a device can sign up for alerts');
  select tests.ok(
    (select verified and devices = 1 and this_device from public.push_state (:'url1')),
    'and is reported as signed up'
  );
  select tests.raises($sql$select public.push_subscribe ('https://example.com/steal', 'k', 'a')$sql$,
    'an address that is not a push service is refused');
  select tests.raises($sql$select public.push_subscribe ('http://fcm.googleapis.com/x', 'k', 'a')$sql$,
    'and so is one without https');
  select tests.raises($sql$select public.push_subscribe ('https://fcm.googleapis.com.evil.test/x', 'k', 'a')$sql$,
    'and so is a lookalike host');
  select tests.ok(public.push_subscribe ('https://web.push.apple.com/two', 'k', 'a') = false, 'apple is allowed');
  select tests.ok(public.push_subscribe ('https://updates.push.services.mozilla.com/three', 'k', 'a') = false, 'mozilla is allowed');
  select tests.ok(public.push_subscribe ('https://wns2-by3p.notify.windows.com/four', 'k', 'a') = false, 'windows is allowed');
  select tests.ok(public.push_subscribe ('https://fcm.googleapis.com/fcm/send/five', 'k', 'a') = false, 'five devices is fine');

  set local role postgres;
  update public.push_subscriptions set last_used_at = now() - interval '1 day' where endpoint = :'url1';
  set local role authenticated;
  select tests.ok(public.push_subscribe ('https://fcm.googleapis.com/fcm/send/six', 'k', 'a') = true, 'a sixth says it replaced one');
  select tests.ok(
    (select devices = 5 and not this_device from public.push_state (:'url1')),
    'and the one used longest ago is the one that went'
  );

  -- Somebody else's device is not yours to touch, until the browser is yours.
  set local request.jwt.claim.sub = :'rep';
  select public.push_unsubscribe ('https://fcm.googleapis.com/fcm/send/six');
  set local role postgres;
  select tests.ok((select count(*) from public.push_subscriptions where endpoint = 'https://fcm.googleapis.com/fcm/send/six') = 1,
    'you cannot remove somebody else’s device');
  set local role authenticated;
  select public.push_subscribe ('https://fcm.googleapis.com/fcm/send/six', 'k', 'a');
  set local role postgres;
  select tests.ok((select profile_id = :'rep'::uuid from public.push_subscriptions where endpoint = 'https://fcm.googleapis.com/fcm/send/six'),
    'a browser that signs in as someone else moves to them');
  set local role authenticated;
  select public.push_unsubscribe ('https://fcm.googleapis.com/fcm/send/six');
  select tests.ok((select devices = 0 from public.push_state (null)), 'and you can remove your own');

  set local request.jwt.claim.sub = :'sub';
  select public.push_unsubscribe_all ();
  select tests.ok((select devices = 0 from public.push_state (null)), 'notify off removes every device');

  set local request.jwt.claim.sub = :'bad';
  select tests.raises($sql$select public.push_subscribe ('https://fcm.googleapis.com/x', 'k', 'a')$sql$,
    'an unverified account cannot ask');

  select tests.raises($sql$select * from public.claim_pushes ()$sql$, 'a browser cannot claim alerts');
  select tests.raises($sql$select public.push_kick_allowed ()$sql$, 'or spend the kick allowance');
  select tests.raises($sql$select public.drop_push_endpoint ('x')$sql$, 'or drop a device directly');
  select tests.raises($sql$select count(*) from public.push_subscriptions$sql$, 'or read the keys');
  select tests.raises($sql$select count(*) from public.push_alerts$sql$, 'or the alert log');
  select tests.raises($sql$select count(*) from public.push_settings$sql$, 'or the settings');
rollback;

begin;
  set local role anon;
  select tests.raises($sql$select * from public.push_state (null)$sql$, 'a signed-out reader has no alert state');
rollback;

-- The signal. Never allowed to stop a reply.
begin;
  insert into auth.users (id, aud, role, email) values
    (:'sub', 'authenticated', 'authenticated', 'sub@mail.thewall.social'),
    (:'rep', 'authenticated', 'authenticated', 'rep@mail.thewall.social');
  insert into public.profiles (id, name, verified_at) values (:'sub', 'pushsub', now()), (:'rep', 'pushrep', now());
  insert into public.push_subscriptions (endpoint, profile_id, p256dh, auth) values (:'url1', :'sub', 'k', 'a');
  insert into public.posts (room_slug, post_no, author_id, body)
  values ('poker', 7700, :'sub', 'signalled'), ('poker', 7701, '44444444-4444-4444-8444-444444444444', 'nobody asked');

  create schema if not exists net;
  create table net.calls (url text);
  create function net.http_post (url text, body jsonb, headers jsonb, timeout_milliseconds integer)
  returns bigint language plpgsql as $f$
    begin insert into net.calls values (url); return 1; end;
  $f$;

  insert into public.replies (post_id, author_id, body)
  select id, :'rep', 'one' from public.posts where post_no = 7700;
  select tests.ok((select count(*) from net.calls) = 0, 'with no site address set, nothing signals');

  update public.push_settings set kick_url = 'https://thewall.test/api/push/kick';
  insert into public.replies (post_id, author_id, body)
  select id, :'rep', 'two' from public.posts where post_no = 7700;
  select tests.ok((select count(*) from net.calls where url like '%/api/push/kick') = 1, 'with one set, a reply signals');

  insert into public.replies (post_id, author_id, body)
  select id, :'rep', 'three' from public.posts where post_no = 7701;
  select tests.ok((select count(*) from net.calls) = 1, 'and only when somebody it concerns has a device');

  create or replace function net.http_post (url text, body jsonb, headers jsonb, timeout_milliseconds integer)
  returns bigint language plpgsql as $f$
    begin raise exception 'the network is on fire'; end;
  $f$;
  insert into public.replies (post_id, author_id, body)
  select id, :'rep', 'four' from public.posts where post_no = 7700;
  select tests.ok((select count(*) from public.replies where body = 'four') = 1, 'a failing signal does not stop the reply');

  drop schema net cascade;
  insert into public.replies (post_id, author_id, body)
  select id, :'rep', 'five' from public.posts where post_no = 7700;
  select tests.ok((select count(*) from public.replies where body = 'five') = 1, 'and neither does pg_net being missing');
rollback;

-- The allowance, and erasure.
begin;
  select tests.ok(
    has_function_privilege('service_role', 'public.claim_pushes(integer)', 'execute')
    and has_function_privilege('service_role', 'public.push_kick_allowed()', 'execute')
    and has_function_privilege('service_role', 'public.drop_push_endpoint(text)', 'execute'),
    'the server can claim, count kicks and drop dead devices'
  );
  update public.push_settings set window_started = now(), kicks = 59;
  select tests.ok(public.push_kick_allowed (), 'the sixtieth kick in a minute is allowed');
  select tests.ok(not public.push_kick_allowed (), 'and the sixty-first is not');
  update public.push_settings set window_started = now() - interval '2 minutes';
  select tests.ok(public.push_kick_allowed (), 'and a minute later it is again');

  insert into auth.users (id, aud, role, email) values (:'sub', 'authenticated', 'authenticated', 'sub@mail.thewall.social');
  insert into public.profiles (id, name, verified_at) values (:'sub', 'pushsub', now());
  insert into public.push_subscriptions (endpoint, profile_id, p256dh, auth) values (:'url1', :'sub', 'k', 'a');
  insert into public.posts (room_slug, post_no, author_id, body) values ('poker', 7800, :'sub', 'x');
  insert into public.push_alerts (profile_id, post_id) select :'sub', id from public.posts where post_no = 7800;
  select public.forget ('pushsub');
  select tests.ok(
    (select count(*) from public.push_subscriptions where profile_id = :'sub') = 0
    and (select count(*) from public.push_alerts where profile_id = :'sub') = 0,
    'forget removes devices and the alert log'
  );
rollback;

select tests.ok(
  (select kick_url is null from public.push_settings),
  'the site address starts empty'
);

\echo ''
\echo 'team updates, opt-in (20261201010000)'

-- Nobody has said yes just because the migration ran: no default, no backfill.
select tests.ok(
  not exists (select 1 from public.news_settings where subscribed),
  'applying it opts nobody in'
);

\set newsy 'c1c1c1c1-0000-4000-8000-000000000001'
\set quiet 'c1c1c1c1-0000-4000-8000-000000000002'

begin;
  insert into auth.users (id, aud, role, email) values
    (:'newsy', 'authenticated', 'authenticated', 'newsy@mail.thewall.social'),
    (:'quiet', 'authenticated', 'authenticated', 'quiet@mail.thewall.social');
  insert into public.profiles (id, name, verified_at) values
    (:'newsy', 'newsy', now()), (:'quiet', 'newsquiet', now());

  set local role authenticated;
  set local request.jwt.claim.sub = :'quiet';
  select tests.ok(public.news_state () = false, 'an account that never answered is off');

  set local request.jwt.claim.sub = :'newsy';
  select tests.ok(public.set_news (true, 'signup') = true, 'yes at signup turns it on');
  select tests.ok(public.news_state () = true, 'and is remembered');
  select tests.raises($sql$select public.set_news (true, 'a checkbox')$sql$, 'a yes has to say how it was given');

  set local role postgres;
  select tests.ok(
    (select subscribed and subscribed_via = 'signup' and subscribed_at > now() - interval '1 minute'
       from public.news_settings where profile_id = :'newsy'),
    'the yes is recorded with when and how'
  );
  select tests.ok(
    (select array_agg(name::text) from public.news_recipients ()) = array['newsy'],
    'only somebody who said yes is a recipient'
  );

  set local role authenticated;
  set local request.jwt.claim.sub = :'newsy';
  select public.set_news (false);
  set local role postgres;
  select tests.ok(
    (select not subscribed and unsubscribed_at is not null and subscribed_via = 'signup'
       from public.news_settings where profile_id = :'newsy'),
    'news off turns it off, and keeps when the yes was given'
  );
  select tests.ok((select count(*) from public.news_recipients ()) = 0, 'and nobody is a recipient');

  set local role authenticated;
  select tests.ok(public.set_news (true) = true, 'news on is the other way to say yes');
  set local role postgres;
  select tests.ok(
    (select subscribed_via = 'news on' from public.news_settings where profile_id = :'newsy'),
    'and records that it came from there'
  );

  -- Not to an address nobody has proved they read, nor to somebody banned.
  update public.profiles set verified_at = null where id = :'newsy';
  select tests.ok((select count(*) from public.news_recipients ()) = 0, 'not before the key is followed');
  update public.profiles set verified_at = now(), banned_at = now() where id = :'newsy';
  select tests.ok((select count(*) from public.news_recipients ()) = 0, 'not to somebody banned');
  update public.profiles set banned_at = null where id = :'newsy';
  update auth.users set email = 'newsy@seed.invalid' where id = :'newsy';
  select tests.ok((select count(*) from public.news_recipients ()) = 0, 'not to an address that cannot receive');
  update auth.users set email = 'newsy@mail.thewall.social' where id = :'newsy';

  -- The link in an update.
  select tests.ok(
    public.news_unsubscribe ((select token from public.news_settings where profile_id = :'newsy')),
    'the link in an update turns it off'
  );
  select tests.ok(public.news_state () is not null and not (select subscribed from public.news_settings where profile_id = :'newsy'),
    'and it stays off');
  select tests.ok(not public.news_unsubscribe (gen_random_uuid ()), 'a link that matches nothing does nothing');
  select tests.ok(
    (select token from public.news_settings where profile_id = :'newsy')
      is distinct from (select token from public.notify_settings where profile_id = :'newsy'),
    'and it is not the daily email’s link'
  );

  -- The table refuses a yes with no record of how it was given.
  select tests.raises(
    $sql$insert into public.news_settings (profile_id, subscribed) values ('c1c1c1c1-0000-4000-8000-000000000002', true)$sql$,
    'a yes without when and how cannot be stored'
  );

  select public.forget ('newsy');
  select tests.ok(
    (select count(*) from public.news_settings where profile_id = :'newsy') = 0,
    'forget removes it'
  );
rollback;

begin;
  set local role anon;
  select tests.raises($sql$select public.news_state ()$sql$, 'a signed-out reader has no setting');
  select tests.raises($sql$select public.news_unsubscribe (gen_random_uuid ())$sql$, 'or a way to use the link directly');
rollback;

begin;
  set local role authenticated;
  set local request.jwt.claim.sub = 'c1c1c1c1-0000-4000-8000-000000000002';
  select tests.raises($sql$select count(*) from public.news_settings$sql$, 'a browser cannot read who said yes');
  select tests.raises($sql$select * from public.news_recipients ()$sql$, 'or the list of recipients');
rollback;

select tests.ok(
  has_function_privilege('service_role', 'public.news_recipients()', 'execute')
  and has_function_privilege('service_role', 'public.news_unsubscribe(uuid)', 'execute'),
  'the server can read the list and act on the link'
);

\echo ''
\echo 'all schema tests passed'
