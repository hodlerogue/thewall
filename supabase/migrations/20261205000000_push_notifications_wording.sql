-- What the site calls them: push notifications, not alerts.
--
-- Wording only. push_subscribe is the same function as in 20261110010000,
-- word for word, except for the three messages a person can see when it says
-- no, which now say "push notifications" like the rest of the site. Its grants
-- carry over, since `create or replace` keeps them.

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
    raise exception 'you have to be signed in for push notifications.' using errcode = 'insufficient_privilege';
  end if;

  select verified_at, banned_at into v_verified, v_banned from public.profiles where id = v_id;
  if v_banned is not null then
    raise exception 'this account can’t have push notifications.' using errcode = 'insufficient_privilege';
  end if;
  if v_verified is null then
    raise exception 'check your email first, then ask for push notifications.' using errcode = 'insufficient_privilege';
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
