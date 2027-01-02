-- Talk to Claude (ADR-137). The whole road (a real sign-in, the code, /mcp) is in server/talkToClaude.integration.test.js.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions, pg_temp;
select no_plan();

insert into auth.users(id, email) values ('00000000-0000-4000-8000-00000000c101', 'talk-admin@example.test'), ('00000000-0000-4000-8000-00000000c102', 'talk-client@example.test');
insert into public.admin_users(user_id) values ('00000000-0000-4000-8000-00000000c101');
delete from public.system_alerts;
create function pg_temp.be(p_user text, p_client text default null, p_aal text default 'aal1') returns void language sql as $f$
  select set_config('request.jwt.claims', jsonb_strip_nulls(jsonb_build_object('sub', p_user, 'role', 'authenticated', 'client_id', p_client, 'aal', p_aal))::text, true); $f$;
create function pg_temp.ask(p_action text, p_args jsonb default '{}', p_id uuid default null) returns jsonb language sql as $f$ select public.admin_assistant_call(p_action, p_args, p_id); $f$;

-- Who is the Admin
select pg_temp.be('00000000-0000-4000-8000-00000000c101');
select ok(public.is_booking_admin(), 'Before two-step sign-in is on, the Admin is the Admin');
select pg_temp.be('00000000-0000-4000-8000-00000000c101', 'claude-1');
select ok(not public.is_booking_admin(), 'An assistant signed in as him is not, even without two-step sign-in');
select pg_temp.be('00000000-0000-4000-8000-00000000c101', 'claude-1', 'aal2');
select ok(not public.is_booking_admin(), 'Nor if its token ever said the code was typed');
select throws_ok($$ select public.admin_assistant_status() $$, '42501', null, 'It cannot read the page about itself');
select throws_ok($$ select public.admin_disconnect_assistant() $$, '42501', null, 'Or change its connection');

-- The door
select matches(pg_temp.ask('diary', '{"from":"2030-01-01","to":"2030-01-01"}') ->> 'refused', 'not connected', 'An assistant he did not allow is refused');
select is((select count(*) from public.system_alerts where kind = 'assistant'), 1::bigint, 'And he is warned');
insert into public.admin_assistant_connections(user_id, client_id) values ('00000000-0000-4000-8000-00000000c101', 'claude-1');
select matches(pg_temp.ask('diary', '{"from":"2030-01-01","to":"2030-01-01"}') ->> 'refused', 'Two-step sign-in is off', 'Nothing works with two-step sign-in off');
insert into auth.mfa_factors(id, user_id, factor_type, status, secret, created_at, updated_at) values (gen_random_uuid(), '00000000-0000-4000-8000-00000000c101', 'totp', 'verified', 'x', now(), now());
select is(jsonb_array_length(pg_temp.ask('diary', '{"from":"2030-01-01","to":"2030-01-02"}') -> 'data'), 2, 'The Claude he allowed can read the diary');
select ok(not public.is_booking_admin(), 'And is not the Admin once the answer is given');
select matches(pg_temp.ask('find_clients', '{"query":"zzzz"}') ->> 'data', 'clients', 'It can look for a client');
select throws_ok($$ select pg_temp.ask('mark_paid', '{}', gen_random_uuid()) $$, '22023', 'That cannot be done through Claude.', 'Only what is on the list');
select throws_ok($$ select pg_temp.ask('time_off', '{"ranges":[]}') $$, '22023', null, 'A change needs the yes it belongs to');
select pg_temp.be('00000000-0000-4000-8000-00000000c101', 'claude-2');
select matches(pg_temp.ask('diary', '{"from":"2030-01-01","to":"2030-01-01"}') ->> 'refused', 'not connected', 'Another Claude is not the one he allowed');
select pg_temp.be('00000000-0000-4000-8000-00000000c102', 'claude-1');
select throws_ok($$ select pg_temp.ask('diary', '{}') $$, '42501', null, 'A client''s assistant gets nowhere');
select pg_temp.be('00000000-0000-4000-8000-00000000c101', null, 'aal2');
select throws_ok($$ select pg_temp.ask('diary', '{}') $$, '42501', null, 'The door is for assistants only');

-- Time off and opening it again
create temporary table d as select (now() at time zone 'Europe/London')::date + 400 as day;
insert into public.working_hours_overrides(date, available, start_minutes, end_minutes, start_mode) select day + n, true, 600, 1200, 'flexible' from d, generate_series(0, 4) n
  on conflict (date) do update set available = true, start_minutes = 600, end_minutes = 1200;
create function pg_temp.off() returns text[] language sql as $f$
  select coalesce(array_agg((k.date - d.day) || ':' || k.start_minutes || '-' || k.end_minutes order by k.date, k.start_minutes), '{}') from public.calendar_blocks k, d where k.date between d.day and d.day + 4; $f$;
select pg_temp.be('00000000-0000-4000-8000-00000000c101', 'claude-1');
select is(pg_temp.ask('time_off', jsonb_build_object('title', 'Holiday', 'ranges', jsonb_build_array(jsonb_build_object('from', day, 'from_minutes', 840, 'to', day + 3, 'to_minutes', 720))), '00000000-0000-4000-8000-00000000c201') -> 'data', '{}'::jsonb, 'A holiday with hours is taken') from d;
select is(pg_temp.off(), array['0:840-1440', '1:0-1440', '2:0-1440', '3:0-720'], 'From the first hour to the last');
select is(pg_temp.ask('time_off', '{"ranges":"anything"}', '00000000-0000-4000-8000-00000000c201') -> 'data' ->> 'already_done', 'true', 'The same yes twice does it once');
select is(pg_temp.ask('done', '{}', '00000000-0000-4000-8000-00000000c201') -> 'data' ->> 'already_done', 'true', 'And it can ask whether it was done');
select pg_temp.ask('open_time', jsonb_build_object('from', day + 1, 'to', day + 1, 'from_minutes', 720, 'to_minutes', 900), gen_random_uuid()) from d;
select is(pg_temp.off(), array['0:840-1440', '1:0-720', '1:900-1440', '2:0-1440', '3:0-720'], 'Hours opened in the middle leave the rest off');
select is((select count(distinct group_id) from public.calendar_blocks k, d where k.date between d.day and d.day + 4), 2::bigint, 'As two stretches');
select is((select count(*) from d, public.calendar_desired_events(day, day + 4) e where e.kind = 'time_off'), 2::bigint, 'Both are in his Google Calendar');
select pg_temp.ask('open_time', jsonb_build_object('from', day, 'to', day + 3), gen_random_uuid()) from d;
select is(pg_temp.off(), '{}'::text[], 'Whole days opened take it all away');
select is((select count(*) from d, public.calendar_desired_events(day, day + 4) e where e.kind = 'time_off'), 0::bigint, 'And out of his Google Calendar');
update public.working_hours_overrides set available = false, start_minutes = null, end_minutes = null from d where date = d.day + 4;
select is((select array_agg(e.title) from d, public.calendar_desired_events(day, day + 4) e where e.kind = 'time_off'), array['Day off'], 'A day marked as a day off is there too');

insert into public.calendar_blocks(group_id, date, start_minutes, end_minutes, kind) select gen_random_uuid(), day + 1, 780, 840, 'blocked' from d;
select is((select count(*) from d, public.calendar_desired_events(day, day + 3) e where e.kind = 'time_off'), 0::bigint, 'A short gap without a name is not time off');
delete from public.calendar_sync_queue;
insert into public.calendar_sync_queue(booking_id, queued_at) values ('00000000-0000-4000-8000-00000000c301', now() - interval '2 hours');
insert into public.clients(id, first_name) values ('00000000-0000-4000-8000-00000000c302', 'Queue');
insert into public.bookings(id, booking_reference, client_id, service_area_id, date, start_minutes, treatment_duration_minutes, booking_status, source_channel, address_snapshot, service_area_name_snapshot, total_gbp)
select '00000000-0000-4000-8000-00000000c303', 'TALK-1', '00000000-0000-4000-8000-00000000c302', a.id, d.day + 1, 600, 60, 'confirmed', 'test', '1 Test Street', a.name, 85 from d, public.service_areas a where a.slug = 'chelsea';
update public.calendar_sync_queue set next_attempt_at = now() - interval '1 second', queued_at = case when booking_id = '00000000-0000-4000-8000-00000000c303' then now() else now() - interval '2 hours' end;
select is((select booking_id from public.claim_calendar_sync(1)), '00000000-0000-4000-8000-00000000c303'::uuid, 'A booking goes to Google before time off that has waited longer');

-- Names heard by a microphone
select ok(public.assistant_alike('Katherine', 'Catherine') > 0.45 and public.assistant_alike('Katherine', 'Peter') < 0.45, 'Names that sound alike are told from those that do not');

-- Nothing else is open
select is((select array_agg(p.proname::text order by p.proname::text) from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prorettype <> 'trigger'::regtype and (p.proname like 'assistant\_%' or p.proname like '%\_assistant%' or p.proname in ('require_admin_in_person', 'admin_has_two_step'))
  and has_function_privilege('authenticated', p.oid, 'execute')), array['admin_allow_assistant', 'admin_assistant_call', 'admin_assistant_status', 'admin_disconnect_assistant', 'admin_reconnect_assistant'], 'Signed-in people can call only these five');
select is((select count(*) from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prorettype <> 'trigger'::regtype and (p.proname like 'assistant\_%' or p.proname like '%\_assistant%') and has_function_privilege('anon', p.oid, 'execute')), 0::bigint, 'And visitors none');
select ok(not has_table_privilege('authenticated', 'public.admin_assistant_changes', 'select') and not has_table_privilege('anon', 'public.admin_assistant_connections', 'select'), 'The lists are not open to read');
select * from finish();
rollback;
