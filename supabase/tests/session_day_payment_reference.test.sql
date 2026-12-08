begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions, pg_temp;
select plan(12);

insert into public.clients(id, first_name, last_name, email) values ('00000000-0000-4000-8000-00000000e601', 'Dana', 'Day', 'day-client@example.test');
create function pg_temp.new_booking(p_id uuid, p_date date, p_payment_status text) returns void language plpgsql as $$
begin
  insert into public.bookings(id, booking_reference, client_id, service_area_id, date, start_minutes, treatment_duration_minutes, booking_status,
    source_channel, address_line_1_snapshot, city_snapshot, postcode_snapshot, service_area_name_snapshot, total_gbp, service_subtotal_gbp, booking_email_snapshot)
  select p_id, 'VDM-DAY-' || right(p_id::text, 4), '00000000-0000-4000-8000-00000000e601', id, p_date, 600, 60, 'confirmed',
    'test', '1 Test Road', 'London', 'SW1A 1AA', name, 90, 90, 'day-client@example.test'
  from public.service_areas where slug = 'chelsea';
  insert into public.booking_payments(booking_id, method, status, amount_gbp, payment_reference, paid_at)
    values (p_id, 'bank_transfer', p_payment_status, 90, 'VDM-DAY-' || right(p_id::text, 4), case when p_payment_status = 'paid' then now() end);
end;
$$;

select is(public.session_pay_reference('2026-12-12'), 'Sat 12 Dec', 'The reference is the short day: Sat 12 Dec');
select is(public.session_pay_reference('2027-01-04'), 'Mon 4 Jan', 'No leading zero, and the year is left out');
select ok((select p.prosecdef and p.proconfig @> array['search_path=""'] from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.proname = 'booking_moved_day_reference'), 'The move trigger is a definer with an empty fixed search path');

select pg_temp.new_booking('00000000-0000-4000-8000-00000000e701', '2027-03-13', 'awaiting_transfer');
select pg_temp.new_booking('00000000-0000-4000-8000-00000000e702', '2027-03-20', 'paid');
select is((select payment_reference from public.booking_payments where booking_id = '00000000-0000-4000-8000-00000000e701'), 'Sat 13 Mar',
  'A new payment takes the session day, whatever reference it was given');
select is((select payment_reference from public.booking_payments where booking_id = '00000000-0000-4000-8000-00000000e702'), 'Sat 20 Mar',
  'A paid one too');
select is((select booking_reference from public.bookings where id = '00000000-0000-4000-8000-00000000e701'), 'VDM-DAY-e701',
  'The booking reference itself is unchanged');

update public.bookings set date = '2027-03-16' where id = '00000000-0000-4000-8000-00000000e701';
select is((select payment_reference from public.booking_payments where booking_id = '00000000-0000-4000-8000-00000000e701'), 'Tue 16 Mar',
  'Moved to another day: the reference follows');
update public.bookings set start_minutes = 660 where id = '00000000-0000-4000-8000-00000000e701';
select is((select payment_reference from public.booking_payments where booking_id = '00000000-0000-4000-8000-00000000e701'), 'Tue 16 Mar',
  'Moved within the day: unchanged');
update public.bookings set date = '2027-03-27' where id = '00000000-0000-4000-8000-00000000e702';
select is((select payment_reference from public.booking_payments where booking_id = '00000000-0000-4000-8000-00000000e702'), 'Sat 27 Mar',
  'A paid booking moved: the reference follows too, so an extra is paid with the right day');

insert into public.event_outbox(id, event_type, aggregate_type, aggregate_id, deduplication_key, payload)
values ('00000000-0000-4000-8000-00000000e801', 'booking.series_due', 'booking', '00000000-0000-4000-8000-00000000e701', 'test-day-ref-e801', '{}');
insert into public.notification_deliveries(event_id, channel, audience, recipient, title, body, link_path)
values ('00000000-0000-4000-8000-00000000e801', 'email', 'admin', 'admin-day-test', 'Next repeat booking', E'Reference: VDM-DAY-e701', null);
select ok((select body like '%using the reference Tue 16 Mar. The bank details are on your booking page.%' from public.notification_deliveries
  where event_id = '00000000-0000-4000-8000-00000000e801' and audience = 'client' and channel = 'email'), 'The repeat-booking email gives the day to pay with');
select ok((select body like E'%\nBooking reference: VDM-DAY-e701%' and body not like E'%\nReference:%' from public.notification_deliveries
  where event_id = '00000000-0000-4000-8000-00000000e801' and audience = 'client' and channel = 'email'), 'Its closing line is called the booking reference');
select is((select body from public.notification_deliveries where event_id = '00000000-0000-4000-8000-00000000e801' and recipient = 'admin-day-test'),
  'Reference: VDM-DAY-e701', 'Messages to Vadim are unchanged');

select * from finish();
rollback;
