begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions, pg_temp;
select plan(37);

-- ---------------------------------------------------------------------------------------------
-- The congestion charge only in the charging hours (20270105100000, Vadim 13 and 19 Dec 2026).
-- TfL: Mon-Fri 07:00-18:00, Sat/Sun/bank holidays 12:00-18:00, nothing from Christmas Day to the New Year's Day bank holiday.
-- Vadim's 30 minutes of travel either side: an 18:00 start pays, an 18:30 start does not.
-- ---------------------------------------------------------------------------------------------
delete from public.business_settings where key = 'congestion_hours';

-- Sunday 13 Dec 2026, Sabri's 19:30 two-hour visit in Mayfair.
select is(public.congestion_charge_applies('2026-12-13', 1170, 120), false, 'Sunday 19:30: no charge');
select is(public.congestion_charge_applies('2026-12-13', 1080, 60), true, 'Sunday 18:00: he drives in before 18:00, so it pays');
select is(public.congestion_charge_applies('2026-12-13', 1110, 60), false, 'Sunday 18:30: no charge');
select is(public.congestion_charge_applies('2026-12-13', 840, 120), true, 'Sunday 14:00: charged');
select is(public.congestion_charge_applies('2026-12-14', 1080, 90), true, 'Monday 18:00: charged');
select is(public.congestion_charge_applies('2026-12-14', 1110, 90), false, 'Monday 18:30: no charge');
select is(public.congestion_charge_applies('2026-12-14', 360, 60), true, 'Monday 06:00 to 07:00: he drives out after 07:00, so it pays');
select is(public.congestion_charge_applies('2026-12-14', 300, 60), false, 'Monday 05:00 to 06:00: out by 06:30, no charge');
select is(public.congestion_charge_applies('2027-01-09', 600, 60), false, 'Saturday 10:00 to 11:00: out by 11:30, before the 12:00 start');
select is(public.congestion_charge_applies('2027-01-09', 630, 60), false, 'Saturday 10:30 to 11:30: out by 12:00, no charge');
select is(public.congestion_charge_applies('2027-01-09', 630, 90), true, 'Saturday 10:30 to 12:00: it pays');
-- The Christmas break.
select is(public.congestion_charge_applies('2026-12-24', 840, 60), true, 'Christmas Eve (a Thursday) is charged');
select is(public.congestion_charge_applies('2026-12-25', 840, 60), false, 'Christmas Day: no charge');
select is(public.congestion_charge_applies('2026-12-28', 840, 60), false, 'Monday 28 Dec: no charge');
select is(public.congestion_charge_applies('2026-12-31', 840, 60), false, 'New Year''s Eve: no charge');
select is(public.congestion_charge_applies('2027-01-01', 840, 60), false, 'New Year''s Day: no charge');
select is(public.congestion_charge_applies('2027-01-04', 840, 60), true, 'Monday 4 Jan 2027: charged again');
select is(public.congestion_charge_applies('2028-01-03', 840, 60), false, '1 Jan 2028 is a Saturday, so the bank holiday is Monday 3 Jan: no charge');
select is(public.congestion_charge_applies('2028-01-04', 840, 60), true, 'Tuesday 4 Jan 2028: charged');
-- Bank holidays use the weekend hours.
select is(public.congestion_charge_applies('2027-03-26', 600, 60), false, 'Good Friday 2027 at 10:00: weekend hours, no charge');
select is(public.congestion_charge_applies('2027-03-29', 600, 60), false, 'Easter Monday 2027 at 10:00: no charge');
select is(public.congestion_charge_applies('2027-03-30', 600, 60), true, 'The Tuesday after Easter at 10:00: charged');
select is(public.congestion_charge_applies('2027-05-03', 600, 60), false, 'Early May bank holiday 2027 at 10:00: no charge');
select is(public.congestion_charge_applies('2027-05-31', 600, 60), false, 'Spring bank holiday 2027 at 10:00: no charge');
select is(public.congestion_charge_applies('2027-08-30', 600, 60), false, 'Summer bank holiday 2027 at 10:00: no charge');
select is(public.congestion_charge_applies('2027-05-10', 600, 60), true, 'An ordinary Monday in May at 10:00: charged');
select is(public.congestion_charge_applies(null, null, 60), true, 'No day or time known: the area''s charge stays');

-- The setting moves the line.
insert into public.business_settings(key, value) values ('congestion_hours', '{"travel_minutes":0,"weekday_start":420,"weekday_end":1080,"weekend_start":720,"weekend_end":1080}');
select is(public.congestion_charge_applies('2026-12-13', 1080, 60), false, 'With no travel time saved, a Sunday 18:00 start is free');
delete from public.business_settings where key = 'congestion_hours';

-- ---------------------------------------------------------------------------------------------
-- The quote
-- ---------------------------------------------------------------------------------------------
insert into public.service_areas(id, slug, name, active, travel_surcharge_gbp, congestion_fee_gbp, display_order)
values ('00000000-0000-4000-8000-00000000c001', 'cc-test-zone', 'CC Test Zone', true, 5, 18, 999);
create function pg_temp.sessions() returns jsonb language sql as $$
  select jsonb_build_array(jsonb_build_object('service_id', s.id, 'duration_minutes', 60))
    from public.services s join public.service_duration_prices d on d.service_id = s.id
   where s.active and d.active and d.duration_minutes = 60 order by s.display_order nulls last, s.id limit 1;
$$;
select is((select congestion_fee_gbp from public.quote_client_booking('00000000-0000-4000-8000-00000000c001', pg_temp.sessions(), '{}')), 18.00::numeric,
  'Without a day and time the quote is as before');
select is((select congestion_fee_gbp from public.quote_client_booking('00000000-0000-4000-8000-00000000c001', pg_temp.sessions(), '{}', '2026-12-20', 1170)), 0.00::numeric,
  'Sunday evening: no congestion charge in the quote');
select is((select total_gbp from public.quote_client_booking('00000000-0000-4000-8000-00000000c001', pg_temp.sessions(), '{}', '2026-12-20', 1170))
        + 18, (select total_gbp from public.quote_client_booking('00000000-0000-4000-8000-00000000c001', pg_temp.sessions(), '{}', '2026-12-20', 840)),
  'and the total is £18 less than the afternoon''s');
select is((select travel_fee_gbp from public.quote_client_booking('00000000-0000-4000-8000-00000000c001', pg_temp.sessions(), '{}', '2026-12-20', 1170)), 5.00::numeric,
  'The travel fee is untouched');

-- ---------------------------------------------------------------------------------------------
-- A booking moved out of the charging hours loses its charge
-- ---------------------------------------------------------------------------------------------
insert into public.clients(id, first_name, last_name, email) values ('00000000-0000-4000-8000-00000000c101', 'Cong', 'Estion', 'cc@example.test');
create function pg_temp.book(p_id uuid, p_start integer, p_method text, p_status text) returns void language plpgsql as $$
begin
  insert into public.bookings(id, booking_reference, client_id, service_area_id, date, start_minutes, treatment_duration_minutes, booking_status,
    source_channel, address_line_1_snapshot, city_snapshot, postcode_snapshot, service_area_name_snapshot, service_subtotal_gbp, travel_fee_gbp,
    congestion_fee_gbp, total_gbp, booking_email_snapshot)
  values (p_id, 'CC-' || p_id, '00000000-0000-4000-8000-00000000c101', '00000000-0000-4000-8000-00000000c001', '2031-03-12', p_start, 60, 'confirmed',
    'test', '1 Test Street', 'London', 'W1K 1AA', 'CC Test Zone', 100, 5, 18, 123, 'cc@example.test');
  insert into public.booking_payments(booking_id, method, status, amount_gbp, payment_reference, paid_at)
  values (p_id, p_method, p_status, 123, 'CC-' || p_id, case when p_status = 'paid' then now() end);
end;
$$;
-- Wednesday 12 Mar 2031, 14:00, cash not paid yet: moved to 19:00.
select pg_temp.book('00000000-0000-4000-8000-00000000c201', 840, 'cash', 'approved');
update public.bookings set start_minutes = 1140 where id = '00000000-0000-4000-8000-00000000c201';
set constraints all immediate;
select is((select congestion_fee_gbp from public.bookings where id = '00000000-0000-4000-8000-00000000c201'), 0.00::numeric, 'Moved to 19:00: the charge comes off');
select is((select total_gbp from public.bookings where id = '00000000-0000-4000-8000-00000000c201'), 105.00::numeric, 'The total drops by £18');
select is((select amount_gbp from public.booking_payments where booking_id = '00000000-0000-4000-8000-00000000c201'), 105.00::numeric, 'Not paid yet: the client pays £18 less');
select is((select count(*)::integer from public.event_outbox where aggregate_id = '00000000-0000-4000-8000-00000000c201' and event_type = 'booking.congestion_removed'), 1,
  'The History says so');
set constraints all deferred;
-- Paid by transfer: moved to 18:30. The £18 becomes a refund to send.
select pg_temp.book('00000000-0000-4000-8000-00000000c202', 900, 'bank_transfer', 'paid');
update public.bookings set start_minutes = 1110 where id = '00000000-0000-4000-8000-00000000c202';
set constraints all immediate;
select is((select refund_due_gbp from public.bookings where id = '00000000-0000-4000-8000-00000000c202'), 18.00::numeric, 'Paid: the £18 is a refund to send');
set constraints all deferred;
-- Moved within the charging hours: nothing changes.
select pg_temp.book('00000000-0000-4000-8000-00000000c203', 840, 'cash', 'approved');
update public.bookings set start_minutes = 960 where id = '00000000-0000-4000-8000-00000000c203';
set constraints all immediate;
select is((select total_gbp from public.bookings where id = '00000000-0000-4000-8000-00000000c203'), 123.00::numeric, 'Moved to 16:00: the charge stays');

select * from finish();
rollback;
