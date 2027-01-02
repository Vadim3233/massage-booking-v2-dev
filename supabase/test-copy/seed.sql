-- Made-up clients and bookings for the TEST COPY of the app only (docs/TEST_COPY.md). Never run this on the live database: it stops by itself if
-- it finds a client whose email does not end in @example.test. Run it again whenever the bookings are in the past: it adds a fresh set of days.
do $seed$
declare
  v_people constant text[][] := array[
    ['Tessa', 'Testwell', '1 Sample Street', 'SW3 1AA', 'Chelsea'], ['Oliver', 'Mockford', '2 Example Road', 'W8 4AA', 'Kensington'],
    ['Priya', 'Pretend', '3 Invented Lane', 'SW6 1AA', 'Fulham'], ['Marcus', 'Madeup', '4 Fictional Mews', 'W11 2AA', 'Notting Hill'],
    ['Greta', 'Nobody', '5 Nowhere Gardens', 'W1K 1AA', 'Mayfair'], ['Sam', 'Placeholder', '6 Dummy Terrace', 'W4 1AA', 'Chiswick']];
  -- client, days from today, start (minutes after midnight), length, booking status, how paid, payment status
  v_plan constant text[][] := array[
    ['1', '-21', '870', '60', 'confirmed', 'bank_transfer', 'paid'], ['2', '-14', '990', '90', 'confirmed', 'cash', 'paid'], ['3', '-7', '870', '60', 'confirmed', 'bank_transfer', 'awaiting_transfer'],
    ['1', '-3', '1020', '120', 'confirmed', 'bank_transfer', 'paid'], ['4', '1', '870', '60', 'confirmed', 'bank_transfer', 'paid'], ['5', '1', '1050', '90', 'confirmed', 'cash', 'approved'],
    ['6', '3', '900', '120', 'awaiting_payment_verification', 'bank_transfer', 'awaiting_verification'], ['2', '5', '870', '60', 'confirmed', 'bank_transfer', 'awaiting_transfer'], ['1', '8', '870', '60', 'confirmed', 'bank_transfer', 'awaiting_transfer']];
  v_service public.services%rowtype;
  v_area public.service_areas%rowtype;
  v_client uuid;
  v_booking uuid;
  v_day date;
  v_price numeric;
  v_total numeric;
  i integer;
  n integer;
begin
  if exists (select 1 from public.clients where email is null or email not like '%@example.test') then
    raise exception 'This is not the test copy (it has clients who are not made up). Nothing was changed.';
  end if;
  select * into strict v_service from public.services where slug = 'massage';
  for i in 1 .. array_length(v_people, 1) loop
    if not exists (select 1 from public.clients where email = lower(v_people[i][1]) || '@example.test') then
      insert into public.clients(first_name, last_name, email, phone)
      values (v_people[i][1], v_people[i][2], lower(v_people[i][1]) || '@example.test', '+4477009001' || lpad(i::text, 2, '0')) returning id into v_client;
      insert into public.client_addresses(client_id, address_line_1, city, postcode, normalized_postcode, is_default)
      values (v_client, v_people[i][3], 'London', v_people[i][4], replace(v_people[i][4], ' ', ''), true);
    end if;
  end loop;
  for i in 1 .. array_length(v_plan, 1) loop
    n := v_plan[i][1]::integer;
    v_day := (now() at time zone 'Europe/London')::date + v_plan[i][2]::integer;
    continue when exists (select 1 from public.bookings b where b.date = v_day and b.booking_status <> 'cancelled');
    select id into strict v_client from public.clients where email = lower(v_people[n][1]) || '@example.test';
    select * into strict v_area from public.service_areas where name = v_people[n][5];
    select price_gbp into strict v_price from public.service_duration_prices where service_id = v_service.id and duration_minutes = v_plan[i][4]::integer and active;
    v_total := v_price + v_area.travel_surcharge_gbp + v_area.congestion_fee_gbp;
    insert into public.bookings(booking_reference, client_id, service_area_id, date, start_minutes, treatment_duration_minutes, travel_buffer_minutes, booking_status, source_channel, created_by_actor_type,
      address_snapshot, service_area_name_snapshot, service_subtotal_gbp, travel_fee_gbp, congestion_fee_gbp, total_gbp, booking_email_snapshot)
    values ('TEST-' || upper(substr(md5(gen_random_uuid()::text), 1, 6)), v_client, v_area.id, v_day, v_plan[i][3]::integer, v_plan[i][4]::integer, 60, v_plan[i][5], 'web', 'client',
      v_people[n][3] || ', London, ' || v_people[n][4], v_area.name, v_price, v_area.travel_surcharge_gbp, v_area.congestion_fee_gbp, v_total, lower(v_people[n][1]) || '@example.test')
    returning id into v_booking;
    insert into public.booking_sessions(booking_id, position, service_id, duration_minutes, service_name_snapshot, unit_price_gbp)
    values (v_booking, 1, v_service.id, v_plan[i][4]::integer, v_service.name, v_price);
    insert into public.booking_payments(booking_id, method, status, amount_gbp, paid_at)
    values (v_booking, v_plan[i][6], v_plan[i][7], v_total, case when v_plan[i][7] = 'paid' then now() end);
  end loop;
end;
$seed$;
