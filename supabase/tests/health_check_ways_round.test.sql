begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions, pg_temp;
select no_plan();

-- ---------------------------------------------------------------------------------------------
-- Fixtures: the Admin, two clients with accounts, a guest, one treatment and one area. Every day is open.
-- ---------------------------------------------------------------------------------------------
insert into auth.users(id, aud, role, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
select ('00000000-0000-0000-0000-00000000d50' || n)::uuid, 'authenticated', 'authenticated', 'health-' || n || '@example.test', now(), '{}', '{}', now(), now() from generate_series(1, 4) n;
insert into public.admin_users(user_id) values ('00000000-0000-0000-0000-00000000d501');
insert into public.clients(id, auth_user_id, first_name, last_name, email, phone) select ('00000000-0000-4000-8000-00000000d51' || n)::uuid, ('00000000-0000-0000-0000-00000000d50' || n)::uuid,
  (array['', 'Hana', 'Otis', 'Gale'])[n], 'Health', 'health-' || n || '@example.test', '+44 7700 90051' || n from generate_series(2, 4) n;
insert into public.services(id, slug, name, active, display_order) values ('00000000-0000-4000-8000-00000000d521', 'health-test-service', 'Health Test Massage', true, 990);
insert into public.service_duration_prices(service_id, duration_minutes, price_gbp, active) values ('00000000-0000-4000-8000-00000000d521', 60, 85, true);
insert into public.service_areas(id, slug, name, active, travel_surcharge_gbp, congestion_fee_gbp, display_order, minimum_booking_minutes)
values ('00000000-0000-4000-8000-00000000d531', 'health-test-area', 'Health Test Area', true, 0, 0, 990, 60);
insert into public.business_settings(key, value) values ('new_client_booking_limit', '30'), ('returning_client_booking_limit', '30'), ('minimum_notice_minutes', '60'), ('auto_confirm_later_sessions', 'true')
  on conflict (key) do update set value = excluded.value;
create function pg_temp.day(p integer) returns date language sql as $$ select (clock_timestamp() at time zone 'Europe/London')::date + p; $$;
insert into public.working_hours_overrides(date, available, start_minutes, end_minutes, start_mode) select pg_temp.day(d), true, 600, 1200, 'flexible' from generate_series(1, 25) d
  on conflict (date) do update set available = true, start_minutes = 600, end_minutes = 1200, start_mode = 'flexible', fixed_start_minutes = null;
create function pg_temp.as_user(p_n integer, p_extra jsonb default '{}') returns void language sql as $$
  select set_config('role', 'authenticated', true), set_config('request.jwt.claims', (jsonb_build_object('sub', '00000000-0000-0000-0000-00000000d50' || p_n, 'role', 'authenticated') || p_extra)::text, true);
$$;
create temp table holds as select d as n, gen_random_uuid() as id, gen_random_uuid() as token from generate_series(1, 25) d;
create function pg_temp.hold(p_n integer, p_minutes integer) returns void language sql security definer as $$
  insert into public.booking_holds(id, hold_token, client_key, date, start_minutes, treatment_duration_minutes, travel_buffer_minutes, expires_at, status)
  select h.id, h.token, 'health-browser-000000000-' || p_n, pg_temp.day(p_n), 720, p_minutes, 60, clock_timestamp() + interval '10 minutes', 'active' from pg_temp.holds h where h.n = p_n on conflict (id) do nothing;
$$;
-- Books day p_n at 12:00 for the named people (null for the client) with this answer.
create function pg_temp.book(p_n integer, p_health jsonb, p_names text[] default array[null]::text[], p_method text default 'bank_transfer', p_gift text default null, p_address text default '1 Health Road, London')
returns table(booking_id uuid, booking_status text, payment_status text, health_check text) language plpgsql as $$
begin
  perform pg_temp.hold(p_n, 60 * cardinality(p_names));
  return query select f.booking_id, f.booking_status, f.payment_status, f.health_check from public.book_with_health_check(
    p_hold_id := (select h.id from pg_temp.holds h where h.n = p_n), p_hold_token := (select h.token from pg_temp.holds h where h.n = p_n), p_hold_client_key := 'health-browser-000000000-' || p_n,
    p_service_area_id := '00000000-0000-4000-8000-00000000d531',
    p_sessions := (select jsonb_agg(jsonb_build_object('service_id', '00000000-0000-4000-8000-00000000d521', 'duration_minutes', 60, 'recipient_name', x.name) order by x.i) from unnest(p_names) with ordinality x(name, i)),
    p_enhancement_ids := '{}'::uuid[], p_saved_address_id := null, p_address_line_1 := null, p_address_line_2 := null, p_city := null, p_postcode := null, p_entry_instructions := null,
    p_client_note := null, p_payment_method := p_method, p_idempotency_key := 'health-request-' || p_n, p_address := p_address, p_gift_code := p_gift, p_health := p_health) f;
end; $$;
create function pg_temp.answer(variadic p_codes text[]) returns jsonb language sql as $$
  select jsonb_build_object('version', 1, 'kind', 'answer', 'consent', true, 'people', jsonb_build_array(jsonb_build_object('position', 1, 'codes', to_jsonb(p_codes))));
$$;
create function pg_temp.none() returns jsonb language sql as $$ select '{"version":1,"kind":"answer","people":[{"position":1,"codes":[]}]}'::jsonb; $$;
create temp table made (n integer, booking_id uuid, booking_status text, payment_status text, health_check text);
grant all on made, holds to authenticated, anon;
create function pg_temp.id(p_n integer) returns uuid language sql as $$ select m.booking_id from pg_temp.made m where m.n = p_n limit 1; $$;
create function pg_temp.stamp(p_n integer) returns timestamptz language sql security definer as $$ select b.updated_at from public.bookings b where b.id = pg_temp.id(p_n); $$;
create function pg_temp.state(p_n integer) returns text language sql security definer as $$
  select concat_ws(' ', b.booking_status, p.status, b.health_check) from public.bookings b join public.booking_payments p on p.booking_id = b.id where b.id = pg_temp.id(p_n); $$;
create function pg_temp.message(p_n integer, p_event text, p_audience text) returns text language sql security definer as $$
  select d.title || E'\n' || d.body from public.notification_deliveries d join public.event_outbox e on e.id = d.event_id
  where e.aggregate_id = pg_temp.id(p_n) and e.event_type = p_event and d.audience = p_audience and d.channel = 'email' order by d.created_at desc limit 1; $$;


-- What the independent check of 22 December 2026 found: each way round the health check, closed.
insert into public.business_settings(key, value) values ('bank_details', '{"account_name":"V","sort_code":"00-00-00","account_number":"12345678"}') on conflict (key) do update set value = excluded.value;
create function pg_temp.sessions(p_n integer, p_extra jsonb default '[]') returns jsonb language sql security definer as $$
  select (select jsonb_agg(jsonb_build_object('id', s.id, 'service_id', s.service_id, 'duration_minutes', s.duration_minutes, 'recipient_name', s.recipient_name) order by s.position)
    from public.booking_sessions s where s.booking_id = pg_temp.id(p_n)) || p_extra; $$;
create function pg_temp.person(p_name text) returns jsonb language sql as $$
  select jsonb_build_array(jsonb_build_object('service_id', '00000000-0000-4000-8000-00000000d521', 'duration_minutes', 60, 'recipient_name', p_name)); $$;
create function pg_temp.total(p_n integer) returns numeric language sql security definer as $$ select b.total_gbp from public.bookings b where b.id = pg_temp.id(p_n); $$;
-- A booking Vadim made himself.
create function pg_temp.by_vadim(p_n integer, p_user integer, p_pay text default 'awaiting_transfer') returns void language plpgsql as $$
declare v uuid := gen_random_uuid();
begin
  insert into public.bookings(id, booking_reference, client_id, service_area_id, date, start_minutes, treatment_duration_minutes, booking_status, source_channel, address_line_1_snapshot, city_snapshot,
    postcode_snapshot, service_area_name_snapshot, total_gbp, service_subtotal_gbp, booking_email_snapshot)
  values (v, 'HV-' || p_n, ('00000000-0000-4000-8000-00000000d51' || p_user)::uuid, '00000000-0000-4000-8000-00000000d531', pg_temp.day(p_n), 840, 60, 'confirmed', 'admin', '1 Health Road', 'London',
    'SW1A 1AA', 'Health Test Area', 85, 85, 'h@example.test');
  insert into public.booking_payments(booking_id, method, status, amount_gbp, payment_reference, paid_at) values (v, 'bank_transfer', p_pay, 85, 'HV-' || p_n, case when p_pay = 'paid' then now() end);
  insert into public.booking_sessions(booking_id, position, service_id, duration_minutes, service_name_snapshot, unit_price_gbp) values (v, 1, '00000000-0000-4000-8000-00000000d521', 60, 'Health Test Massage', 85);
  insert into pg_temp.made values (p_n, v);
end; $$;

-- 1. A client cannot take their own orange away by adding a person and answering again.
select pg_temp.as_user(2);
insert into made select 1, * from pg_temp.book(1, pg_temp.answer('heart'));
select is(public.change_my_booking(pg_temp.id(1), gen_random_uuid(), pg_temp.sessions(1, pg_temp.person('Bob')), pg_temp.day(1), 720, pg_temp.total(1) + 85)->'health'->>'needed', 'true', 'A person added is asked about');
select is(public.answer_my_health_check(pg_temp.id(1), '{"version":1,"kind":"answer","people":[{"position":1,"codes":[]},{"position":2,"codes":[]}]}')->'health'->>'state', 'ask', 'and it still waits for Vadim');
select throws_ok($$select public.declare_my_bank_transfer(pg_temp.id(1))$$, '22023', null, 'so nothing can be paid');
select is(public.list_my_bookings()->0->>'waiting_for_reply', 'true', 'and the list says he replies first');

-- 2. Someone replaced is asked about.
select pg_temp.as_user(3);
insert into made select 2, * from pg_temp.book(2, '{"version":1,"kind":"answer","people":[{"position":1,"codes":[]},{"position":2,"codes":[]}]}', array['Otis', 'Finn']);
select is(public.get_my_booking(pg_temp.id(2))->'health'->>'needed', 'false', 'Nobody new, nothing to ask');
select is(public.change_my_booking(pg_temp.id(2), gen_random_uuid(), (pg_temp.sessions(2) #- '{1}') || pg_temp.person('Zoe'), pg_temp.day(2), 720, pg_temp.total(2))->'health'->>'needed', 'true', 'Zoe instead of Finn is asked about');

-- 3. A child after the parent's own answer: "nothing changed" is not offered, and is refused.
select pg_temp.as_user(4);
insert into made select 3, * from pg_temp.book(3, pg_temp.none());
select isnt(public.health_check_form(array[null]::text[])->'last', 'null'::jsonb, 'A regular may say nothing changed');
insert into made select 4, * from pg_temp.book(4, pg_temp.answer('under_16') || '{"agreed":["under_16"]}');
select is(public.health_check_form(array[null]::text[])->'last', 'null'::jsonb, 'but after a booking for a child the buttons are shown');
select throws_ok($$select * from pg_temp.book(5, '{"version":1,"kind":"no_change"}')$$, '22023', null, 'and nothing changed is refused');
insert into made select 5, * from pg_temp.book(5, pg_temp.none());

-- 4. Red on a booking Vadim made: "nothing changed" never carries it into a new booking, even after his yes there.
reset role; select pg_temp.by_vadim(20, 4), pg_temp.by_vadim(21, 4);
select set_config('vad.health_purge', 'on', true); delete from public.booking_health_checks h using public.bookings b where b.id = h.booking_id and b.client_id = '00000000-0000-4000-8000-00000000d514'; select set_config('vad.health_purge', '', true);
select pg_temp.as_user(4);
select is(public.answer_my_health_check(pg_temp.id(20), pg_temp.answer('clot_now'))->'health'->>'state', 'ask', 'Red on a booking that exists');
select throws_ok($$select * from pg_temp.book(6, '{"version":1,"kind":"no_change"}')$$, '22023', null, 'is not booked online as nothing changed');
select is(public.get_my_booking(pg_temp.id(21))->'health'->>'needed', 'true', 'The other booking asks too');
select pg_temp.as_user(1);
select lives_ok($$select public.admin_health_ok(pg_temp.id(20), pg_temp.stamp(20))$$, 'Vadim says yes to that one');
select is(public.admin_booking_health(pg_temp.id(21))->'last'->>'booking_id', pg_temp.id(20)::text, 'and sees it from the other');
select pg_temp.as_user(4);
select throws_ok($$select * from pg_temp.book(6, '{"version":1,"kind":"no_change"}')$$, '22023', null, 'which is still not an open door');

-- 5. Nothing about paying goes out while he has still to say yes.
reset role; select pg_temp.by_vadim(10, 3), pg_temp.by_vadim(11, 3), pg_temp.by_vadim(12, 3, 'paid');
update public.bookings set date = pg_temp.day(-1) where id = pg_temp.id(10);
update public.bookings set pay_after_booking_id = pg_temp.id(10) where id = pg_temp.id(11);
select set_config('vad.health_purge', 'on', true); delete from public.booking_health_checks h using public.bookings b where b.id = h.booking_id and b.client_id = '00000000-0000-4000-8000-00000000d513'; select set_config('vad.health_purge', '', true);
select pg_temp.as_user(3);
select is(public.answer_my_health_check(pg_temp.id(11), pg_temp.answer('cancer'))->'health'->>'state', 'ask', 'A later session with a note');
select is(public.answer_my_health_check(pg_temp.id(12), pg_temp.answer('cancer'))->'health'->>'state', 'ask', 'and a paid one: the first note was not cleared, so it was asked');
reset role;
select public.plan_next_session_payments();
select is(pg_temp.message(11, 'booking.next_payment_due', 'client'), null, 'No bank details for the later session');
select pg_temp.as_user(3);
select is(public.change_my_booking(pg_temp.id(12), gen_random_uuid(), pg_temp.sessions(12, pg_temp.person('Bob')), pg_temp.day(12), 840, 170)->'extra_bank', 'null'::jsonb, 'nor for an extra');
select throws_ok($$select public.report_extra_sent(pg_temp.id(12))$$, '22023', null, 'which cannot be reported as sent');
reset role;
select is((select count(*)::int from public.notification_deliveries d join public.event_outbox e on e.id = d.event_id where e.aggregate_id in (pg_temp.id(11), pg_temp.id(12)) and d.body ~ 'Sort code|Please pay'), 0, 'and no message asks for money');
select ok(exists (select 1 from public.notification_deliveries d join public.event_outbox e on e.id = d.event_id where e.aggregate_id = pg_temp.id(12) and d.audience = 'client'
  and d.body like '%The extra £85.00 is to pay once I have replied to your request.%If this is not right, please let me know.%'), 'it says the extra comes later');
select pg_temp.as_user(1);
select lives_ok($$select public.admin_health_ok(pg_temp.id(11), pg_temp.stamp(11))$$, 'After his yes');
reset role;
select public.plan_next_session_payments();
select alike(pg_temp.message(11, 'booking.next_payment_due', 'client'), '%Sort code%', 'the payment details go out');

-- 6. Vouchers.
insert into public.gift_vouchers(code, payment_reference, minutes, people, massage_price_gbp, travel_cover_gbp, price_gbp, recipient_name, from_name, buyer_name, status, payment_method, paid_at, expires_at)
select 'HEALTH' || n, 'GIFT-HEALTH' || n, 60, 1, 85, 0, 85, 'Hana', 'Finn', 'Finn', 'ready', 'bank_transfer', now(), now() + interval '6 months' from (values (22), (33)) v(n);
select pg_temp.as_user(2);
insert into made select 13, * from pg_temp.book(13, pg_temp.answer('heart'), p_gift := 'HEALTH22');
insert into made select 14, * from pg_temp.book(14, pg_temp.answer('epilepsy'), p_gift := 'HEALTH33');
select is(pg_temp.state(13), 'awaiting_payment_verification awaiting_verification ask', 'A voucher pays it all, and it waits');
select alike(pg_temp.message(13, 'booking.created', 'admin'), '%health note to check%Nothing to pay.%Health note: open the booking%', 'Vadim is told there is something to look at');
select unalike(pg_temp.message(13, 'booking.created', 'admin'), '%confirmed%', 'and not that it is confirmed');
select alike(pg_temp.message(14, 'booking.created', 'admin'), '%it is confirmed.%There is a health note on the booking.', 'A green one is confirmed, with a note');
select pg_temp.as_user(1);
select lives_ok($$select public.admin_edit_booking(pg_temp.id(13), gen_random_uuid(), pg_temp.stamp(13), pg_temp.sessions(13, pg_temp.person('Bob')))$$, 'Vadim adds a person before saying yes');
select lives_ok($$select public.admin_health_ok(pg_temp.id(13), pg_temp.stamp(13))$$, 'and can still say yes');
select is(pg_temp.state(13), 'confirmed paid note', 'which confirms it');
select alike(pg_temp.message(13, 'booking.health_ok', 'client'), 'Your appointment is confirmed%£85.00 is left to pay%', 'and says what is left');

-- 7. The morning reminder waits as well.
reset role;
update public.notification_deliveries set created_at = now() - interval '3 days';
select is((select count(*)::int from public.bookings where health_check = 'ask' and booking_status = 'confirmed' and date = pg_temp.day(12)), 1, 'One is still waiting for him');
select public.plan_day_of_reminders((pg_temp.day(12) + time '08:05') at time zone 'Europe/London');
select is(pg_temp.message(12, 'booking.reminder', 'client'), null, 'and is not told "looking forward to seeing you"');

select * from finish();
rollback;
