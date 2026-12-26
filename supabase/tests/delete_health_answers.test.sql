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

create function pg_temp.left_on(p_n integer) returns integer language sql security definer as $$ select count(*)::integer from public.booking_health_checks h where h.booking_id = pg_temp.id(p_n); $$;
create function pg_temp.record(p_n integer) returns text language sql security definer as $$
  select string_agg(d.deleted_by || ' ' || d.agreements::text, '; ' order by d.created_at) from public.booking_health_deletions d where d.booking_id = pg_temp.id(p_n); $$;

-- 1. A client signed in deletes everything they said, on every booking, and nobody else's.
select pg_temp.as_user(3);
insert into made select 9, * from pg_temp.book(9, pg_temp.answer('epilepsy'));
select pg_temp.as_user(2);
insert into made select 1, * from pg_temp.book(1, pg_temp.answer('diabetes'));
insert into made select 2, * from pg_temp.book(2, pg_temp.none());
insert into made select 3, * from pg_temp.book(3, pg_temp.answer('heart'));
reset role; select pg_temp.by_vadim(4, 2);
update public.bookings set date = pg_temp.day(-3) where id = pg_temp.id(2);
create temp table before as select b.id, b.booking_status, b.total_gbp, p.status, p.amount_gbp from public.bookings b join public.booking_payments p on p.booking_id = b.id where b.client_id = '00000000-0000-4000-8000-00000000d512';
select alike(pg_temp.message(1, 'booking.created', 'admin'), '%There is a health note on the booking.%', 'Before: his alert says there is a note');
select pg_temp.as_user(2);
select is(public.get_my_booking(pg_temp.id(1))->'health'->>'can_delete', 'all', 'There is something to delete, on every booking');
select is(public.get_my_booking(pg_temp.id(4))->'health'->>'needed', 'true', 'A booking he made asks, as the last answer waits for his yes');
select throws_ok($$select public.delete_my_health_answers(pg_temp.id(9))$$, '42501', null, 'Nobody deletes from another client''s booking');
create temp table pressed as select public.delete_my_health_answers(pg_temp.id(1)) as r;
select is((select r->'health' from pressed) - 'deleted_at', '{"state":null,"needed":false,"saved_at":null,"can_delete":null,"answers":null}'::jsonb, 'After: nothing left, and nothing asked again');
select isnt((select r->'health'->>'deleted_at' from pressed), null, 'The page can say when');
reset role;
select is(pg_temp.left_on(1) + pg_temp.left_on(2) + pg_temp.left_on(3), 0, 'The answers are gone from every booking');
select is(pg_temp.left_on(9), 1, 'and another client''s are still there');
select is((select array_agg(b.health_check order by b.date) from public.bookings b where b.id in (pg_temp.id(1), pg_temp.id(2))), array[null, null]::text[], 'So is the mark, on a past booking too');
select is(pg_temp.record(1), 'client []', 'The short record says who and nothing about health');
select results_eq($$select b.id, b.booking_status, b.total_gbp, p.status, p.amount_gbp from public.bookings b join public.booking_payments p on p.booking_id = b.id where b.client_id = '00000000-0000-4000-8000-00000000d512' order by 1$$,
  $$select * from before order by 1$$, 'Bookings and payments stay as they were');
select unalike(pg_temp.message(1, 'booking.created', 'admin'), '%ealth note%', 'The old alert no longer mentions a note');

-- 2. It is not a way round his check: the waiting request still waits, and still cannot be paid.
select is(pg_temp.state(3), 'awaiting_transfer awaiting_transfer ask', 'The request still waits');
select pg_temp.as_user(2);
select throws_ok($$select public.declare_my_bank_transfer(pg_temp.id(3))$$, '22023', null, 'and nothing can be paid');
select is(public.answer_my_health_check(pg_temp.id(3), pg_temp.none())->'health'->>'state', 'ask', 'nor answered away');
select is(public.health_check_form(array[null]::text[])->'last', 'null'::jsonb, 'A new booking starts fresh');
select throws_ok($$select * from pg_temp.book(5, '{"version":1,"kind":"no_change"}')$$, '22023', null, 'and nothing changed is refused');
select is(public.get_my_booking(pg_temp.id(4))->'health'->>'needed', 'true', 'The booking never answered for still asks');

-- 3. Vadim is told, without a condition.
reset role;
select is(pg_temp.message(1, 'booking.health_deleted', 'admin') is not null and (select count(*) = 1 from public.event_outbox where event_type = 'booking.health_deleted'), true, 'One alert, on the first session to come');
select alike(pg_temp.message(1, 'booking.health_deleted', 'admin'), E'Hana Health deleted their health answers\n%ask about their health%waiting for your yes is still waiting%', 'with what to do');
select unalike(lower(pg_temp.message(1, 'booking.health_deleted', 'admin')), '%diabetes%', 'and no condition');
select is((select string_agg(d.channel, ',' order by d.channel) from public.notification_deliveries d join public.event_outbox e on e.id = d.event_id where e.event_type = 'booking.health_deleted'), 'email,in_app,telegram', 'on his phone too');
select pg_temp.as_user(2);
select lives_ok($$select public.delete_my_health_answers(pg_temp.id(1))$$, 'Pressed twice');
reset role;
select is((select count(*)::int from public.event_outbox where event_type = 'booking.health_deleted') + (select count(*)::int from public.booking_health_deletions where booking_id = pg_temp.id(1)), 2, 'says nothing twice');
select pg_temp.as_user(1);
select is(public.admin_booking_health(pg_temp.id(3)) - 'deleted', '{"state":"ask","records":[],"last":null}'::jsonb, 'His page has nothing left to show');
select is(public.admin_booking_health(pg_temp.id(3))->'deleted'->>'by', 'client', 'but says who deleted it');
select lives_ok($$select public.admin_health_ok(pg_temp.id(3), pg_temp.stamp(3), 'Rang them')$$, 'He can still say it is fine');
select is(pg_temp.state(3), 'confirmed awaiting_transfer note', 'which confirms it as usual');

-- 4. A session to come that relied on an earlier answer is not suddenly asked about.
reset role; select pg_temp.by_vadim(10, 3); select pg_temp.as_user(3);
select is(public.get_my_booking(pg_temp.id(10))->'health'->>'needed', 'false', 'He answered for another booking');
select lives_ok($$select public.delete_my_health_answers(pg_temp.id(10))$$, 'Deleted from the page of a booking with no answer of its own');
select is(public.get_my_booking(pg_temp.id(10))->'health'->>'needed', 'false', 'It does not ask again');
reset role;
select is(pg_temp.left_on(9), 0, 'and the answer on the other booking is gone');

-- 5. Several people, one under 18: only the adult's words and the date are kept.
select pg_temp.as_user(4);
insert into made select 11, * from pg_temp.book(11, '{"version":1,"kind":"answer","consent":true,"agreed":["under_16"],"people":[{"position":1,"codes":["epilepsy"]},{"position":2,"codes":["under_16","allergy"]}]}', array['Gale', 'Kit']);
select pg_temp.as_user(1);
select is(public.admin_client_health('00000000-0000-4000-8000-00000000d514')->>'bookings', '1', 'His page counts what is saved');
select is(public.admin_delete_client_health('00000000-0000-4000-8000-00000000d514')->>'bookings', '0', 'and his button deletes it');
select is(public.admin_booking_health(pg_temp.id(11))->'deleted'->'agreements'->0->>'words', 'I''m their parent or guardian. I agree to this massage and I''ll stay in the room the whole time.', 'The adult''s words stay');
reset role;
select unalike(pg_temp.record(11), '%pilepsy%', 'without anybody''s health');
select unalike(pg_temp.record(11), '%llergy%', 'nor the child''s');
select is(pg_temp.message(11, 'booking.health_deleted', 'admin'), null, 'He pressed it, so no alert');
select is((select e.payload->>'actor_type' from public.event_outbox e where e.aggregate_id = pg_temp.id(11) and e.event_type = 'booking.health_deleted'), 'admin', 'but it is in the activity record');

-- 6. The link in an email: that booking only.
insert into public.clients(id, first_name, last_name, email) values ('00000000-0000-4000-8000-00000000d516', 'Lina', 'Health', 'health-6@example.test');
select pg_temp.as_user(3);
insert into made select 12, * from pg_temp.book(12, pg_temp.answer('epilepsy'));
insert into made select 13, * from pg_temp.book(13, pg_temp.answer('epilepsy'));
reset role;
update public.bookings set client_id = '00000000-0000-4000-8000-00000000d516' where id in (pg_temp.id(12), pg_temp.id(13));
insert into public.booking_access_tokens(booking_id, token_hash, expires_at) values (pg_temp.id(12), encode(sha256(convert_to(repeat('k', 40), 'UTF8')), 'hex'), now() + interval '30 days');
set local role anon; select set_config('request.jwt.claims', '{"role":"anon"}', true);
select throws_ok($$select public.delete_health_by_key(pg_temp.id(13), repeat('k', 40))$$, '42501', null, 'A link opens only its own booking');
select throws_ok($$select public.delete_health_by_key(pg_temp.id(12), repeat('x', 40))$$, '42501', null, 'and only the right link');
select throws_ok($$select public.delete_my_health_answers(pg_temp.id(12))$$, '42501', null, 'Nobody signed out');
select is(public.booking_by_key(pg_temp.id(12), repeat('k', 40))->'health'->>'can_delete', 'booking', 'The page offers this booking');
select lives_ok($$select public.delete_health_by_key(pg_temp.id(12), repeat('k', 40))$$, 'The link deletes');
reset role;
select is(array[pg_temp.left_on(12), pg_temp.left_on(13)], array[0, 1], 'its own booking and no other');
select is(pg_temp.record(12), 'link []', 'and the record says it was the link');

-- 7. A guest in the browser they booked with, and who may not press his button or change the record.
select pg_temp.as_user(3, '{"is_anonymous":true}');
insert into made select 14, * from pg_temp.book(14, pg_temp.answer('epilepsy'));
select is(public.delete_my_health_answers(pg_temp.id(14))->'health'->'can_delete', 'null'::jsonb, 'A guest can delete');
select throws_ok($$select public.admin_delete_client_health('00000000-0000-4000-8000-00000000d516')$$, '42501', null, 'A client cannot use his button');
select throws_ok($$select public.delete_health_answers(array[pg_temp.id(13)], 'admin')$$, '42501', null, 'nor the function behind it');
select is((select count(*)::int from public.booking_health_deletions), 0, 'nor read the record');
select pg_temp.as_user(1, '{"is_anonymous":true}');
select throws_ok($$select public.admin_client_health('00000000-0000-4000-8000-00000000d516')$$, '42501', null, 'An anonymous sign-in is never the Admin');
reset role;
select throws_ok($$delete from public.booking_health_deletions$$, '42501', null, 'The record cannot be removed');
select throws_ok($$update public.booking_health_deletions set deleted_by = 'admin'$$, '42501', null, 'or changed');
select throws_ok($$delete from public.booking_health_checks$$, '42501', null, 'and the answers are locked again afterwards');
select ok(public.purge_old_health_checks(clock_timestamp() + interval '8 years') > 0 and pg_temp.record(11) is not null and pg_temp.record(1) is null, 'After seven years the short record goes, except an adult''s agreement');

select * from finish();
rollback;
