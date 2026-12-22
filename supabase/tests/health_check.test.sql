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

-- ---------------------------------------------------------------------------------------------
-- Who may do what
-- ---------------------------------------------------------------------------------------------
select ok(has_function_privilege('anon', 'public.health_check_form(text[])', 'EXECUTE'), 'Anyone on the booking page can read the question');
select ok(not has_function_privilege('anon', 'public.admin_booking_health(uuid)', 'EXECUTE'), 'A visitor cannot read answers');
select ok(not has_function_privilege('authenticated', 'public.read_health_answer(jsonb,uuid,text[],uuid)', 'EXECUTE'), 'The helpers are not callable');
select ok(not has_function_privilege('authenticated', 'public.last_health_check(uuid,text[],uuid)', 'EXECUTE'), 'nor the one that finds an earlier answer');
select ok(not has_function_privilege('authenticated', 'public.booking_health_for_client(uuid)', 'EXECUTE'), 'nor the one that reads a booking by id');
select ok(not has_function_privilege('authenticated', 'public.purge_old_health_checks(timestamptz)', 'EXECUTE'), 'nor the clear-out');
select ok(not has_table_privilege('authenticated', 'public.booking_health_checks', 'INSERT,UPDATE,DELETE'), 'Nobody signed in can write a record directly');

-- ---------------------------------------------------------------------------------------------
-- Nothing applies
-- ---------------------------------------------------------------------------------------------
select pg_temp.as_user(2);
select is(public.health_check_form(array[null]::text[])->'last', 'null'::jsonb, 'A first-time client sees the icons');
select throws_ok($$select * from pg_temp.book(1, null)$$, '22023', 'Please answer the health question.', 'The question cannot be skipped');
select throws_ok($$select * from pg_temp.book(1, '{"version":0,"kind":"answer","people":[]}')$$, '22023', null, 'An old wording is refused');
select throws_ok($$select * from pg_temp.book(1, '{"version":1,"kind":"no_change"}')$$, '22023', 'Please answer the health question.', 'No change needs an earlier answer');
select throws_ok($$select * from pg_temp.book(1, '{"version":1,"kind":"answer","people":[]}')$$, '22023', 'Please answer the health question for each person.', 'Each person needs an answer');
select throws_ok($$select * from pg_temp.book(1, pg_temp.answer('made_up'))$$, '22023', 'Please answer the health question again.', 'An unknown answer is refused');
select throws_ok($$select * from pg_temp.book(1, pg_temp.answer('bp_high') - 'consent')$$, '22023', 'Please tick the box so I can keep your health note.', 'A health note needs consent');
insert into made select 1, * from pg_temp.book(1, pg_temp.none());
select is((select concat_ws(' ', booking_status, payment_status, health_check) from made where n = 1), 'awaiting_transfer awaiting_transfer none', 'None of these: booked as always');
select is((select b.booking_id from pg_temp.book(1, pg_temp.answer('heart')) b), pg_temp.id(1), 'The same press twice gives the same booking');
select is((select count(*)::int from public.booking_health_checks), 0, 'A client cannot read the records');
select is(public.get_my_booking(pg_temp.id(1))->'health'->>'state', 'none', 'but their booking says none');
select is(public.get_my_booking(pg_temp.id(1))->'health'->>'needed', 'false', 'and does not ask again');
select ok((public.health_check_form(array[null]::text[])->'last'->>'at') is not null, 'Next time they are only asked what changed');
select is(public.health_check_form(array['A friend'])->'last', 'null'::jsonb, 'but not when it is for someone else');
select pg_temp.as_user(2, '{"is_anonymous":true}');
select is(public.health_check_form(array[null]::text[])->'last', 'null'::jsonb, 'A guest is never told about an earlier answer');
reset role;
select is((select h.kind || ' ' || h.outcome || ' ' || h.button || ' ' || h.answered_by from public.booking_health_checks h where h.booking_id = pg_temp.id(1)),
  'answer none None of these apply, reserve client', 'One record, with the words on the button');
select unalike(pg_temp.message(1, 'booking.created', 'admin'), '%health note%', 'Nothing about health in the alert');
select throws_ok($$update public.booking_health_checks set outcome = 'note'$$, '42501', 'Health check records cannot be changed.', 'A record cannot be changed');
select throws_ok($$delete from public.booking_health_checks$$, '42501', 'Health check records cannot be changed.', 'nor removed');
select throws_ok($$update public.health_check_versions set wording = '{}'$$, '42501', 'Health check records cannot be changed.', 'nor the wording');

-- ---------------------------------------------------------------------------------------------
-- Green
-- ---------------------------------------------------------------------------------------------
select pg_temp.as_user(2);
insert into made select 2, * from pg_temp.book(2, pg_temp.answer('bp_high', 'allergy'));
select is(pg_temp.state(2), 'awaiting_transfer awaiting_transfer note', 'Green books as usual, with a note');
select is(jsonb_array_length(public.get_my_booking(pg_temp.id(2))->'health'->'answers'->0->'labels'), 2, 'Signed in, the client sees what they said');
select pg_temp.as_user(2, '{"is_anonymous":true}');
select is(public.get_my_booking(pg_temp.id(2))->'health'->'answers', 'null'::jsonb, 'A guest page only says that it is saved');
select pg_temp.as_user(2);
select isnt(public.get_my_booking(pg_temp.id(2))->'earlier_session', 'null'::jsonb, 'Paying later is offered as usual');
insert into made select 3, * from pg_temp.book(3, '{"version":1,"kind":"no_change"}');
select is(pg_temp.state(3), 'awaiting_transfer awaiting_transfer note', 'Nothing changed carries the note over');
reset role;
select alike(pg_temp.message(2, 'booking.created', 'admin'), '%There is a health note on the booking.', 'The alert says there is a note');
select unalike(pg_temp.message(2, 'booking.created', 'admin'), '%blood%', 'never what it is');

-- ---------------------------------------------------------------------------------------------
-- Orange: a request, paid after Vadim's yes
-- ---------------------------------------------------------------------------------------------
select pg_temp.as_user(3);
insert into made select 4, * from pg_temp.book(4, pg_temp.answer('heart', 'bp_low'));
select is(pg_temp.state(4), 'awaiting_transfer awaiting_transfer ask', 'Orange waits for Vadim');
select throws_ok($$select public.declare_my_bank_transfer(pg_temp.id(4))$$, '22023', 'Please don''t make a transfer yet. I''ll reply to your request first.', 'The client cannot say they paid yet');
insert into made select 5, * from pg_temp.book(5, pg_temp.answer('injury_recent'));
select is(public.get_my_booking(pg_temp.id(5))->'earlier_session', 'null'::jsonb, 'Paying later is not offered while it waits');
select throws_ok($$select public.book_my_session_pay_later(pg_temp.id(5))$$, '22023', 'Please wait for my reply to your request first.', 'nor possible');
select throws_ok($$select public.admin_health_ok(pg_temp.id(4), pg_temp.stamp(4))$$, '42501', 'Admin authorization required', 'A client cannot say yes themselves');
select throws_ok($$select public.admin_booking_health(pg_temp.id(4))$$, '42501', 'Admin authorization required', 'nor read the admin page');
select pg_temp.as_user(2);
select throws_ok($$select public.get_my_booking(pg_temp.id(4))$$, '42501', null, 'nor can another client see it');
select pg_temp.as_user(1);
select is(public.admin_booking_health(pg_temp.id(4))->'records'->0->'people'->0->'labels'->>0 ~ 'eart|ressure', true, 'Vadim reads what was tapped');
select throws_ok($$select public.admin_health_ok(pg_temp.id(4), pg_temp.stamp(4) - interval '1 minute')$$, 'PT409', 'Booking state changed', 'An out-of-date page is refused');
select lives_ok($$select public.admin_health_ok(pg_temp.id(4), pg_temp.stamp(4))$$, 'Fine to go ahead');
select is(pg_temp.state(4), 'confirmed awaiting_transfer note', 'confirms it, still to be paid');
select lives_ok($$select public.admin_health_ok(pg_temp.id(4), pg_temp.stamp(4))$$, 'A second tap changes nothing');
select is(jsonb_array_length(public.admin_booking_health(pg_temp.id(4))->'records'), 2, 'and writes no second line');
select lives_ok($$select public.admin_health_ok(pg_temp.id(5), pg_temp.stamp(5), 'Spoke on the phone')$$, 'The later one too');
reset role;
select is((select pay_after_booking_id from public.bookings where id = pg_temp.id(5)), pg_temp.id(4), 'and is paid after the earlier one, as usual');
select alike(pg_temp.message(5, 'booking.confirmed_payment_due', 'client'), '%There is nothing to pay yet.%', 'which the email says');
select alike(pg_temp.message(4, 'booking.created', 'admin'), 'New booking request, health note to check%The client will not pay until you do.', 'The alert says to look first');
select alike(pg_temp.message(4, 'booking.confirmed_payment_due', 'client'), 'Your appointment is confirmed%Payment of £85.00 is still due.%', 'and the client is asked to pay after the yes');
select is((select count(*)::int from public.notification_deliveries where body ~* 'heart|pressure|pacemaker|injury|surgery' or title ~* 'heart|pressure|injury'), 0, 'No message names a condition');
select pg_temp.as_user(3);
insert into made select 6, * from pg_temp.book(6, '{"version":1,"kind":"no_change"}');
select is(pg_temp.state(6), 'awaiting_transfer awaiting_transfer note', 'Nothing changed since a yes does not ask Vadim again');
-- Vadim using Payment received instead.
insert into made select 7, * from pg_temp.book(7, pg_temp.answer('pregnant_later'));
select pg_temp.as_user(1);
select lives_ok($$select public.admin_verify_bank_transfer(pg_temp.id(7), gen_random_uuid(), pg_temp.stamp(7), (select p.updated_at from public.booking_payments p where p.booking_id = pg_temp.id(7)))$$, 'Confirming another way');
select is(pg_temp.state(7) || ' ' || (public.admin_booking_health(pg_temp.id(7))->'records'->1->>'note'), 'confirmed paid note Booking confirmed', 'also counts as a yes, and is written down');

-- Orange, then nothing changed, before any yes: it still asks.
select pg_temp.as_user(4);
insert into made select 8, * from pg_temp.book(8, pg_temp.answer('skin_small'));
insert into made select 9, * from pg_temp.book(9, '{"version":1,"kind":"no_change"}');
select is(pg_temp.state(9), 'awaiting_transfer awaiting_transfer ask', 'Nothing changed is still orange until Vadim has said yes');

-- ---------------------------------------------------------------------------------------------
-- Red
-- ---------------------------------------------------------------------------------------------
select throws_ok($$select * from pg_temp.book(10, pg_temp.answer('clot_now'))$$, '22023', 'Please choose a later date, once it is fine to have a massage.', 'Red cannot be booked');
select throws_ok($$select * from pg_temp.book(10, pg_temp.answer('bp_high', 'skin_catching'))$$, '22023', null, 'not even beside a green answer');
reset role;
select is((select count(*)::int from public.bookings where date = pg_temp.day(10)), 0, 'and no booking is left behind');

-- ---------------------------------------------------------------------------------------------
-- Two people
-- ---------------------------------------------------------------------------------------------
select pg_temp.as_user(4);
select throws_ok($$select * from pg_temp.book(11, pg_temp.none(), array['Gale', 'Finn'])$$, '22023', 'Please answer the health question for each person.', 'Both people are asked about');
insert into made select 11, * from pg_temp.book(11, '{"version":1,"kind":"answer","consent":true,"people":[{"position":1,"codes":[]},{"position":2,"codes":["diabetes"]}]}', array['Gale', 'Finn']);
select pg_temp.as_user(1);
select is(public.admin_booking_health(pg_temp.id(11))->'records'->0->'people'->1->>'name', 'Finn', 'The note says who it is about');

-- ---------------------------------------------------------------------------------------------
-- Someone under 18
-- ---------------------------------------------------------------------------------------------
select pg_temp.as_user(4);
select throws_ok($$select * from pg_temp.book(14, pg_temp.answer('under_16'))$$, '22023', 'Please tick the box about the adult who will be there.', 'An adult has to agree for a child');
insert into made select 14, * from pg_temp.book(14, pg_temp.answer('under_16') || '{"agreed":["under_16"]}');
select is(pg_temp.state(14), 'awaiting_transfer awaiting_transfer ask', 'and Vadim always looks first');
select is(public.health_check_form(array[null]::text[])->'last'->>'at' is null or (public.health_check_form(array[null]::text[])->'last'->>'ask') is not null, true, 'The child''s answer is not carried over');
select throws_ok($$select * from pg_temp.book(15, pg_temp.answer('heart_recent'))$$, '22023', null, 'A heart attack or stroke in the last months cannot be booked');
select pg_temp.as_user(1);
select alike(public.admin_booking_health(pg_temp.id(14))->'records'->0->'people'->0->'agreed'->>0, 'I''m their parent or guardian.%', 'The words the adult ticked are kept');

-- ---------------------------------------------------------------------------------------------
-- Paid in full by a voucher, and cash
-- ---------------------------------------------------------------------------------------------
reset role;
insert into public.gift_vouchers(code, payment_reference, minutes, people, massage_price_gbp, travel_cover_gbp, price_gbp, recipient_name, from_name, buyer_name, status, payment_method, paid_at, expires_at)
values ('HEALTH22', 'GIFT-HEALTH22', 60, 1, 85, 0, 85, 'Gale', 'Finn', 'Finn', 'ready', 'bank_transfer', now(), now() + interval '6 months');
select pg_temp.as_user(4);
insert into made select 12, * from pg_temp.book(12, pg_temp.answer('heart'), p_gift := 'HEALTH22');
select is(pg_temp.state(12), 'awaiting_payment_verification awaiting_verification ask', 'A voucher booking waits for Vadim as well');
reset role;
select alike(pg_temp.message(12, 'booking.created', 'client'), 'I have your request%There is nothing to pay.%', 'and the client is not told it is confirmed');
select pg_temp.as_user(1);
select lives_ok($$select public.admin_health_ok(pg_temp.id(12), pg_temp.stamp(12))$$, 'A yes');
select is(pg_temp.state(12), 'confirmed paid note', 'confirms it with nothing to pay');
reset role;
select unalike(pg_temp.message(12, 'booking.bank_transfer_verified', 'client'), '%received your payment%', 'and does not thank them for money');
-- Otis has a paid visit now, so he may pay cash.
update public.bookings set date = pg_temp.day(-3) where id = pg_temp.id(7);
select pg_temp.as_user(3);
insert into made select 13, * from pg_temp.book(13, pg_temp.answer('heart'), p_method := 'cash');
select is(pg_temp.state(13), 'awaiting_cash_approval awaiting_approval ask', 'Cash waits as well');
select pg_temp.as_user(1);
select lives_ok($$select public.admin_health_ok(pg_temp.id(13), pg_temp.stamp(13))$$, 'A yes');
select is(pg_temp.state(13), 'confirmed approved note', 'approves the cash too');

-- ---------------------------------------------------------------------------------------------
-- Bookings that were not asked
-- ---------------------------------------------------------------------------------------------
reset role;
insert into auth.users(id, aud, role, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
  values ('00000000-0000-0000-0000-00000000d505', 'authenticated', 'authenticated', 'health-5@example.test', now(), '{}', '{}', now(), now());
insert into public.clients(id, auth_user_id, first_name, last_name, email) values ('00000000-0000-4000-8000-00000000d515', '00000000-0000-0000-0000-00000000d505', 'Faye', 'Health', 'health-5@example.test');
create function pg_temp.vadim_books(p_n integer, p_day date) returns void language plpgsql as $$
declare v uuid := gen_random_uuid();
begin
  insert into public.bookings(id, booking_reference, client_id, service_area_id, date, start_minutes, treatment_duration_minutes, booking_status, source_channel, address_line_1_snapshot,
    city_snapshot, postcode_snapshot, service_area_name_snapshot, total_gbp, service_subtotal_gbp, booking_email_snapshot, health_check)
  values (v, 'HEALTH-' || p_n, '00000000-0000-4000-8000-00000000d515', '00000000-0000-4000-8000-00000000d531', p_day, 840, 60, 'confirmed', 'admin', '1 Health Road', 'London', 'SW1A 1AA', 'Health Test Area', 85, 85, 'health-5@example.test', 'ask');
  insert into public.booking_payments(booking_id, method, status, amount_gbp, payment_reference) values (v, 'bank_transfer', 'awaiting_transfer', 85, 'HEALTH-' || p_n);
  insert into public.booking_sessions(booking_id, position, service_id, duration_minutes, service_name_snapshot, unit_price_gbp) values (v, 1, '00000000-0000-4000-8000-00000000d521', 60, 'Health Test Massage', 85);
  insert into pg_temp.made values (p_n, v);
end; $$;
select pg_temp.vadim_books(20, pg_temp.day(20)); select pg_temp.vadim_books(21, pg_temp.day(21));
select is(pg_temp.state(20), 'confirmed awaiting_transfer', 'The flag cannot be set by hand: not asked');
select pg_temp.as_user(4);
select throws_ok($$select public.answer_my_health_check(pg_temp.id(20), pg_temp.none())$$, '42501', 'Booking is not available to this client', 'Nobody answers for another client');
select pg_temp.as_user(5);
select is(public.get_my_booking(pg_temp.id(20))->'health'->>'needed', 'true', 'A booking Vadim made asks the client in their account');
select is(public.answer_my_health_check(pg_temp.id(20), pg_temp.answer('clot_now'))->'health'->>'state', 'ask', 'Red on a booking that exists is for Vadim to look at');
select is(public.get_my_booking(pg_temp.id(20))->'health'->>'needed', 'false', 'It is asked once');
select is(public.answer_my_health_check(pg_temp.id(20), pg_temp.none())->'health'->>'state', 'ask', 'and a second answer does not replace it');
select is(public.get_my_booking(pg_temp.id(21))->'health'->>'needed', 'false', 'The next booking does not ask again within the year');
reset role;
select alike(pg_temp.message(20, 'booking.health_answered', 'admin'), 'Faye Health left a health note to check%', 'Vadim is told');
select pg_temp.as_user(1);
select is(public.admin_booking_health(pg_temp.id(21))->'last'->>'booking_id', pg_temp.id(20)::text, 'and sees the earlier answer from the next booking');
select ok(exists (select 1 from public.admin_payment_review_queue(0) q where q.id = pg_temp.id(20)), 'It is in To check, though the booking is confirmed');
select lives_ok($$select public.admin_health_ok(pg_temp.id(20), pg_temp.stamp(20))$$, 'A yes on a confirmed booking');
reset role;
select alike(pg_temp.message(20, 'booking.health_ok', 'client'), 'Your appointment is going ahead%', 'tells the client');
-- By the link in the email.
insert into public.clients(id, first_name, last_name, email) values ('00000000-0000-4000-8000-00000000d516', 'Lina', 'Health', 'health-6@example.test');
update public.bookings set client_id = '00000000-0000-4000-8000-00000000d516' where id = pg_temp.id(21);
insert into public.booking_access_tokens(booking_id, token_hash, expires_at) values (pg_temp.id(21), encode(sha256(convert_to(repeat('k', 40), 'UTF8')), 'hex'), now() + interval '30 days');
set local role anon; select set_config('request.jwt.claims', '{"role":"anon"}', true);
select throws_ok($$select public.answer_health_by_key(pg_temp.id(20), repeat('k', 40), pg_temp.none())$$, '42501', null, 'A link opens only its own booking');
create temp table by_link as select public.answer_health_by_key(pg_temp.id(21), repeat('k', 40), pg_temp.answer('epilepsy')) as r;
select is((select r->'health'->>'state' from by_link), 'note', 'The email link can answer');
select is((select r->'health'->'answers' from by_link), 'null'::jsonb, 'but does not show what was said');
reset role;

-- ---------------------------------------------------------------------------------------------
-- The day before
-- ---------------------------------------------------------------------------------------------
create function pg_temp.at(p_day integer, p_time time) returns timestamptz language sql as $$ select (pg_temp.day(p_day) + p_time) at time zone 'Europe/London'; $$;
select ok(public.plan_day_before_reminders(pg_temp.at(19, '16:59')) = 0, 'Nothing before 17:00');
select is(public.plan_day_before_reminders(pg_temp.at(19, '17:05')), 1, 'One reminder the day before');
select is(public.plan_day_before_reminders(pg_temp.at(19, '18:05')), 0, 'and only one');
select alike(pg_temp.message(20, 'booking.reminder_day_before', 'client'), '%2 large towels ready.%Just reply and we''ll move it, no fee.%', 'with the towels and the easy way out');
select is(public.plan_day_before_reminders(pg_temp.at(20, '21:00')), 0, 'Not late in the evening');

-- ---------------------------------------------------------------------------------------------
-- Kept for seven years after the last visit
-- ---------------------------------------------------------------------------------------------
select is(public.purge_old_health_checks(), 0, 'Nothing is old enough');
select is(public.purge_old_health_checks(now() + interval '6 years 11 months'), 0, 'nor after six years');
select ok(public.purge_old_health_checks(now() + interval '7 years 2 months') > 10, 'After seven they go');
select is((select count(*)::int from public.booking_health_checks), 1, 'except the one about a child, kept longer');
select throws_ok($$delete from public.health_check_versions$$, '42501', null, 'The lock is back on after the clear-out');

select * from finish();
rollback;
