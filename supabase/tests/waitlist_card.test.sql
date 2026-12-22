begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions, pg_temp;
select no_plan();

insert into auth.users(id, aud, role, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
select ('00000000-0000-0000-0000-00000000e70' || n)::uuid, 'authenticated', 'authenticated', 'waitcard-' || n || '@example.test', now(), '{}', '{}', now(), now() from generate_series(1, 2) n;
insert into public.admin_users(user_id) values ('00000000-0000-0000-0000-00000000e701');
insert into public.clients(id, auth_user_id, first_name, last_name, email, phone)
values ('00000000-0000-4000-8000-00000000e712', '00000000-0000-0000-0000-00000000e702', 'Wanda', 'Card', 'waitcard-2@example.test', '+44 7700 900712');
update public.notification_deliveries set read_at = now() where channel = 'in_app' and read_at is null;
delete from public.waitlist_requests;

create function pg_temp.today() returns date language sql as $$ select (now() at time zone 'Europe/London')::date $$;
create function pg_temp.id(n integer) returns uuid language sql as $$ select ('00000000-0000-4000-8000-00000000e72' || n)::uuid $$;
create function pg_temp.want(n integer, p_name text, p_phone text, p_email text, p_client uuid, p_day integer, p_from integer default 1020, p_to integer default 1110) returns void language plpgsql as $$
begin
  insert into public.waitlist_requests(id, client_id, contact_name, contact_phone, contact_email, requested_date, preferred_from_minutes, preferred_to_minutes, duration_minutes, created_at)
  values (pg_temp.id(n), p_client, p_name, p_phone, p_email, pg_temp.today() + p_day, p_from, p_to, 90, now() - interval '1 hour');
  insert into public.event_outbox(event_type, aggregate_type, aggregate_id, payload)
  values ('waitlist.joined', 'waitlist', pg_temp.id(n), jsonb_build_object('waitlist_id', pg_temp.id(n), 'from_minutes', p_from, 'to_minutes', p_to, 'duration_minutes', 90));
end; $$;
create function pg_temp.book(p_ref text, p_status text default 'confirmed', p_made timestamptz default now()) returns void language sql as $$
  insert into public.bookings(booking_reference, client_id, service_area_id, date, start_minutes, treatment_duration_minutes, travel_buffer_minutes, booking_status, source_channel,
    created_by_actor_type, service_area_name_snapshot, service_subtotal_gbp, enhancements_total_gbp, travel_fee_gbp, congestion_fee_gbp, total_gbp, address_snapshot, created_at, cancelled_at)
  select p_ref, '00000000-0000-4000-8000-00000000e712', (select id from public.service_areas order by id limit 1), pg_temp.today() + 20, 600, 60, 60,
    p_status, 'web', 'client', 'Test', 100, 0, 0, 0, 100, '1 Card Road, London', p_made, case when p_status = 'cancelled' then p_made end;
$$;
create function pg_temp.as_admin() returns void language sql as $$
  select set_config('role', 'authenticated', true), set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000e701","role":"authenticated"}', true);
$$;
create function pg_temp.waiting() returns text language sql as $$ select coalesce(string_agg(right(x->>'id', 1), '' order by x->>'id'), '') from jsonb_array_elements(public.admin_alert_todo()) x where x->>'kind' = 'waitlist' $$;

select pg_temp.as_admin();
select set_config('t.before', public.admin_unread_notification_count()::text, true);
set local role postgres;
select pg_temp.want(1, 'By Profile', null, 'other@example.test', '00000000-0000-4000-8000-00000000e712', 5);
select pg_temp.want(2, 'By Email', null, 'WaitCard-2@example.test', null, 5);
select pg_temp.want(3, 'By Phone', '07700 900712', null, null, 5);
select pg_temp.want(4, 'Someone Else', '07700 900799', 'else@example.test', null, 5);
select pg_temp.want(5, 'Too Late', '07700 900798', null, null, -1);
select pg_temp.want(6, 'Any' || chr(10) || 'Time', '07700 900797', null, null, 6, 0, 1440);
select pg_temp.book('WAITCARD-OLD', 'confirmed', now() - interval '2 days');
select pg_temp.as_admin();
select is(pg_temp.waiting(), '12346', 'everyone waiting is red, whether or not they are a client yet, but not once their time has passed; an earlier booking changes nothing');
select is(public.admin_unread_notification_count() - current_setting('t.before')::integer, 5, 'each counts once, and the one whose time has passed not at all');
select is((select x->>'until_minutes' || '/' || (x->>'minutes') || '/' || (x->>'start_minutes') from jsonb_array_elements(public.admin_alert_todo()) x where x->>'id' = pg_temp.id(4)::text), '1110/90/1020', 'with the time they asked for and how long');
set local role postgres;
select is((select d.title from public.notification_deliveries d join public.event_outbox e on e.id = d.event_id where e.aggregate_id = pg_temp.id(6) and d.channel = 'telegram'),
  'Waitlist: Any Time wants ' || to_char(pg_temp.today() + 6, 'FMDy FMDD FMMon'), 'the title is one line saying who and when');

select pg_temp.as_admin();
select public.admin_mark_notifications_read(null);
select is(pg_temp.waiting(), '12346', 'Clear all does not clear them');
select public.admin_update_waitlist(pg_temp.id(6), 'offered');
select is(pg_temp.waiting(), '1234', 'offering a time does');
select public.admin_update_waitlist(pg_temp.id(6), 'reopen');
select is(pg_temp.waiting(), '12346', 'and it is back if they have not answered');
select public.admin_update_waitlist(pg_temp.id(6), 'not_needed');
set local role postgres;
select pg_temp.book('WAITCARD-CANCELLED', 'cancelled');
select pg_temp.as_admin();
select is(pg_temp.waiting(), '1234', 'a cancelled booking does not count as booked');
set local role postgres;
select pg_temp.book('WAITCARD-NEW');
update public.notification_deliveries d set read_at = null from public.event_outbox e where e.id = d.event_id and e.event_type = 'waitlist.joined' and d.channel = 'in_app';
select pg_temp.as_admin();
select is(pg_temp.waiting(), '4', 'once they book, by profile, email or phone, they are no longer waiting');
select is(public.admin_unread_notification_count() - current_setting('t.before')::integer, 1, 'and their unopened alerts do not come back into the number');

-- Asking again (found by the fresh audit).
set local role postgres;
create function pg_temp.alerts(n integer) returns bigint language sql as $$ select count(*) from public.event_outbox where event_type = 'waitlist.joined' and aggregate_id = pg_temp.id(n) $$;
create function pg_temp.ask(p_phone text, p_start integer) returns uuid language sql as $$ select public.ask_for_time(pg_temp.today() + 5, p_start, 90, p_phone) $$;
select set_config('request.jwt.claims', '{}', true);
select is(pg_temp.ask('07700 900799', 1020), pg_temp.id(4), 'the same wish again is the same request');
select is(pg_temp.alerts(4), 1::bigint, 'and no second alert');
select pg_temp.ask('07700 900799', 1200);
select is(pg_temp.alerts(4), 2::bigint, 'another time the same day is a new alert');
select pg_temp.as_admin();
select public.admin_update_waitlist(pg_temp.id(4), 'offered');
set local role postgres;
select set_config('request.jwt.claims', '{}', true);
select pg_temp.ask('07700 900799', 1200);
select pg_temp.ask('07700 900712', 1020);
select is(pg_temp.alerts(4) || '/' || pg_temp.alerts(3), '3/2', 'so is asking again after an offer, or after booking something');
select pg_temp.as_admin();
select is(pg_temp.waiting(), '34', 'and both are waiting again');
set local role postgres;
select pg_temp.want(7, 'Visitor', '07700 900796', null, null, 7);
select is((select d.title from public.notification_deliveries d join public.event_outbox e on e.id = d.event_id where e.aggregate_id = pg_temp.id(7) and d.channel = 'telegram'),
  'Waitlist: 07700 900796 wants ' || to_char(pg_temp.today() + 7, 'FMDy FMDD FMMon'), 'somebody without a name is named by their phone number');
select is(has_function_privilege('anon', 'public.waitlist_booked_since(uuid)', 'execute') or has_function_privilege('authenticated', 'public.waitlist_booked_since(uuid)', 'execute'), false, 'nobody outside can ask whether someone has booked');
select pg_temp.as_admin();
select set_config('t.before', public.admin_unread_notification_count()::text, true);
set local role postgres;
with e as (insert into public.event_outbox(event_type, aggregate_type, aggregate_id) values ('client.test', 'client', gen_random_uuid()) returning id)
insert into public.notification_deliveries(event_id, channel, audience, recipient, title, body, link_path, status, sent_at) select id, 'in_app', 'admin', 'admin', 'x', 'x', '/admin/clients', 'sent', now() from e;
select pg_temp.as_admin();
select is(public.admin_unread_notification_count()::text, current_setting('t.before'), 'an alert about a client who was deleted is not counted, as the page does not show it');
set local role authenticated;
select throws_ok('select * from public.alert_todo()', '42501', null, 'the list behind it stays closed');
select * from finish();
rollback;
