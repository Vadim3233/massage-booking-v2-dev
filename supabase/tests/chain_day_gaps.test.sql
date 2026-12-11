begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions, pg_temp;
select plan(18);

-- ---------------------------------------------------------------------------------------------
-- Chain days offer the gaps between appointments, at the times snug against a neighbour (ADR-122, owner rule 11 Dec 2026).
-- The days copy Sunday 13 Dec 2026: working 11:30 to 21:30, chain, bookings 11:30 (90 min), 17:00 (90 min) and 19:30 (120 min);
-- the 14:00 booking was cancelled. Travel is 60 minutes. Dates are far ahead and "now" is passed in.
-- ---------------------------------------------------------------------------------------------
create function pg_temp.times(p_date date, p_minutes integer, p_excluded_booking uuid default null, p_count_holds boolean default true)
returns integer[] language sql as $$
  select coalesce(array_agg(start_minutes order by start_minutes), array[]::integer[])
    from public.compute_booking_availability_core(p_date, p_minutes, timestamptz '2031-01-01 00:00:00+00', 60, null, p_excluded_booking, p_count_holds);
$$;
create function pg_temp.set_day(p_date date, p_mode text default 'chain', p_start integer default 690, p_end integer default 1290) returns void language plpgsql as $$
begin
  delete from public.working_hours_overrides where date = p_date;
  insert into public.working_hours_overrides(date, available, start_minutes, end_minutes, start_mode, schedule_mode)
  values (p_date, true, p_start, p_end, 'flexible', p_mode);
end;
$$;
insert into public.clients(id, first_name, last_name, email) values ('00000000-0000-4000-8000-00000000e501', 'Gap', 'Filler', 'gaps@example.test');
create function pg_temp.book(p_date date, p_start integer, p_minutes integer, p_status text default 'confirmed', p_id uuid default gen_random_uuid()) returns void language plpgsql as $$
begin
  insert into public.bookings(id, booking_reference, client_id, service_area_id, date, start_minutes, treatment_duration_minutes, booking_status,
    source_channel, address_line_1_snapshot, city_snapshot, postcode_snapshot, service_area_name_snapshot, total_gbp, service_subtotal_gbp, booking_email_snapshot, created_at, cancelled_at)
  select p_id, 'GAP-' || p_id, '00000000-0000-4000-8000-00000000e501', id, p_date, p_start, p_minutes, p_status,
    'test', '10 Quiet Street', 'London', 'SW1A 1AA', name, 85, 85, 'gaps@example.test', now() - interval '3 days',
    case when p_status = 'cancelled' then now() end
  from public.service_areas where slug = 'chelsea';
  insert into public.booking_payments(booking_id, method, status, amount_gbp) values (p_id, 'cash', 'approved', 85);
end;
$$;
create function pg_temp.sunday(p_date date) returns void language plpgsql as $$
begin
  perform pg_temp.set_day(p_date);
  perform pg_temp.book(p_date, 690, 90);
  perform pg_temp.book(p_date, 1020, 90);
  perform pg_temp.book(p_date, 1170, 120);
end;
$$;
create function pg_temp.block(p_date date, p_start integer, p_end integer) returns void language sql as $$
  insert into public.calendar_blocks(date, start_minutes, end_minutes, kind, title) values (p_date, p_start, p_end, 'blocked', 'Busy');
$$;
create function pg_temp.hold(p_date date, p_start integer, p_minutes integer, p_expires timestamptz) returns void language sql as $$
  insert into public.booking_holds(client_id, date, start_minutes, treatment_duration_minutes, travel_buffer_minutes, expires_at, status)
  values ('00000000-0000-4000-8000-00000000e501', p_date, p_start, p_minutes, 60, p_expires, 'active');
$$;

-- The freed 14:00, for every length that fits
select pg_temp.sunday(date '2031-06-01');
-- a cancelled booking in the gap is not an appointment
select pg_temp.book(date '2031-06-01', 840, 120, 'cancelled');
select is(pg_temp.times(date '2031-06-01', 60), array[840, 900], '1 hour: 14:00 (straight after the travel from 13:00) and 15:00 (ending straight before the travel to 17:00)');
select is(pg_temp.times(date '2031-06-01', 90), array[840, 870], '1.5 hours: 14:00 and 14:30');
select is(pg_temp.times(date '2031-06-01', 120), array[840], '2 hours: 14:00, which fills the gap exactly');
select is(pg_temp.times(date '2031-06-01', 150), array[]::integer[], '2.5 hours do not fit with travel on both sides, and the ends of the day are used');
select is((select array_agg(a.start_minutes order by a.start_minutes) from public.compute_booking_availability(date '2031-06-01', 60, timestamptz '2031-01-01 00:00:00+00', 60, null, null) a),
  array[840, 900], 'The function the booking page, Reserve and the AI assistant call offers the gap too');

-- Every status that keeps a time counts, as before
select pg_temp.sunday(date '2031-06-08');
select pg_temp.book(date '2031-06-08', 840, 60, 'awaiting_cash_approval');
select is(pg_temp.times(date '2031-06-08', 60), array[]::integer[], 'A booking waiting for cash approval in the gap fills it');

-- A time a client is holding counts on the booking page, not for the Admin
select pg_temp.sunday(date '2031-06-15');
select pg_temp.hold(date '2031-06-15', 840, 60, timestamptz '2031-01-01 00:20:00+00');
select is(pg_temp.times(date '2031-06-15', 60), array[]::integer[], 'A client holding 14:00 leaves no room for a second person in the gap');
select is(pg_temp.times(date '2031-06-15', 60, null, false), array[840, 900], 'The Admin''s usual times leave holds out, so the gap still shows');
select pg_temp.sunday(date '2031-06-22');
select pg_temp.hold(date '2031-06-22', 840, 60, timestamptz '2030-12-31 23:59:00+00');
select is(pg_temp.times(date '2031-06-22', 60), array[840, 900], 'An expired hold does not count');

-- Blocked time on the treatment or on the travel either side
select pg_temp.sunday(date '2031-06-29');
select pg_temp.block(date '2031-06-29', 780, 810);
select is(pg_temp.times(date '2031-06-29', 60), array[900], 'Blocked 13:00-13:30 is on the travel into 14:00, so only 15:00 is offered');
select pg_temp.sunday(date '2031-07-06');
select pg_temp.block(date '2031-07-06', 960, 990);
select is(pg_temp.times(date '2031-07-06', 60), array[840], 'Blocked 16:00-16:30 is on the travel out of 15:00, so only 14:00 is offered');
select pg_temp.sunday(date '2031-07-13');
select pg_temp.block(date '2031-07-13', 840, 960);
select is(pg_temp.times(date '2031-07-13', 60), array[]::integer[], 'Blocked 14:00-16:00 covers the whole gap');

-- A client moving their own booking out of the gap: it is left out, so its own time is offered back
select pg_temp.sunday(date '2031-07-20');
select pg_temp.book(date '2031-07-20', 840, 60, 'confirmed', '00000000-0000-4000-8000-00000000e5aa');
select is(pg_temp.times(date '2031-07-20', 60), array[]::integer[], 'With 14:00 booked the gap is full');
select is(pg_temp.times(date '2031-07-20', 60, '00000000-0000-4000-8000-00000000e5aa'), array[840, 900], 'The booking being moved is left out, so the gap shows for it');

-- The two ends still work as before, alongside the gap
select pg_temp.set_day(date '2031-07-27', 'chain', 600, 1320);
select pg_temp.book(date '2031-07-27', 720, 60);
select pg_temp.book(date '2031-07-27', 1080, 60);
select is(pg_temp.times(date '2031-07-27', 60), array[600, 840, 960, 1200], 'Before the first (10:00), the gap snug on both sides (14:00, 16:00) and after the last (20:00)');
select pg_temp.set_day(date '2031-07-27', 'flexible', 600, 1320);
select ok(array[600, 840, 960, 1200] <@ pg_temp.times(date '2031-07-27', 60), 'The same day set to flexible still offers everything the chain day did');

-- Never a time in the middle of a gap, and never outside the working hours
select pg_temp.set_day(date '2031-08-03', 'chain', 780, 1080);
select pg_temp.book(date '2031-08-03', 600, 60);
select pg_temp.book(date '2031-08-03', 1200, 60);
select is(pg_temp.times(date '2031-08-03', 60), array[]::integer[], 'Bookings the Admin put outside 13:00-18:00: the snug times 12:00 and 18:00 are outside the hours, and the middle is not offered');

-- A flexible day is unchanged
select pg_temp.sunday(date '2031-08-10');
select pg_temp.set_day(date '2031-08-10', 'flexible');
select is(pg_temp.times(date '2031-08-10', 60), array[840, 870, 900], 'Flexible: every half hour of the gap, as before');

select * from finish();
rollback;
