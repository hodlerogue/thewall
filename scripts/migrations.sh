#!/usr/bin/env bash
#
# One object per migration that only that migration creates.
#
# Sourced by db-deploy.sh and db-check.sh so the two can never disagree about
# what "applied" means. It exists because a hosted project does not get its
# migrations from a CLI — they are pasted into the SQL editor one at a time, by
# hand, at whatever moment each was written. So "some of them" is the normal
# state, and every probe here is the difference between a feature working and a
# feature failing silently in somebody's browser.
#
# Adding a migration means adding a line. The check in db-deploy.sh will fail
# loudly if you forget, rather than skipping your migration forever.

MIGRATION_PROBES=(
  "20260803000000_initial_schema.sql|select to_regproc('public.create_post') is not null"
  "20260803010000_signup_rate_limit.sql|select to_regclass('public.signup_attempts') is not null"
  "20260803020000_verify_to_continue.sql|select exists (select 1 from information_schema.columns where table_name = 'profiles' and column_name = 'verified_at')"
  "20260804000000_column_scoped_grants.sql|select to_regproc('public.mark_verified') is not null"
  "20260804010000_mail.sql|select to_regproc('public.mail_count') is not null"
  "20260804020000_moderation.sql|select to_regproc('public.hide_post') is not null"
  "20260804030000_rename.sql|select to_regproc('public.change_name') is not null"
  "20260804040000_erasure.sql|select to_regproc('public.forget') is not null"
  "20260804050000_walls.sql|select exists (select 1 from information_schema.columns where table_name = 'rooms' and column_name = 'owner_id')"
  "20260805000000_user_rooms.sql|select to_regproc('public.create_room') is not null"
  "20260805010000_terms_accepted.sql|select exists (select 1 from information_schema.columns where table_name = 'profiles' and column_name = 'terms_accepted_at')"
  # No new object — this one re-creates two functions. Probed by behaviour
  # instead: the fixed version joins rooms, so its definition mentions it.
  # Or reads `answers`, which carries those filters since 20261110000000.
  "20260805020000_mail_respects_hiding.sql|select pg_get_functiondef('public.mail_count()'::regprocedure) ~ 'hidden_at|answers'"
  "20260805030000_about_is_a_route.sql|select exists (select 1 from public.reserved_slugs where slug = 'about')"
  "20260805040000_feed.sql|select to_regproc('public.wall_feed') is not null"
  "20260805050000_insert_grants.sql|select not has_table_privilege('authenticated', 'public.profiles', 'insert')"
  # No new object again — two rows and a re-ordering. Probed by the rows.
  "20260806000000_three_more_rooms.sql|select count(*) = 3 from public.rooms where slug in ('crypto', 'movies', 'feedback') and curated"
  "20260806010000_notify_optin.sql|select to_regclass('public.notify_settings') is not null"
  "20260806020000_rooms_grew_out_of.sql|select to_regproc('public.rooms_from') is not null"
  # The default is the product decision, so the default is what is probed —
  # the trigger could exist while the column still said false.
  "20260808000000_notify_on_by_default.sql|select column_default = 'true' from information_schema.columns where table_name = 'notify_settings' and column_name = 'daily'"
  # Probed by the filter itself: the function could exist unchanged and this
  # migration would still not have been applied.
  "20260809000000_no_mail_to_nowhere.sql|select pg_get_functiondef('public.pending_digests()'::regprocedure) like '%invalid|localhost%'"
  # Probed by the shape of the fix, not by the view existing: the view answers
  # identically either way, and what this migration added is a lateral of the
  # feed's own. Not by looking for `or`, which the fade clause and every ORDER BY
  # still contain.
  "20260810000000_lobby_uses_its_index.sql|select pg_get_viewdef('public.room_overview'::regclass) like '%) feed ON%'"
  "20260811000000_reply_to_a_reply.sql|select to_regproc('public.create_reply') is not null"
  # Probed by the number, not by the constraint existing — it existed before.
  "20260812000000_four_thousand.sql|select pg_get_constraintdef(oid) like '%4000%' from pg_constraint where conname = 'posts_body_length'"
  "20260812010000_hello_is_a_route.sql|select exists (select 1 from public.reserved_slugs where slug = 'hello')"
  # The re-signature, not the revokes: a project could have had the grants
  # tightened by hand, but nothing else creates mark_verified(uuid).
  "20260812020000_grants_are_a_denylist.sql|select to_regprocedure('public.mark_verified(uuid)') is not null"
  # No new object — only updates. The comment it leaves on the column is the
  # one thing nothing else writes.
  "20260907000000_furniture_is_named.sql|select col_description('public.rooms'::regclass, attnum) like '%20260907000000%' from pg_attribute where attrelid = 'public.rooms'::regclass and attname = 'curated'"
  "20261015000000_room_descriptions.sql|select to_regproc('public.describe_room') is not null"
  "20261016000000_reports.sql|select to_regclass('public.reports') is not null"
  # By what it returns: the function existed before, and has a new argument since.
  "20261017000000_reply_numbers_in_search.sql|select exists (select 1 from pg_proc where proname = 'search_said' and pronamespace = 'public'::regnamespace and pg_get_function_result(oid) like '%reply_no%')"
  # Only ever changes the old wording, so "not the old wording" is what applied means.
  "20261021000000_commons_says_what_it_is_for.sql|select gloss <> 'everything, briefly' from public.rooms where slug = 'commons'"
  "20261022000000_grown_rooms_leave_the_lobby.sql|select to_regproc('public.room_is_alive') is not null"
  "20261023000000_older_on_a_person.sql|select exists (select 1 from pg_proc where proname = 'search_said' and pronamespace = 'public'::regnamespace and pg_get_function_identity_arguments(oid) like '%p_before%')"
  "20261110000000_answers_to_your_reply_are_mail.sql|select to_regclass('public.answers') is not null"
  "20261110010000_push.sql|select to_regclass('public.push_subscriptions') is not null"
  "20261201000000_alerts_say_who.sql|select pg_get_function_result('public.claim_pushes(integer)'::regprocedure) like '%authors%'"
  "20261201010000_team_updates.sql|select to_regclass('public.news_settings') is not null"
  # Wording only, so the wording is what applied means.
  "20261205000000_push_notifications_wording.sql|select prosrc like '%for push notifications.%' from pg_proc where oid = 'public.push_subscribe(text, text, text)'::regprocedure"
)

probe_for() {
  local wanted="$1" entry
  for entry in "${MIGRATION_PROBES[@]}"; do
    if [ "${entry%%|*}" = "${wanted}" ]; then
      printf '%s' "${entry#*|}"
      return 0
    fi
  done
  return 1
}
