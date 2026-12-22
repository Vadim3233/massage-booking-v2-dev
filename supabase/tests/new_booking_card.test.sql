begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions, pg_temp;
select no_plan();

insert into auth.users(id, aud, role, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
select ('00000000-0000-0000-0000-00000000e60' || n)::uuid, 'authenticated', 'authenticated', 'newcard-' || n || '@example.test', now(), '{}', '{}', now(), now() from generate_series(1, 2) n;
insert into public.admin_users(user_id) values ('00000000-0000-0000-0000-00000000e601');
insert into public.clients(id, auth_user_id, first_name, last_name, email, phone)
values ('00000000-0000-4000-8000-00000000e612', '00000000-0000-0000-0000-00000000e602', 'Nora', 'Card', 'newcard-2@example.test', '+44 7700 900612');
update public.notification_deliveries set read_at = now() where channel = 'in_app' and read_at is null;
delete from public.bookings where booking_status in ('awaiting_transfer', 'awaiting_payment_verification', 'awaiting_cash_approval') or health_check = 'ask';

create function pg_temp.id(n integer) returns uuid language sql as $$ select ('00000000-0000-4000-8000-00000000e62' || n)::uuid $$;
create function pg_temp.link(n integer) returns text language sql as $$ select '/admin/bookings/' || pg_temp.id(n)::text $$;
create function pg_temp.make(n integer, p_status text, p_method text, p_pay text, p_day integer, p_event text default 'booking.created') returns void language plpgsql as $$
declare v_event uuid := gen_random_uuid();
begin
  insert into public.bookings(id, booking_reference, client_id, service_area_id, date, start_minutes, treatment_duration_minutes, travel_buffer_minutes, booking_status, source_channel,
    created_by_actor_type, service_area_name_snapshot, service_subtotal_gbp, enhancements_total_gbp, travel_fee_gbp, congestion_fee_gbp, total_gbp, address_snapshot)
  select pg_temp.id(n), 'NEWCARD-' || n, '00000000-0000-4000-8000-00000000e612', (select id from public.service_areas order by id limit 1), (now() at time zone 'Europe/London')::date + p_day, 600, 60, 60,
    p_status, 'web', 'client', 'Test', 100, 0, 0, 0, 100, '1 Card Road, London';
  insert into public.booking_payments(booking_id, method, status, amount_gbp, paid_at) values (pg_temp.id(n), p_method, p_pay, 100, case when p_pay = 'paid' then now() end);
  -- The alert is written here by hand, so the words of other migrations do not matter.
  alter table public.event_outbox disable trigger user;
  insert into public.event_outbox(id, event_type, aggregate_type, aggregate_id) values (v_event, p_event, 'booking', pg_temp.id(n));
  alter table public.event_outbox enable trigger user;
  insert into public.notification_deliveries(event_id, channel, audience, recipient, title, body, link_path, status, sent_at) values (v_event, 'in_app', 'admin', 'admin', 'x', 'x', pg_temp.link(n), 'sent', now());
end; $$;
create function pg_temp.unread(n integer) returns bigint language sql security definer as $$ select count(*) from public.notification_deliveries where channel = 'in_app' and read_at is null and link_path = pg_temp.link(n) $$;
create function pg_temp.as_user(p_n integer) returns void language sql as $$
  select set_config('role', 'authenticated', true), set_config('request.jwt.claims', jsonb_build_object('sub', '00000000-0000-0000-0000-00000000e60' || p_n, 'role', 'authenticated')::text, true);
$$;
create function pg_temp.reasons() returns text language sql as $$ select coalesce(string_agg(right(x->>'id', 1) || ':' || (x->>'reason') || ':' || (x->>'needs_yes'), ' ' order by x->>'id'), '') from jsonb_array_elements(public.admin_new_bookings()) x $$;

select pg_temp.make(1, 'awaiting_transfer', 'bank_transfer', 'awaiting_transfer', 3);
select pg_temp.make(2, 'awaiting_cash_approval', 'cash', 'awaiting_approval', 4);
select pg_temp.make(3, 'confirmed', 'bank_transfer', 'awaiting_transfer', 5, 'booking.confirmed_pay_after');
select pg_temp.make(4, 'awaiting_transfer', 'bank_transfer', 'awaiting_transfer', 6);
update public.bookings set health_check = 'ask' where id = pg_temp.id(4);
select pg_temp.make(5, 'awaiting_transfer', 'bank_transfer', 'awaiting_transfer', -2);

select pg_temp.as_user(2);
select throws_ok('select public.admin_new_bookings()', '42501', null, 'a client cannot read the new bookings');
select throws_ok(format('select public.admin_mark_booking_seen(%L)', pg_temp.id(1)), '42501', null, 'a client cannot mark a booking seen');
select pg_temp.as_user(1);
select is(pg_temp.reasons(), '1:transfer_due:false 2:cash:true 3:confirmed:false 4:health:true', 'every upcoming new booking is listed with why, and one already over is not');
select is((select string_agg(x->>'needs_yes', ',') from jsonb_array_elements(public.admin_new_bookings()) x), 'true,true,false,false', 'what needs a yes comes first');
select is(public.admin_new_bookings()->0->>'name', 'Nora Card', 'with the client name');

select is(public.admin_mark_booking_seen(pg_temp.id(1)), 1, 'seen marks its alert read');
select public.admin_mark_booking_seen(pg_temp.id(4));
select is(pg_temp.reasons(), '2:cash:true 3:confirmed:false 4:health:true', 'an ordinary one goes once seen; one that needs a yes stays');

reset role;
select pg_temp.as_user(1);
set local role postgres;
update public.notification_deliveries set read_at = null where link_path in (pg_temp.link(1), pg_temp.link(4));
update public.bookings set booking_status = 'confirmed' where id = pg_temp.id(1);
select is(pg_temp.unread(1), 0::bigint, 'the Admin confirming it marks its alert read');
update public.bookings set health_check = 'note' where id = pg_temp.id(4);
select is(pg_temp.unread(4), 0::bigint, 'and so does saying a health note is fine');

-- Not a decision of his: the app or the client.
update public.notification_deliveries set read_at = null where link_path in (pg_temp.link(1), pg_temp.link(4));
select set_config('request.jwt.claims', '{}', true);
update public.booking_payments set status = 'paid', paid_at = now() where booking_id = pg_temp.id(1);
select is(pg_temp.unread(1), 1::bigint, 'a change nobody at the Admin made leaves the alert new');
update public.bookings set booking_status = 'cancelled', cancelled_at = now() where id = pg_temp.id(4);
select is(pg_temp.unread(4), 0::bigint, 'a cancelled booking is no longer a new one');

-- What is red, and the number.
update public.notification_deliveries set read_at = now() where channel = 'in_app' and read_at is null;
update public.gift_vouchers set transfer_declared_at = null where status = 'awaiting_payment';
update public.gift_vouchers set refunded_at = now() where status = 'cancelled' and refund_requested_at is not null;
update public.bookings set refund_due_gbp = 0 where refund_due_gbp > 0 and id not in (select pg_temp.id(n) from generate_series(1, 5) n);
update public.bookings set balance_reported_at = null where balance_reported_at is not null;
select pg_temp.make(6, 'awaiting_payment_verification', 'bank_transfer', 'awaiting_verification', 7, 'booking.transfer_declared');
select pg_temp.make(7, 'awaiting_transfer', 'bank_transfer', 'awaiting_transfer', 8);
select pg_temp.as_user(1);
select is((select string_agg(right(x->>'id', 1) || ':' || (x->>'reason'), ' ' order by x->>'id') from jsonb_array_elements(public.admin_alert_todo()) x), '2:cash 6:transfer_said', 'red is what waits for him, not a booking waiting for the client');
select is(public.admin_unread_notification_count(), 3, 'the number is the red ones and the new alerts about anything else, each once');
select public.admin_mark_notifications_read(null);
select is(public.admin_unread_notification_count(), 2, 'clearing all leaves only the red ones');
select pg_temp.as_user(2);
select throws_ok('select public.admin_alert_todo()', '42501', null, 'a client cannot read them');
select throws_ok('select * from public.alert_todo()', '42501', null, 'nor the function behind them');

-- Found by the fresh audit (ADR-127).
select set_config('request.jwt.claims', '{}', true);
set local role postgres;
update public.notification_deliveries set read_at = now() where channel = 'in_app' and read_at is null;
create function pg_temp.news(n integer, p_event text, p_at timestamptz default now()) returns void language plpgsql as $$
declare v_event uuid := gen_random_uuid();
begin
  alter table public.event_outbox disable trigger user;
  insert into public.event_outbox(id, event_type, aggregate_type, aggregate_id, created_at) values (v_event, p_event, 'booking', pg_temp.id(n), p_at);
  alter table public.event_outbox enable trigger user;
  insert into public.notification_deliveries(event_id, channel, audience, recipient, title, body, link_path, status, sent_at) values (v_event, 'in_app', 'admin', 'admin', 'x', 'x', pg_temp.link(n), 'sent', now());
end; $$;
create function pg_temp.red(n integer) returns text language sql as $$ select coalesce(string_agg(x->>'reason' || ':' || (x->>'amount'), ' ' order by x->>'reason'), '') from jsonb_array_elements(public.admin_alert_todo()) x where x->>'id' = pg_temp.id(n)::text $$;
select pg_temp.make(8, 'confirmed', 'bank_transfer', 'paid', 9);
update public.bookings set refund_due_gbp = 30 where id = pg_temp.id(8);
select pg_temp.as_user(1);
select is(pg_temp.red(8), 'refund:30.00', 'a refund owed on a booking that goes ahead is red');
set local role postgres;
update public.bookings set health_check = 'ask' where id = pg_temp.id(8);
select pg_temp.as_user(1);
select is(pg_temp.red(8), 'health:100.00 refund:30.00', 'and is not lost behind another reason');

set local role postgres;
update public.bookings set health_check = 'note' where id = pg_temp.id(7);
select pg_temp.news(7, 'booking.health_answered');
update public.notification_deliveries set read_at = null where link_path = pg_temp.link(7);
select is(pg_temp.unread(7), 2::bigint, 'a booking with a health note not read yet');
update public.booking_payments set status = 'paid', paid_at = now() where booking_id = pg_temp.id(7);
select is(pg_temp.unread(7), 1::bigint, 'taking its payment does not mark the health note read');

select set_config('request.jwt.claims', '{}', true);
update public.notification_deliveries set read_at = null where link_path = pg_temp.link(6);
update public.bookings set booking_status = 'cancelled', cancelled_at = now() where id = pg_temp.id(6);
select is(pg_temp.unread(6), 1::bigint, 'the transfer is made stays new when a client then cancels');

update public.notification_deliveries set read_at = now() where channel = 'in_app' and read_at is null;
select pg_temp.as_user(1);
select set_config('t.before', public.admin_unread_notification_count()::text, true);
set local role postgres;
select pg_temp.news(3, 'booking.rescheduled', now() - make_interval(mins => m)) from unnest(array[1, 3, 5, 60]) m;
select pg_temp.news(2, 'booking.rescheduled'), pg_temp.news(2, 'booking.cash_requested');
select pg_temp.as_user(1);
select is(public.admin_unread_notification_count() - current_setting('t.before')::integer, 3, 'moves within ten minutes count once, and a move of a red booking is still news');
select is((select x->>'is_new' from jsonb_array_elements(public.admin_new_bookings()) x where x->>'id' = pg_temp.id(8)::text), 'false', 'a health answer on an old booking is not a new booking');
select is((select x->>'place' from jsonb_array_elements(public.admin_new_bookings()) x where x->>'id' = pg_temp.id(2)::text), 'Test', 'the card says where');
set local role postgres;
select pg_temp.as_user(1);
select set_config('t.before', public.admin_unread_notification_count()::text, true);
set local role postgres;
select pg_temp.news(9, 'booking.cancelled');
select pg_temp.as_user(1);
select is(public.admin_unread_notification_count()::text, current_setting('t.before'), 'an alert about a booking that no longer exists is not counted, as the page does not show it');
select * from finish();
rollback;
