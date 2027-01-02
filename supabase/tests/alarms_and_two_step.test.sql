begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions, pg_temp;
select no_plan();

delete from public.system_alerts;
delete from public.sender_heartbeat;

-- Page crashes
select ok(public.record_page_crash('/', 'x is not a function', 'iPhone, Safari'), 'A page that breaks makes an alert');
select ok(not public.record_page_crash('/', 'x is not a function', 'Android, Chrome'), 'The same one again does not make a second');
select is((select occurrences from public.system_alerts), 2, 'It is counted instead');
select ok(public.record_page_crash('/', 'other ' || n, 'x'), 'Different ones are new: ' || n) from generate_series(1, 2) n;
select ok(not public.record_page_crash('/', 'a fourth', 'x'), 'No more than three an hour');
select is((select count(*) from public.system_alerts), 3::bigint, 'And the extra ones are not kept');
select lives_ok($$ select public.record_page_crash(null, repeat('a', 5000), null) $$, 'Empty or very long details are no problem');

-- Sending
select is((select count(*) from public.claim_system_alerts(2)), 2::bigint, 'The sender takes a few at a time');
select is((select count(*) from public.claim_system_alerts(20)), 1::bigint, 'And never the same one twice');
select public.complete_system_alert(id, false, 'no') from public.system_alerts where alert_key = md5('/|x is not a function');
select is((select status from public.system_alerts where alert_key = md5('/|x is not a function')), 'failed', 'A failed one waits');
select is((select count(*) from public.claim_system_alerts(20)), 0::bigint, 'It is not tried again at once');
update public.system_alerts set next_attempt_at = now() - interval '1 minute' where status = 'failed';
select is((select count(*) from public.claim_system_alerts(20)), 1::bigint, 'But it is tried again later');

-- A message that is given up on
insert into public.event_outbox(id, event_type, aggregate_type, aggregate_id) values ('00000000-0000-4000-8000-00000000a101', 'test.alarm', 'booking', gen_random_uuid());
insert into public.notification_deliveries(id, event_id, channel, audience, recipient, title, body, link_path, status, attempt_count)
values ('00000000-0000-4000-8000-00000000a102', '00000000-0000-4000-8000-00000000a101', 'email', 'client', 'someone@example.test', 'Your appointment is confirmed', 'x', '/admin/bookings/x', 'sending', 4);
select public.complete_notification_delivery('00000000-0000-4000-8000-00000000a102', false, 'Email: bad address');
select is((select count(*) from public.system_alerts where kind = 'message_failed'), 0::bigint, 'The fourth failure is not the end, so no alert');
update public.notification_deliveries set status = 'sending', attempt_count = 5 where id = '00000000-0000-4000-8000-00000000a102';
select public.complete_notification_delivery('00000000-0000-4000-8000-00000000a102', false, 'Email: bad address');
select is((select count(*) from public.system_alerts where kind = 'message_failed'), 1::bigint, 'The fifth makes an alert');
select unalike((select body from public.system_alerts where kind = 'message_failed'), '%someone@example.test%', 'Without the client''s address in it');
delete from public.notification_deliveries where id = '00000000-0000-4000-8000-00000000a102';

-- Many at once, and the ones that are not failures
delete from public.system_alerts;
create function pg_temp.try(p_channel text, p_status text, p_with_email boolean default false) returns void language plpgsql as $f$
declare v_event uuid := gen_random_uuid(); v_id uuid;
begin
  insert into public.event_outbox(id, event_type, aggregate_type, aggregate_id) values (v_event, 'test.alarm', 'booking', gen_random_uuid());
  if p_with_email then insert into public.notification_deliveries(event_id, channel, audience, recipient, title, body, status, sent_at) values (v_event, 'email', 'client', 'a@example.test', 'x', 'x', 'sent', now()); end if;
  insert into public.notification_deliveries(event_id, channel, audience, recipient, title, body, status, attempt_count) values (v_event, p_channel, 'client', '777', 'x', 'x', p_status, 5) returning id into v_id;
  update public.notification_deliveries set status = 'failed' where id = v_id;
end; $f$;
select pg_temp.try('email', 'pending');
select pg_temp.try('telegram_client', 'sending', true);
select is((select count(*) from public.system_alerts), 0::bigint, 'A message stopped on purpose, or a Telegram copy of an email, is no alarm');
select pg_temp.try('telegram_client', 'sending');
select is((select count(*) from public.system_alerts), 1::bigint, 'A Telegram message with no email beside it is');
select pg_temp.try('email', 'sending') from generate_series(1, 8);
select is((select array_agg(alert_key = 'more' order by created_at, alert_key = 'more') from public.system_alerts), array[false, false, false, false, false, true], 'Over five in an hour, one last alert says there are more');
delete from public.system_alerts;
insert into public.notification_deliveries(id, event_id, channel, audience, recipient, title, body, status, attempt_count)
values ('00000000-0000-4000-8000-00000000a104', '00000000-0000-4000-8000-00000000a101', 'email', 'client', 'cut@example.test', 'x', 'x', 'sending', 5);
alter table public.notification_deliveries disable trigger notification_deliveries_set_updated_at;
update public.notification_deliveries set updated_at = now() - interval '1 hour' where id = '00000000-0000-4000-8000-00000000a104';
alter table public.notification_deliveries enable trigger notification_deliveries_set_updated_at;
select public.record_sender_run();
select is((select count(*) from public.system_alerts where kind = 'message_failed'), 1::bigint, 'A last try that was cut off is told too');
delete from public.sender_heartbeat;

-- Google Calendar
insert into public.calendar_connection(id, status) values (true, 'connected') on conflict (id) do update set status = 'connected';
update public.calendar_connection set status = 'needs_reconnect';
select is((select count(*) from public.system_alerts where kind = 'calendar'), 1::bigint, 'A lost calendar connection makes an alert');

-- The heartbeat
update public.notification_deliveries set status = 'sent', sent_at = now() where channel in ('email', 'telegram') and status <> 'sent';
select is(public.app_health(), '{"sender": false, "messages": true, "booking": true}'::jsonb, 'Before the sender ever ran, the sender part says no');
select public.record_sender_run();
select is(public.app_health(), '{"sender": true, "messages": true, "booking": true}'::jsonb, 'After a run all is well');
update public.sender_heartbeat set last_run_at = now() - interval '10 minutes';
select is(public.app_health() ->> 'sender', 'false', 'Ten quiet minutes and it says no');
insert into public.notification_deliveries(id, event_id, channel, audience, recipient, title, body, status, next_attempt_at)
values ('00000000-0000-4000-8000-00000000a103', '00000000-0000-4000-8000-00000000a101', 'email', 'client', 'someone@example.test', 'x', 'x', 'pending', now() - interval '20 minutes');
select is(public.app_health() ->> 'messages', 'false', 'A message waiting too long shows');
select public.record_sender_run(array['reminders']) from generate_series(1, 4);
select is((select count(*) from public.system_alerts where kind = 'sender_job'), 0::bigint, 'A job that fails a few times says nothing yet');
select public.record_sender_run();
select public.record_sender_run(array['reminders']);
select is((select failing from public.sender_heartbeat), '{"reminders": 1}'::jsonb, 'One good run starts the count again');
select public.record_sender_run(array['reminders', null]) from generate_series(1, 6);
select is((select count(*) from public.system_alerts where kind = 'sender_job'), 1::bigint, 'Five in a row makes one alert');

-- Nobody outside the server can use any of it
select ok(not has_function_privilege(r, f, 'execute'), r || ' cannot call ' || f)
from unnest(array['anon', 'authenticated']) r, unnest(array['public.raise_system_alert(text,text,text,text,text)', 'public.record_page_crash(text,text,text)', 'public.record_sender_run(text[])',
  'public.claim_system_alerts(integer)', 'public.complete_system_alert(uuid,boolean,text)', 'public.app_health()']) f;

-- Two-step sign-in
insert into auth.users(id, aud, role, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
select ('00000000-0000-0000-0000-00000000a20' || n)::uuid, 'authenticated', 'authenticated', 'twostep-' || n || '@example.test', now(), '{}', '{}', now(), now() from generate_series(1, 2) n;
insert into public.admin_users(user_id) values ('00000000-0000-0000-0000-00000000a201');
create function pg_temp.as_user(n integer, p_aal text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', '00000000-0000-0000-0000-00000000a20' || n, 'role', 'authenticated', 'aal', p_aal)::text, true) $$;
select pg_temp.as_user(1, 'aal1');
select ok(public.is_booking_admin(), 'Before two-step sign-in is set up, the password is enough');
insert into auth.mfa_factors(id, user_id, friendly_name, factor_type, status, created_at, updated_at, secret)
values ('00000000-0000-4000-8000-00000000a211', '00000000-0000-0000-0000-00000000a201', 'Phone', 'totp', 'unverified', now(), now(), 'x');
select ok(public.is_booking_admin(), 'A set-up left half done locks nobody out');
update auth.mfa_factors set status = 'verified' where id = '00000000-0000-4000-8000-00000000a211';
select ok(not public.is_booking_admin(), 'Once it is set up, the password alone is not enough');
select ok(public.is_admin_account(), 'The account is still known to be the Admin''s');
select throws_ok($$ insert into public.clients(auth_user_id, first_name) values ('00000000-0000-0000-0000-00000000a201', 'Vad') $$, '42501', null, 'Nor is it ever made a client');
select lives_ok($$ insert into public.clients(auth_user_id, first_name) values ('00000000-0000-0000-0000-00000000a202', 'Ava') $$, 'Anybody else is, as before');
set local role authenticated;
select is((select count(*) from public.clients), 0::bigint, 'With the password alone, no client can be read');
select throws_ok($$ select public.admin_new_bookings() $$, null, null, 'Nor an Admin action used');
reset role;
select pg_temp.as_user(1, 'aal2');
select ok(public.is_booking_admin(), 'With the code, the Admin is in');
select pg_temp.as_user(2, 'aal2');
select ok(not public.is_booking_admin() and not public.is_admin_account(), 'A code never makes anybody else the Admin');
select set_config('request.jwt.claims', '', true);
select ok(not public.is_booking_admin(), 'Signed out is never the Admin');

select * from finish();
rollback;
