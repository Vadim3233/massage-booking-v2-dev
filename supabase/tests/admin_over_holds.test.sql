begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions, pg_temp;
select no_plan();

-- The Admin always comes first (20261231100000_admin_over_holds.sql): a time a client is holding on the booking page never stops the Admin,
-- the client is never double booked, and the booking page itself still counts every hold.
-- Fixtures: an Admin, a client with an account, one treatment, one area, days open 14:30 to 22:00 (as Wed 2 Dec 2026 was), in a run (chain) unless said.
insert into auth.users(id, aud, role, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
values ('00000000-0000-0000-0000-00000000e101', 'authenticated', 'authenticated', 'holds-admin@example.test', now(), '{}', '{}', now(), now()),
       ('00000000-0000-0000-0000-00000000e102', 'authenticated', 'authenticated', 'holds-client@example.test', now(), '{}', '{}', now(), now());
insert into public.admin_users(user_id) values ('00000000-0000-0000-0000-00000000e101');
insert into public.clients(id, first_name, last_name, email, phone, auth_user_id)
values ('00000000-0000-4000-8000-00000000e201', 'Perry', 'Test', 'holds-perry@example.test', '+44 7700 900111', null),
       ('00000000-0000-4000-8000-00000000e202', 'Cleo', 'Client', 'holds-client@example.test', '+44 7700 900112', '00000000-0000-0000-0000-00000000e102');
insert into public.client_addresses(id, client_id, address_line_1, city, postcode, is_default)
values ('00000000-0000-4000-8000-00000000e203', '00000000-0000-4000-8000-00000000e201', '7 Test Terrace', 'London', 'SW10 0TQ', true);
insert into public.services(id, slug, name, active, display_order) values ('00000000-0000-4000-8000-00000000e301', 'holds-treatment', 'Holds treatment', true, 993);
insert into public.service_duration_prices(service_id, duration_minutes, price_gbp, active)
values ('00000000-0000-4000-8000-00000000e301', 60, 90, true), ('00000000-0000-4000-8000-00000000e301', 90, 125, true);
insert into public.service_areas(id, slug, name, active, travel_surcharge_gbp, congestion_fee_gbp, display_order)
values ('00000000-0000-4000-8000-00000000e401', 'holds-area', 'Holds area', true, 0, 0, 993);
insert into public.business_settings(key, value) values ('new_client_booking_limit', '20'), ('returning_client_booking_limit', '20'), ('booking_horizon_days', '40'), ('minimum_notice_minutes', '120')
  on conflict (key) do update set value = excluded.value;

create function pg_temp.day(p integer) returns date language sql as $$ select (clock_timestamp() at time zone 'Europe/London')::date + p; $$;
insert into public.working_hours_overrides(date, available, start_minutes, end_minutes, start_mode)
select pg_temp.day(d), true, 870, 1320, 'flexible' from generate_series(10, 16) d;
create function pg_temp.as_admin() returns void language sql as $$ select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000e101","role":"authenticated"}', true); $$;
create function pg_temp.as_client() returns void language sql as $$ select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000e102","role":"authenticated"}', true); $$;
-- Perry's 150 minutes (60 + 90) as the Admin asks for them.
create function pg_temp.request(p_offset integer, p_start integer, p_any boolean default null) returns jsonb language sql as $$
  select jsonb_build_object('client_id', '00000000-0000-4000-8000-00000000e201', 'saved_address_id', '00000000-0000-4000-8000-00000000e203',
    'service_area_id', '00000000-0000-4000-8000-00000000e401',
    'sessions', jsonb_build_array(
      jsonb_build_object('service_id', '00000000-0000-4000-8000-00000000e301', 'duration_minutes', 60, 'recipient_name', 'Mauricio'),
      jsonb_build_object('service_id', '00000000-0000-4000-8000-00000000e301', 'duration_minutes', 90, 'recipient_name', 'Perry')),
    'enhancement_ids', '[]'::jsonb, 'date', pg_temp.day(p_offset), 'start_minutes', p_start, 'payment_arrangement', 'bank_pending')
  || case when p_any is null then '{}'::jsonb else jsonb_build_object('any_time', p_any) end;
$$;
-- Amelia's 16:30 to 18:00, straight into the diary.
create function pg_temp.amelia(p_offset integer) returns uuid language sql as $$
  insert into public.bookings(booking_reference, client_id, service_area_id, date, start_minutes, treatment_duration_minutes, booking_status, source_channel,
    address_line_1_snapshot, city_snapshot, postcode_snapshot, service_area_name_snapshot, service_subtotal_gbp, total_gbp)
  values ('HOLD-' || gen_random_uuid(), '00000000-0000-4000-8000-00000000e202', '00000000-0000-4000-8000-00000000e401', pg_temp.day(p_offset), 990, 90,
    'confirmed', 'test', '1 Test Street', 'London', 'SW3 1AA', 'Holds area', 125, 125) returning id;
$$;
-- A client finishing their booking with the time they held.
create function pg_temp.finish(p_hold record, p_key text) returns uuid language plpgsql as $$
declare r record;
begin
  select * into r from public.finalize_client_booking(p_hold.hold_id, p_hold.hold_token, p_key,
    '00000000-0000-4000-8000-00000000e401', '[{"service_id":"00000000-0000-4000-8000-00000000e301","duration_minutes":60}]',
    '{}', null, '1 Client Road', null, 'London', 'sw1a1aa', null, null, 'bank_transfer', 'holds-finalize-' || p_key);
  return r.booking_id;
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- What happened on Wed 2 Dec: Amelia 16:30-18:00, someone on the booking page holding 19:00 for 150 minutes.
-- ---------------------------------------------------------------------------------------------
select pg_temp.amelia(10);
create temporary table t_hold1 as select * from public.create_booking_hold(pg_temp.day(10), 1140, 150, 'holds-test-browser-000000001');
grant select on t_hold1 to authenticated;
select is((select status from public.booking_holds where client_key = 'holds-test-browser-000000001'), 'active', 'The booking page held 19:00 for 150 minutes');
select is((select array_agg(a.start_minutes) from public.compute_booking_availability(pg_temp.day(10), 150, clock_timestamp(), 60, null) a), null::integer[],
  'Other clients are still offered nothing that day: the booking page counts every hold, as before');
select pg_temp.as_admin();
select is((select array_agg(a.start_minutes) from public.admin_booking_availability(pg_temp.day(10), 150) a), array[1140],
  'The Admin is offered 19:00: Amelia ends at 18:00, an hour of travel, and 150 minutes ends at 21:30');
select is((select (s->>'clash')::boolean from jsonb_array_elements(public.admin_booking_times(pg_temp.day(10), 150)->'slots') s where (s->>'start')::integer = 870), true,
  '14:30 still overlaps Amelia (150 minutes ends at 17:00)');
select is((select (s->>'clash')::boolean from jsonb_array_elements(public.admin_booking_times(pg_temp.day(10), 150)->'slots') s where (s->>'start')::integer = 1140), false,
  '19:00 is not greyed for the Admin');
select is((select (s->>'clash')::boolean from jsonb_array_elements(public.admin_booking_times(pg_temp.day(10), 150)->'slots') s where (s->>'start')::integer = 360), false,
  'and nothing else that day is paused');
select is((select jsonb_agg(h - 'until') from jsonb_array_elements(public.admin_booking_times(pg_temp.day(10), 150)->'held') h), '[{"start": 1140, "end": 1290}]'::jsonb,
  'The held time is listed apart, for the note');
create temporary table t_perry as select * from public.admin_create_booking(pg_temp.request(10, 1140), gen_random_uuid());
select is((select count(*)::integer from t_perry), 1, 'Perry is booked at 19:00 while the time is held');
select is((select status from public.booking_holds where client_key = 'holds-test-browser-000000001'), 'released', 'And the hold is let go');
select is((select jsonb_array_length(public.admin_booking_times(pg_temp.day(10), 150)->'held')), 0, 'So it is no longer listed as held');

-- ---------------------------------------------------------------------------------------------
-- The client whose hold was let go is never double booked: pressing Reserve says the time was taken.
-- ---------------------------------------------------------------------------------------------
select set_config('request.jwt.claims', '', true);
select pg_temp.as_client();
create temporary table t_hold2 as select * from public.create_booking_hold(pg_temp.day(11), 870, 60, 'holds-test-browser-000000002');
grant select on t_hold2 to authenticated;
select pg_temp.as_admin();
select lives_ok($$select public.admin_create_booking(pg_temp.request(11, 870, true), gen_random_uuid())$$, 'The Admin books right over the held 14:30');
select pg_temp.as_client();
set local role authenticated;
select throws_ok($$select pg_temp.finish(h, 'holds-test-browser-000000002') from t_hold2 h$$, '23P01', 'Time slot is no longer available',
  'The client is refused at Reserve (the page says "Sorry, that time has just been taken")');
reset role;
select is((select count(*)::integer from public.bookings where date = pg_temp.day(11) and booking_status <> 'cancelled'), 1, 'Only the Admin''s booking is in the diary');

-- A hold the Admin's booking does not touch is kept, and that client can still finish.
update public.working_hours_overrides set schedule_mode = 'flexible' where date = pg_temp.day(12);
create temporary table t_hold3 as select * from public.create_booking_hold(pg_temp.day(12), 870, 60, 'holds-test-browser-000000003');
grant select on t_hold3 to authenticated;
select pg_temp.as_admin();
select lives_ok($$select public.admin_create_booking(pg_temp.request(12, 1110, true), gen_random_uuid())$$, 'The Admin books 18:30 the same day');
select is((select status from public.booking_holds where client_key = 'holds-test-browser-000000003'), 'active', 'On a flexible day a held time that still leaves room for travel is kept');
select pg_temp.as_client();
set local role authenticated;
select lives_ok($$select pg_temp.finish(h, 'holds-test-browser-000000003') from t_hold3 h$$, 'And that client books it as normal');
reset role;

-- A hold the Admin's booking leaves too little travel time for is kept (only overlaps are let go): the client is refused at Reserve instead.
create temporary table t_hold4 as select * from public.create_booking_hold(pg_temp.day(13), 870, 60, 'holds-test-browser-000000004');
grant select on t_hold4 to authenticated;
select pg_temp.as_admin();
select lives_ok($$select public.admin_create_booking(pg_temp.request(13, 960, true), gen_random_uuid())$$, 'The Admin books 16:00, 30 minutes after the held 14:30 ends');
select is((select status from public.booking_holds where client_key = 'holds-test-browser-000000004'), 'active', 'The hold is not let go: it does not overlap');
select pg_temp.as_client();
set local role authenticated;
select throws_ok($$select pg_temp.finish(h, 'holds-test-browser-000000004') from t_hold4 h$$, '23P01', 'Time slot is no longer available',
  'But that client is refused at Reserve, since the time no longer leaves an hour of travel: never a booking without travel time');
reset role;
select pg_temp.as_admin();

-- ---------------------------------------------------------------------------------------------
-- Moving and editing a booking: the same.
-- ---------------------------------------------------------------------------------------------
create temporary table t_hold5 as select * from public.create_booking_hold(pg_temp.day(14), 1140, 60, 'holds-test-browser-000000005');
select lives_ok($$select public.admin_reschedule_booking((select booking_id from t_perry), gen_random_uuid(), (select updated_at from public.bookings where id = (select booking_id from t_perry)),
  pg_temp.day(14), 1140, 'admin', false)$$, 'Perry can be moved to a usual time a client is holding');
select is((select status from public.booking_holds where client_key = 'holds-test-browser-000000005'), 'released', 'and their hold is let go');
create temporary table t_hold6 as select * from public.create_booking_hold(pg_temp.day(15), 900, 60, 'holds-test-browser-000000006');
select lives_ok($$select public.admin_reschedule_booking((select booking_id from t_perry), gen_random_uuid(), (select updated_at from public.bookings where id = (select booking_id from t_perry)),
  pg_temp.day(15), 930, 'admin', true)$$, 'Or to any time over a held one');
select is((select status from public.booking_holds where client_key = 'holds-test-browser-000000006'), 'released', 'and that hold is let go too');
create temporary table t_hold7 as select * from public.create_booking_hold(pg_temp.day(16), 870, 60, 'holds-test-browser-000000007');
select lives_ok($$select public.admin_edit_booking((select booking_id from t_perry), gen_random_uuid(), (select updated_at from public.bookings where id = (select booking_id from t_perry)),
  (select jsonb_agg(jsonb_build_object('id', s.id, 'service_id', s.service_id, 'duration_minutes', s.duration_minutes, 'recipient_name', s.recipient_name) order by s.position)
     from public.booking_sessions s where s.booking_id = (select booking_id from t_perry)),
  pg_temp.day(16), 900, true, false)$$, 'Editing a booking onto a held time works as well');
select is((select status from public.booking_holds where client_key = 'holds-test-browser-000000007'), 'released', 'and lets that hold go');

-- The audit's case: on a run (chain) day, letting one hold go must not take another client's time that still fits.
insert into public.working_hours_overrides(date, available, start_minutes, end_minutes, start_mode) values (pg_temp.day(17), true, 540, 1260, 'flexible');
insert into public.bookings(booking_reference, client_id, service_area_id, date, start_minutes, treatment_duration_minutes, booking_status, source_channel,
  address_line_1_snapshot, city_snapshot, postcode_snapshot, service_area_name_snapshot, service_subtotal_gbp, total_gbp)
values ('HOLD-K', '00000000-0000-4000-8000-00000000e202', '00000000-0000-4000-8000-00000000e401', pg_temp.day(17), 720, 60, 'confirmed', 'test', '1 Test Street', 'London', 'SW3 1AA', 'Holds area', 90, 90);
select * from public.create_booking_hold(pg_temp.day(17), 840, 60, 'holds-test-browser-000000008');
select * from public.create_booking_hold(pg_temp.day(17), 960, 60, 'holds-test-browser-000000009');
select lives_ok($$select public.admin_create_booking(pg_temp.request(17, 540, true), gen_random_uuid())$$, 'The Admin books 09:00-11:30 that day');
select is((select array_agg(status order by start_minutes) from public.booking_holds where date = pg_temp.day(17)), array['active', 'active'],
  'Neither hold overlaps it, so neither is let go');

-- A real appointment still stops the Admin, as before.
select throws_ok($$select public.admin_create_booking(pg_temp.request(10, 900, true), gen_random_uuid())$$, 'PT409',
  'That time overlaps another appointment, so it is not available. Choose another time.', 'A real appointment is never booked over');

-- The new helpers are inside ones only.
select ok(not has_function_privilege('authenticated', 'public.release_overtaken_holds(date, timestamptz)', 'EXECUTE'), 'Letting holds go cannot be called from the browser');
select ok(not has_function_privilege('anon', 'public.release_overtaken_holds(date, timestamptz)', 'EXECUTE'), 'nor by a visitor');
select ok(not has_function_privilege('authenticated', 'public.admin_booking_clash(date, integer, integer, uuid)', 'EXECUTE'), 'The clash check is inside only');
select ok(not has_function_privilege('authenticated', 'public.compute_booking_availability_core(date, integer, timestamptz, integer, uuid, uuid, boolean)', 'EXECUTE'),
  'and so is the availability that leaves holds out');

select * from finish();
rollback;
