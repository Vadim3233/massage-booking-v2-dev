-- VAD Massage Booking V2
-- The congestion charge only in the charging hours (Vadim, 13 and 19 Dec 2026).
--
-- Until now Mayfair and Westminster bookings always had the area's £18 congestion charge, whatever the time (Sabri, Sun 13 Dec 19:30, paid
-- £18 he should not have). TfL charges Mon-Fri 07:00-18:00 and Sat, Sun and bank holidays 12:00-18:00, and nothing from Christmas Day to
-- the New Year's Day bank holiday. Vadim needs about 30 minutes to drive in, so (his rule) a visit pays the charge when, with 30 minutes of
-- travel before and after it, it touches those hours: an 18:00 start pays, an 18:30 start does not; at weekends a visit ending by 11:30 does not.
-- The hours and the 30 minutes are a setting (More › Booking rules › Congestion charge).
--
-- Where it applies: every quote that is given the day and time (the booking page's summary, the Admin's New booking, gift voucher bookings,
-- special offers with "Add travel fee" use the offer's own time), and every booking made: the booking page, offers, gift vouchers and the AI
-- assistant (finalize_client_booking uses the held time), and the Admin's New booking and repeats (admin_create_booking). A booking moved or
-- changed to outside the hours loses its charge (section 5). Vadim's wish (19 Dec): the booking page does not label times; the client only
-- sees it in the summary ("No congestion charge for this visit").
--
-- Safe to run more than once. Quotes called without a day and time (the booking page before this release) are exactly as before.
-- To take this back: drop trigger bookings_congestion_after_move on public.bookings; run finalize_client_booking from
-- 20261215100000_gift_voucher_extras.sql, admin_create_booking from 20261231100000_admin_over_holds.sql, quote_offer_booking from
-- 20261210100000_offer_travel_fee.sql; drop the new compute_client_booking_quote, quote_client_booking, admin_quote_booking and
-- quote_gift_booking and run their old versions from 20261122100000_no_travel_fee.sql, 20260927193000_client_quote_finalize.sql and
-- 20261215100000_gift_voucher_extras.sql (with their grants).

-- ---------------------------------------------------------------------------------------------
-- 1. The rule: is a visit inside the charging hours (with Vadim's travel time either side)?
-- ---------------------------------------------------------------------------------------------
-- The hours and the travel time are a setting (More › Booking rules › Congestion charge), stored as business_settings 'congestion_hours':
-- {"travel_minutes":30,"weekday_start":420,"weekday_end":1080,"weekend_start":720,"weekend_end":1080}, minutes from midnight, London time.
-- Nothing saved means TfL's hours today (Mon-Fri 07:00-18:00; Sat, Sun and bank holidays 12:00-18:00) and 30 minutes of travel.
create or replace function public.congestion_hours()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object('travel_minutes', 30, 'weekday_start', 420, 'weekday_end', 1080, 'weekend_start', 720, 'weekend_end', 1080)
    || coalesce((select s.value from public.business_settings s where s.key = 'congestion_hours' and jsonb_typeof(s.value) = 'object'), '{}'::jsonb);
$$;
revoke all on function public.congestion_hours() from public, anon, authenticated;

-- Easter Sunday (Gregorian, the same sum as bankHolidays() in src/admin/busyTimes.js).
create or replace function public.easter_sunday(p_year integer)
returns date
language plpgsql
immutable
set search_path = ''
as $$
declare a integer; b integer; c integer; d integer; e integer; f integer; g integer; h integer; i integer; k integer; l integer; m integer;
begin
  a := p_year % 19; b := p_year / 100; c := p_year % 100; d := b / 4; e := b % 4; f := (b + 8) / 25; g := (b - f + 1) / 3;
  h := (19 * a + b - d - g + 15) % 30; i := c / 4; k := c % 4; l := (32 + 2 * e + 2 * i - h - k) % 7; m := (a + 11 * h + 22 * l) / 451;
  return make_date(p_year, (h + l - 7 * m + 114) / 31, ((h + l - 7 * m + 114) % 31) + 1);
end;
$$;
revoke all on function public.easter_sunday(integer) from public, anon, authenticated;

-- The New Year's Day bank holiday of a year: 1 January, or the Monday after when it falls at the weekend.
create or replace function public.new_year_bank_holiday(p_year integer)
returns date
language sql
immutable
set search_path = ''
as $$
  select case extract(isodow from make_date(p_year, 1, 1))::integer when 6 then make_date(p_year, 1, 3) when 7 then make_date(p_year, 1, 2)
    else make_date(p_year, 1, 1) end;
$$;
revoke all on function public.new_year_bank_holiday(integer) from public, anon, authenticated;

-- Bank holidays in England outside the Christmas break (which is free anyway): Good Friday, Easter Monday, the first and last Monday of May
-- and the last Monday of August. One-off extra days (a coronation) are not known in advance and are not included.
create or replace function public.is_english_bank_holiday(p_date date)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select p_date in (public.easter_sunday(extract(year from p_date)::integer) - 2, public.easter_sunday(extract(year from p_date)::integer) + 1)
    or (extract(month from p_date) = 5 and extract(isodow from p_date) = 1 and (extract(day from p_date) <= 7 or extract(day from p_date) > 24))
    or (extract(month from p_date) = 8 and extract(isodow from p_date) = 1 and extract(day from p_date) > 24);
$$;
revoke all on function public.is_english_bank_holiday(date) from public, anon, authenticated;

-- True when the visit, with the travel time before and after it, touches the charging hours of its day. Unknown day or time: true (the
-- area's charge stays, as before). From Christmas Day to the New Year's Day bank holiday, inclusive, there is no charge (TfL).
create or replace function public.congestion_charge_applies(p_date date, p_start_minutes integer, p_minutes integer)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  h jsonb := public.congestion_hours();
  v_travel integer := greatest(coalesce((h->>'travel_minutes')::integer, 30), 0);
  v_from integer;
  v_to integer;
  v_weekend boolean;
begin
  if p_date is null or p_start_minutes is null then return true; end if;
  if (extract(month from p_date) = 12 and extract(day from p_date) >= 25)
     or p_date <= public.new_year_bank_holiday(extract(year from p_date)::integer) then
    return false;
  end if;
  v_weekend := extract(isodow from p_date) in (6, 7) or public.is_english_bank_holiday(p_date);
  v_from := (h->>case when v_weekend then 'weekend_start' else 'weekday_start' end)::integer;
  v_to := (h->>case when v_weekend then 'weekend_end' else 'weekday_end' end)::integer;
  -- He drives in before the visit and out after it, so a 18:00 start (driving in at 17:30) pays, and an 18:30 start does not.
  return p_start_minutes - v_travel < v_to and p_start_minutes + coalesce(p_minutes, 0) + v_travel > v_from;
end;
$$;
revoke all on function public.congestion_charge_applies(date, integer, integer) from public, anon, authenticated;

-- ---------------------------------------------------------------------------------------------
-- 2. The setting, for More › Booking rules
-- ---------------------------------------------------------------------------------------------
create or replace function public.admin_congestion_hours()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or not public.is_booking_admin() then
    raise exception 'Admin authorization required' using errcode = '42501';
  end if;
  return public.congestion_hours();
end;
$$;
revoke all on function public.admin_congestion_hours() from public, anon;
grant execute on function public.admin_congestion_hours() to authenticated;

create or replace function public.admin_save_congestion_hours(p_hours jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_clean jsonb := '{}'::jsonb;
  v_key text;
  v_value integer;
begin
  if auth.uid() is null or not public.is_booking_admin() then
    raise exception 'Admin authorization required' using errcode = '42501';
  end if;
  if p_hours is null or jsonb_typeof(p_hours) <> 'object' then
    raise exception 'Every congestion setting needs a time' using errcode = '22023';
  end if;
  foreach v_key in array array['travel_minutes', 'weekday_start', 'weekday_end', 'weekend_start', 'weekend_end'] loop
    if jsonb_typeof(p_hours->v_key) is distinct from 'number' then
      raise exception 'Every congestion setting needs a time' using errcode = '22023';
    end if;
    v_value := (p_hours->>v_key)::numeric::integer;
    if (p_hours->>v_key)::numeric <> v_value then
      raise exception 'Every congestion setting needs a time' using errcode = '22023';
    end if;
    v_clean := v_clean || jsonb_build_object(v_key, v_value);
  end loop;
  if (v_clean->>'travel_minutes')::integer not between 0 and 120 then
    raise exception 'Travel time must be between 0 and 120 minutes' using errcode = '22023';
  end if;
  if (v_clean->>'weekday_start')::integer not between 0 and 1440 or (v_clean->>'weekday_end')::integer not between 0 and 1440
     or (v_clean->>'weekend_start')::integer not between 0 and 1440 or (v_clean->>'weekend_end')::integer not between 0 and 1440
     or (v_clean->>'weekday_start')::integer >= (v_clean->>'weekday_end')::integer
     or (v_clean->>'weekend_start')::integer >= (v_clean->>'weekend_end')::integer then
    raise exception 'The charge must start before it ends' using errcode = '22023';
  end if;
  insert into public.business_settings(key, value, updated_at, updated_by) values ('congestion_hours', v_clean, clock_timestamp(), auth.uid())
  on conflict (key) do update set value = excluded.value, updated_at = excluded.updated_at, updated_by = excluded.updated_by;
  return public.congestion_hours();
end;
$$;
revoke all on function public.admin_save_congestion_hours(jsonb) from public, anon;
grant execute on function public.admin_save_congestion_hours(jsonb) to authenticated;

-- ---------------------------------------------------------------------------------------------
-- 3. The price: every quote can now be told the day and time, and leaves the charge out when the visit is outside the hours
-- ---------------------------------------------------------------------------------------------
-- The quote every booking path uses gains two optional arguments. Called without them (as every older caller does), it is exactly as before.
drop function if exists public.compute_client_booking_quote(uuid, jsonb, uuid[], uuid);
create or replace function public.compute_client_booking_quote(p_service_area_id uuid, p_sessions jsonb, p_enhancement_ids uuid[], p_client_id uuid default null,
  p_date date default null, p_start_minutes integer default null)
returns table(service_area_name text, primary_service_id uuid, treatment_duration_minutes integer, service_subtotal_gbp numeric,
  enhancements_total_gbp numeric, travel_fee_gbp numeric, congestion_fee_gbp numeric, total_gbp numeric)
language plpgsql
security definer
set search_path = ''
as $$
declare v_free boolean := false;
begin
  if p_client_id is not null then
    select coalesce(bool_or(c.no_travel_fee), false) into v_free from public.clients c where c.id = p_client_id;
  elsif auth.uid() is not null and not public.is_booking_admin() then
    select coalesce(bool_or(c.no_travel_fee), false) into v_free from public.clients c where c.auth_user_id = auth.uid();
  end if;
  return query
    select q.service_area_name, q.primary_service_id, q.treatment_duration_minutes, q.service_subtotal_gbp, q.enhancements_total_gbp,
      (case when v_free then 0 else q.travel_fee_gbp end)::numeric(10,2), x.congestion::numeric(10,2),
      (q.total_gbp - case when v_free then q.travel_fee_gbp else 0 end - (q.congestion_fee_gbp - x.congestion))::numeric(10,2)
    from public.compute_area_booking_quote(p_service_area_id, p_sessions, p_enhancement_ids) q
    cross join lateral (select case when q.congestion_fee_gbp > 0 and p_date is not null and p_start_minutes is not null
        and not public.congestion_charge_applies(p_date, p_start_minutes, q.treatment_duration_minutes) then 0 else q.congestion_fee_gbp end as congestion) x;
end;
$$;
revoke all on function public.compute_client_booking_quote(uuid, jsonb, uuid[], uuid, date, integer) from public, anon, authenticated;

drop function if exists public.quote_client_booking(uuid, jsonb, uuid[]);
create or replace function public.quote_client_booking(p_service_area_id uuid, p_sessions jsonb, p_enhancement_ids uuid[] default '{}'::uuid[],
  p_date date default null, p_start_minutes integer default null)
returns table(service_area_name text, primary_service_id uuid, treatment_duration_minutes integer, service_subtotal_gbp numeric,
  enhancements_total_gbp numeric, travel_fee_gbp numeric, congestion_fee_gbp numeric, total_gbp numeric)
language sql
security definer
set search_path = 'public', 'pg_temp'
as $$
  select * from public.compute_client_booking_quote(p_service_area_id, p_sessions, p_enhancement_ids, null, p_date, p_start_minutes);
$$;
revoke all on function public.quote_client_booking(uuid, jsonb, uuid[], date, integer) from public;
grant execute on function public.quote_client_booking(uuid, jsonb, uuid[], date, integer) to anon, authenticated;

drop function if exists public.admin_quote_booking(uuid, jsonb, uuid[], uuid);
create or replace function public.admin_quote_booking(p_service_area_id uuid, p_sessions jsonb, p_enhancement_ids uuid[] default '{}'::uuid[],
  p_client_id uuid default null, p_date date default null, p_start_minutes integer default null)
returns table(service_area_name text, primary_service_id uuid, treatment_duration_minutes integer, service_subtotal_gbp numeric,
  enhancements_total_gbp numeric, travel_fee_gbp numeric, congestion_fee_gbp numeric, total_gbp numeric)
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or coalesce((auth.jwt()->>'is_anonymous')::boolean, false) or not public.is_booking_admin() then
    raise exception 'Admin authorization required' using errcode = '42501';
  end if;
  if coalesce(cardinality(p_enhancement_ids), 0) > 50 or octet_length(p_sessions::text) > 16000 then
    raise exception 'Booking selection is too large' using errcode = '22023';
  end if;
  return query select * from public.compute_client_booking_quote(p_service_area_id, p_sessions, p_enhancement_ids, p_client_id, p_date, p_start_minutes);
end;
$$;
revoke all on function public.admin_quote_booking(uuid, jsonb, uuid[], uuid, date, integer) from public, anon;
grant execute on function public.admin_quote_booking(uuid, jsonb, uuid[], uuid, date, integer) to authenticated;

drop function if exists public.quote_gift_booking(text, uuid, jsonb, uuid[]);
create or replace function public.quote_gift_booking(p_gift_code text, p_service_area_id uuid, p_sessions jsonb, p_enhancement_ids uuid[] default '{}'::uuid[],
  p_date date default null, p_start_minutes integer default null)
returns table(service_area_name text, primary_service_id uuid, treatment_duration_minutes integer, service_subtotal_gbp numeric, enhancements_total_gbp numeric,
  travel_fee_gbp numeric, congestion_fee_gbp numeric, total_gbp numeric, gift_covered_gbp numeric, to_pay_gbp numeric)
language plpgsql security definer set search_path = '' as $$
declare v public.gift_vouchers%rowtype; q record; v_cover numeric(10,2);
begin
  v := public.usable_gift_voucher(p_gift_code, p_sessions);
  select * into q from public.compute_client_booking_quote(p_service_area_id, p_sessions, coalesce(p_enhancement_ids, '{}'::uuid[]), null, p_date, p_start_minutes);
  v_cover := least(q.total_gbp, public.gift_cover_for(v, p_sessions, q.travel_fee_gbp, q.congestion_fee_gbp)
    + public.gift_extras_cover(v, coalesce(p_enhancement_ids, '{}'::uuid[]), q.enhancements_total_gbp));
  return query select q.service_area_name, q.primary_service_id, q.treatment_duration_minutes, q.service_subtotal_gbp, q.enhancements_total_gbp,
    q.travel_fee_gbp, q.congestion_fee_gbp, q.total_gbp, v_cover, (q.total_gbp - v_cover)::numeric(10,2);
end; $$;
revoke all on function public.quote_gift_booking(text, uuid, jsonb, uuid[], date, integer) from public;
grant execute on function public.quote_gift_booking(text, uuid, jsonb, uuid[], date, integer) to anon, authenticated;

-- A special-price offer has its own day and time, so its quote uses them (signature unchanged).
create or replace function public.quote_offer_booking(p_offer_code text, p_service_area_id uuid, p_sessions jsonb, p_enhancement_ids uuid[] default '{}'::uuid[])
returns table (service_area_name text, primary_service_id uuid, treatment_duration_minutes integer, service_subtotal_gbp numeric(10,2),
  enhancements_total_gbp numeric(10,2), travel_fee_gbp numeric(10,2), congestion_fee_gbp numeric(10,2), total_gbp numeric(10,2))
language plpgsql stable security definer set search_path = '' as $$
declare v_offer public.slot_offers%rowtype;
begin
  select * into v_offer from public.slot_offers o where o.code = upper(btrim(coalesce(p_offer_code, '')));
  if not found or v_offer.status <> 'open' or v_offer.closes_at <= clock_timestamp() then
    raise exception 'Sorry, this special time is no longer available.' using errcode = '23P01';
  end if;
  if jsonb_typeof(p_sessions) is distinct from 'array' or jsonb_array_length(p_sessions) <> 1 or coalesce(cardinality(p_enhancement_ids), 0) > 0
     or (p_sessions->0->>'duration_minutes')::integer is distinct from v_offer.duration_minutes then
    raise exception '%', format('This special price is for one person, %s minutes, with no extras.', v_offer.duration_minutes) using errcode = '22023';
  end if;
  return query select q.service_area_name, q.primary_service_id, q.treatment_duration_minutes, v_offer.price_gbp, 0::numeric(10,2),
      case when v_offer.add_travel_fee then q.travel_fee_gbp else 0 end::numeric(10,2),
      case when v_offer.add_travel_fee then q.congestion_fee_gbp else 0 end::numeric(10,2),
      (v_offer.price_gbp + case when v_offer.add_travel_fee then coalesce(q.travel_fee_gbp, 0) + coalesce(q.congestion_fee_gbp, 0) else 0 end)::numeric(10,2)
    from public.compute_client_booking_quote(p_service_area_id, p_sessions, '{}'::uuid[], null, v_offer.date, v_offer.start_minutes) q;
end; $$;

-- ---------------------------------------------------------------------------------------------
-- 4. Making the booking: the booking page (also offers, gift vouchers and the AI assistant) and the Admin's New booking (also repeats)
-- ---------------------------------------------------------------------------------------------
-- finalize_client_booking: copied from 20261215100000_gift_voucher_extras.sql, with one new block after the hold is checked.
CREATE OR REPLACE FUNCTION public.finalize_client_booking(p_hold_id uuid, p_hold_token uuid, p_hold_client_key text, p_service_area_id uuid, p_sessions jsonb, p_enhancement_ids uuid[], p_saved_address_id uuid, p_address_line_1 text, p_address_line_2 text, p_city text, p_postcode text, p_entry_instructions text, p_client_note text, p_payment_method text, p_idempotency_key text, p_address text DEFAULT NULL::text, p_offer_code text DEFAULT NULL::text, p_gift_code text DEFAULT NULL::text)
 RETURNS TABLE(booking_id uuid, booking_reference text, booking_status text, payment_status text, total_gbp numeric, payment_reference text, saved_address_id uuid)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_now timestamptz := now();
  v_london_today date := (now() at time zone 'Europe/London')::date;
  v_london_now_minutes integer := (
    extract(hour from now() at time zone 'Europe/London')::integer * 60
    + extract(minute from now() at time zone 'Europe/London')::integer
  );
  v_user_id uuid := auth.uid();
  v_client public.clients%rowtype;
  v_hold public.booking_holds%rowtype;
  v_address public.client_addresses%rowtype;
  v_quote record;
  v_command public.command_requests%rowtype;
  v_command_id uuid;
  v_event_id uuid;
  v_scope text;
  v_idempotency_key text := btrim(coalesce(p_idempotency_key, ''));
  v_fingerprint text;
  v_enhancement_ids uuid[] := coalesce(p_enhancement_ids, '{}'::uuid[]);
  v_sorted_enhancement_ids text;
  v_booking_id uuid;
  v_booking_reference text;
  v_booking_status text;
  v_payment_status text;
  v_payment_reference text;
  v_is_returning boolean := false;
  v_active_future_count integer := 0;
  v_is_default_address boolean := false;
  v_address_text text;
  v_session jsonb;
  v_session_id uuid;
  v_service_id uuid;
  v_duration integer;
  v_recipient_name text;
  v_position integer := 0;
  v_unit_price numeric(10,2);
  v_service_name text;
  v_preference_ids uuid[];
  v_preference_count integer;
  v_enhancement_id uuid;
  v_enhancement public.enhancements%rowtype;
  -- A special-price offer (Vadim's link for one free time), or none.
  v_offer public.slot_offers%rowtype;
  v_offer_code text := upper(nullif(btrim(coalesce(p_offer_code, '')), ''));
  -- A gift voucher (20261214100000): what it pays and what is left to pay.
  v_gift public.gift_vouchers%rowtype;
  v_gift_code text := public.gift_code_clean(p_gift_code);
  v_gift_covered numeric(10,2) := 0;
  v_to_pay numeric(10,2);
begin
  if v_user_id is null then
    raise exception 'Authentication required'
      using errcode = '42501';
  end if;

  if public.is_booking_admin() then
    raise exception 'Admin accounts must use the Admin booking contract'
      using errcode = '42501';
  end if;

  select c.*
  into v_client
  from public.clients c
  where c.auth_user_id = v_user_id
  for update;

  if not found then
    raise exception 'Client account is not activated'
      using errcode = '42501';
  end if;

  if not v_client.online_booking_enabled then
    raise exception 'Online booking is disabled for this client'
      using errcode = '42501';
  end if;

  if length(v_idempotency_key) < 8 or length(v_idempotency_key) > 200 then
    raise exception 'A valid idempotency key is required'
      using errcode = '22023';
  end if;

  if p_payment_method not in ('bank_transfer', 'cash') then
    raise exception 'Payment method must be bank_transfer or cash'
      using errcode = '22023';
  end if;

  if p_hold_id is null
     or p_hold_token is null
     or btrim(coalesce(p_hold_client_key, '')) = '' then
    raise exception 'Time slot is no longer available'
      using errcode = '23P01';
  end if;

  select string_agg(e_id::text, ',' order by e_id::text)
  into v_sorted_enhancement_ids
  from unnest(v_enhancement_ids) e_id;

  v_scope := 'client-finalize:' || v_client.id::text;
  v_fingerprint := md5(concat_ws(
    '|',
    p_hold_id::text,
    p_hold_token::text,
    btrim(p_hold_client_key),
    p_service_area_id::text,
    p_sessions::text,
    coalesce(v_sorted_enhancement_ids, ''),
    coalesce(p_saved_address_id::text, ''),
    coalesce(btrim(p_address_line_1), ''),
    coalesce(btrim(p_address_line_2), ''),
    coalesce(btrim(p_city), ''),
    coalesce(upper(btrim(p_postcode)), ''),
    coalesce(btrim(p_entry_instructions), ''),
    coalesce(btrim(p_client_note), ''),
    p_payment_method,
    btrim(p_address),
    coalesce(v_offer_code, ''),
    coalesce(v_gift_code, '')
  ));

  perform pg_advisory_xact_lock(
    hashtext(v_scope || ':' || v_idempotency_key)
  );

  select cr.*
  into v_command
  from public.command_requests cr
  where cr.scope = v_scope
    and cr.idempotency_key = v_idempotency_key
  for update;

  if found then
    if v_command.request_fingerprint is distinct from v_fingerprint then
      raise exception 'Idempotency key was already used for a different request'
        using errcode = '22023';
    end if;

    if v_command.status = 'succeeded' and v_command.result_reference is not null then
      return query
      select
        b.id,
        b.booking_reference,
        b.booking_status,
        bp.status,
        bp.amount_gbp,
        bp.payment_reference,
        b.saved_address_id
      from public.bookings b
      join public.booking_payments bp on bp.booking_id = b.id
      where b.id = v_command.result_reference::uuid;
      return;
    end if;

    raise exception 'Booking request is already in progress'
      using errcode = '40001';
  end if;

  select *
  into v_quote
  from public.compute_client_booking_quote(
    p_service_area_id,
    p_sessions,
    v_enhancement_ids
  );

  -- Match hold creation lock order: browser key first, then business date.
  perform pg_advisory_xact_lock(
    hashtext('booking-hold-client:' || btrim(p_hold_client_key))
  );

  select h.*
  into v_hold
  from public.booking_holds h
  where h.id = p_hold_id;

  if not found then
    raise exception 'Time slot is no longer available'
      using errcode = '23P01';
  end if;

  perform pg_advisory_xact_lock(42420, hashtext(v_hold.date::text));

  select h.*
  into v_hold
  from public.booking_holds h
  where h.id = p_hold_id
  for update;

  if not found
     or v_hold.hold_token <> p_hold_token
     or v_hold.client_key is distinct from btrim(p_hold_client_key)
     or v_hold.status <> 'active'
     or v_hold.expires_at <= v_now
     or v_hold.treatment_duration_minutes <> v_quote.treatment_duration_minutes
     or v_hold.travel_buffer_minutes <> 60 then
    raise exception 'Time slot is no longer available'
      using errcode = '23P01';
  end if;

  -- The congestion charge only inside the charging hours, with travel time either side (20270105100000). The hold has the day and time.
  if coalesce(v_quote.congestion_fee_gbp, 0) > 0
     and not public.congestion_charge_applies(v_hold.date, v_hold.start_minutes, v_quote.treatment_duration_minutes) then
    v_quote.total_gbp := v_quote.total_gbp - v_quote.congestion_fee_gbp;
    v_quote.congestion_fee_gbp := 0;
  end if;

  -- A special-price offer: the hold was made from the offer's link, and the offer is still open. Its price is the whole price (no travel fee,
  -- congestion charge or extras), for one person at the offer's length. A hold made from an offer can only be booked with it.
  if v_offer_code is not null or v_hold.slot_offer_id is not null then
    select o.* into v_offer from public.slot_offers o where o.id = v_hold.slot_offer_id for update;
    if not found or v_offer_code is null or v_offer.code <> v_offer_code then
      raise exception 'Time slot is no longer available'
        using errcode = '23P01';
    end if;
    if v_offer.status <> 'open' or v_offer.closes_at <= v_now then
      raise exception 'Sorry, this special time is no longer available.'
        using errcode = '23P01';
    end if;
    if jsonb_array_length(p_sessions) <> 1 or cardinality(v_enhancement_ids) > 0
       or v_offer.duration_minutes <> v_quote.treatment_duration_minutes
       or v_offer.date <> v_hold.date or v_offer.start_minutes <> v_hold.start_minutes then
      raise exception '%', format('This special price is for one person, %s minutes, with no extras.', v_offer.duration_minutes)
        using errcode = '22023';
    end if;
    v_quote.service_subtotal_gbp := v_offer.price_gbp;
    v_quote.enhancements_total_gbp := 0;
    -- The travel fee and congestion charge of the client's area are added only when Vadim ticked "Add travel fee" (20261210100000).
    if not v_offer.add_travel_fee then
      v_quote.travel_fee_gbp := 0;
      v_quote.congestion_fee_gbp := 0;
    end if;
    v_quote.total_gbp := v_offer.price_gbp + coalesce(v_quote.travel_fee_gbp, 0) + coalesce(v_quote.congestion_fee_gbp, 0);
  end if;

  -- A gift voucher pays one massage of its length for each of its people, and the travel fee and congestion charge up to what it covers.
  if v_gift_code is not null then
    if v_offer.id is not null then
      raise exception 'A gift voucher can''t be used with a special price.' using errcode = '22023';
    end if;
    v_gift := public.usable_gift_voucher(v_gift_code, p_sessions, true);
    v_gift_covered := least(v_quote.total_gbp, public.gift_cover_for(v_gift, p_sessions, v_quote.travel_fee_gbp, v_quote.congestion_fee_gbp)
      + public.gift_extras_cover(v_gift, v_enhancement_ids, v_quote.enhancements_total_gbp));
  end if;
  v_to_pay := v_quote.total_gbp - v_gift_covered;

  if v_hold.date < v_london_today then
    raise exception 'Booking date cannot be in the past'
      using errcode = '22023';
  end if;

  if v_hold.date > v_london_today + public.business_setting_int('booking_horizon_days', 40) then
    raise exception '%', format('Online appointments can currently be arranged up to %s days ahead. Please choose an earlier date.', public.business_setting_int('booking_horizon_days', 40))
      using errcode = '22023';
  end if;

  -- An offer has its own closing time (checked above) instead of the usual notice.
  if v_offer.id is null and ((v_hold.date + make_interval(mins => v_hold.start_minutes)) at time zone 'Europe/London') < clock_timestamp() + make_interval(mins => public.business_setting_int('minimum_notice_minutes', 120)) then
    raise exception '%', format('Online appointments need at least %s notice. Please choose a later time.', public.notice_text(public.business_setting_int('minimum_notice_minutes', 120)))
      using errcode = '23P01';
  end if;

  -- Serialize client booking-limit decisions.
  perform pg_advisory_xact_lock(
    hashtext('client-booking-limit:' || v_client.id::text)
  );

  -- A returning client has had a paid visit. Vadim rarely presses Complete, so a confirmed visit
  -- whose time has passed counts too (client_has_paid_visit, 20261212100000).
  v_is_returning := public.client_has_paid_visit(v_client.id);

  select count(*)::integer
  into v_active_future_count
  from public.bookings b
  join public.booking_payments bp on bp.booking_id = b.id
  where b.client_id = v_client.id
    and b.booking_status in (
      'awaiting_transfer',
      'awaiting_payment_verification',
      'awaiting_cash_approval',
      'confirmed'
    )
    and bp.status not in ('rejected', 'refunded')
    and (
      b.date > v_london_today
      or (
        b.date = v_london_today
        and b.start_minutes > v_london_now_minutes
      )
    );

  if not v_is_returning and v_active_future_count >= public.business_setting_int('new_client_booking_limit', 1) then
    raise exception 'Your first appointment is already reserved. Once it has been completed and paid, you''ll be able to arrange future appointments more freely.'
      using errcode = '22023';
  end if;

  if v_is_returning and v_active_future_count >= public.business_setting_int('returning_client_booking_limit', 5) then
    raise exception '%', format('You already have %s upcoming appointments. Please manage one of those appointments before adding another.', public.count_word(public.business_setting_int('returning_client_booking_limit', 5)))
      using errcode = '22023';
  end if;

  -- Exclude the caller's own hold from the shared availability calculation.
  -- Any later error rolls this update back with the rest of the transaction.
  update public.booking_holds h
  set
    status = 'consumed',
    client_id = v_client.id
  where h.id = v_hold.id;

  -- An offer's time is one Vadim chose himself, so it need not be one of the usual times: it must only not overlap another appointment.
  if v_offer.id is not null then
    if public.admin_time_clash(v_hold.date, v_hold.start_minutes, v_hold.treatment_duration_minutes, v_now) then
      raise exception 'Sorry, this special time is no longer available.'
        using errcode = '23P01';
    end if;
  elsif not exists (
    select 1
    from public.compute_booking_availability(
      v_hold.date,
      v_hold.treatment_duration_minutes,
      v_now,
      v_hold.travel_buffer_minutes
    ) a
    where a.start_minutes = v_hold.start_minutes
  ) then
    raise exception 'Time slot is no longer available'
      using errcode = '23P01';
  end if;

  if p_saved_address_id is not null then
    select a.*
    into v_address
    from public.client_addresses a
    where a.id = p_saved_address_id
      and a.client_id = v_client.id
    for update;

    if not found then
      raise exception 'Saved address is not available to this client'
        using errcode = '42501';
    end if;
  else
    -- The address as one text (the new screens), or put together from its parts (the old ones).
    v_address_text := public.clean_address(coalesce(p_address, concat_ws(', ', nullif(btrim(p_address_line_1), ''), nullif(btrim(p_address_line_2), ''),
      nullif(btrim(p_city), ''), upper(nullif(btrim(p_postcode), '')))));
    if p_address is not null then
      if v_address_text is null then
        raise exception 'A complete booking address is required'
          using errcode = '22023';
      end if;
    elsif nullif(btrim(p_address_line_1), '') is null
       or nullif(btrim(p_city), '') is null
       or nullif(btrim(p_postcode), '') is null then
      raise exception 'A complete booking address is required'
        using errcode = '22023';
    end if;
    if length(v_address_text) > 400 then
      raise exception 'That address is too long'
        using errcode = '22023';
    end if;

    select a.*
    into v_address
    from public.client_addresses a
    where a.client_id = v_client.id
      and a.normalized_address = lower(regexp_replace(v_address_text, '[^a-zA-Z0-9]+', '', 'g'))
    order by a.is_default desc, a.created_at
    limit 1;

    if not found then
      select not exists (
        select 1
        from public.client_addresses existing
        where existing.client_id = v_client.id
      )
      into v_is_default_address;

      insert into public.client_addresses (
        client_id,
        label,
        address,
        address_line_1,
        address_line_2,
        city,
        postcode,
        normalized_postcode,
        entry_instructions,
        is_default
      )
      values (
        v_client.id,
        case when v_is_default_address then 'Home' else 'Saved address' end,
        v_address_text,
        case when p_address is null then btrim(p_address_line_1) end,
        case when p_address is null then nullif(btrim(p_address_line_2), '') end,
        case when p_address is null then btrim(p_city) end,
        case when p_address is null then upper(btrim(p_postcode)) end,
        case when p_address is null then regexp_replace(upper(btrim(p_postcode)), '[^A-Z0-9]+', '', 'g') end,
        nullif(btrim(p_entry_instructions), ''),
        v_is_default_address
      )
      returning * into v_address;
    end if;
  end if;

  insert into public.command_requests (
    scope,
    idempotency_key,
    source_channel,
    actor_type,
    actor_id,
    command_type,
    request_fingerprint,
    status
  )
  values (
    v_scope,
    v_idempotency_key,
    'web',
    'client',
    v_user_id::text,
    'finalize_client_booking',
    v_fingerprint,
    'started'
  )
  returning id into v_command_id;

  v_booking_id := gen_random_uuid();
  v_booking_reference :=
    'VDM-'
    || to_char(v_now at time zone 'UTC', 'YYYYMMDDHH24MISS')
    || '-'
    || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8));

  if v_gift.id is not null and v_to_pay = 0 then
    -- Fully paid by the voucher: booked straight away, nothing to pay.
    v_booking_status := 'confirmed';
    v_payment_status := 'paid';
  elsif p_payment_method = 'bank_transfer' then
    v_booking_status := 'awaiting_transfer';
    v_payment_status := 'awaiting_transfer';
  else
    v_booking_status := 'awaiting_cash_approval';
    v_payment_status := 'awaiting_approval';
  end if;

  v_payment_reference := v_booking_reference;

  insert into public.bookings (
    id,
    booking_reference,
    client_id,
    saved_address_id,
    service_area_id,
    date,
    start_minutes,
    treatment_duration_minutes,
    travel_buffer_minutes,
    booking_status,
    source_channel,
    created_by_actor_type,
    created_by_actor_id,
    address_line_1_snapshot,
    address_line_2_snapshot,
    city_snapshot,
    postcode_snapshot,
    address_snapshot,
    entry_instructions_snapshot,
    service_area_name_snapshot,
    service_subtotal_gbp,
    enhancements_total_gbp,
    travel_fee_gbp,
    congestion_fee_gbp,
    total_gbp,
    booking_email_snapshot,
    payment_reservation_expires_at,
    client_note,
    slot_offer_id,
    gift_voucher_id,
    gift_covered_gbp
  )
  values (
    v_booking_id,
    v_booking_reference,
    v_client.id,
    v_address.id,
    p_service_area_id,
    v_hold.date,
    v_hold.start_minutes,
    v_quote.treatment_duration_minutes,
    v_hold.travel_buffer_minutes,
    v_booking_status,
    'web',
    'client',
    v_user_id::text,
    v_address.address_line_1,
    v_address.address_line_2,
    v_address.city,
    v_address.postcode,
    v_address.address,
    v_address.entry_instructions,
    v_quote.service_area_name,
    v_quote.service_subtotal_gbp,
    v_quote.enhancements_total_gbp,
    v_quote.travel_fee_gbp,
    v_quote.congestion_fee_gbp,
    v_quote.total_gbp,
    v_client.email,
    null,
    nullif(btrim(p_client_note), ''),
    v_offer.id,
    v_gift.id,
    v_gift_covered
  );

  if v_gift.id is not null then
    update public.gift_vouchers g set status = 'used', booking_id = v_booking_id, used_at = v_now where g.id = v_gift.id;
  end if;

  if v_offer.id is not null then
    update public.slot_offers o set status = 'booked', booking_id = v_booking_id, updated_at = v_now where o.id = v_offer.id;
  end if;

  for v_session in
    select value
    from jsonb_array_elements(p_sessions)
  loop
    v_position := v_position + 1;
    v_service_id := (v_session ->> 'service_id')::uuid;
    v_duration := (v_session ->> 'duration_minutes')::integer;
    v_recipient_name := nullif(btrim(v_session ->> 'recipient_name'), '');

    if v_recipient_name is not null and length(v_recipient_name) > 120 then
      raise exception 'Session recipient name is too long'
        using errcode = '22023';
    end if;

    select s.name, p.price_gbp
    into v_service_name, v_unit_price
    from public.services s
    join public.service_duration_prices p
      on p.service_id = s.id
    where s.id = v_service_id
      and s.active
      and p.duration_minutes = v_duration
      and p.active;

    if v_offer.id is not null then
      v_unit_price := v_offer.price_gbp;
    end if;

    insert into public.booking_sessions (
      booking_id,
      position,
      service_id,
      duration_minutes,
      service_name_snapshot,
      unit_price_gbp,
      recipient_name
    )
    values (
      v_booking_id,
      v_position,
      v_service_id,
      v_duration,
      v_service_name,
      v_unit_price,
      v_recipient_name
    )
    returning id into v_session_id;

    if v_session ? 'preference_ids' then
      if jsonb_typeof(v_session -> 'preference_ids') <> 'array' then
        raise exception 'Session preferences must be an array'
          using errcode = '22023';
      end if;

      select coalesce(array_agg(pref_id), '{}'::uuid[])
      into v_preference_ids
      from (
        select value::uuid as pref_id
        from jsonb_array_elements_text(v_session -> 'preference_ids')
      ) pref;

      select count(distinct pref_id)::integer
      into v_preference_count
      from unnest(v_preference_ids) pref_id;

      if v_preference_count <> cardinality(v_preference_ids) then
        raise exception 'Session preference selection contains duplicates'
          using errcode = '22023';
      end if;

      if (
        select count(*)::integer
        from public.session_preferences sp
        where sp.id = any(v_preference_ids)
          and sp.active
      ) <> cardinality(v_preference_ids) then
        raise exception 'Selected session preference is no longer available'
          using errcode = '22023';
      end if;

      if exists (
        select 1
        from public.session_preference_conflicts c
        where c.preference_id = any(v_preference_ids)
          and c.conflicting_preference_id = any(v_preference_ids)
      ) then
        raise exception 'Selected session preferences conflict'
          using errcode = '22023';
      end if;

      insert into public.booking_session_preferences (
        booking_session_id,
        preference_id,
        preference_label_snapshot,
        preference_category_snapshot
      )
      select
        v_session_id,
        sp.id,
        sp.label,
        sp.category
      from public.session_preferences sp
      where sp.id = any(v_preference_ids);
    end if;
  end loop;

  foreach v_enhancement_id in array v_enhancement_ids
  loop
    select e.*
    into v_enhancement
    from public.enhancements e
    where e.id = v_enhancement_id
      and e.active;

    insert into public.booking_enhancements (
      booking_id,
      enhancement_id,
      enhancement_name_snapshot,
      quantity,
      unit_price_gbp,
      duration_minutes_snapshot
    )
    values (
      v_booking_id,
      v_enhancement.id,
      v_enhancement.name,
      1,
      v_enhancement.price_gbp,
      0
    );
  end loop;

  insert into public.booking_payments (
    booking_id,
    method,
    status,
    amount_gbp,
    payment_reference,
    paid_at
  )
  values (
    v_booking_id,
    case when v_payment_status = 'paid' then 'bank_transfer' else p_payment_method end,
    v_payment_status,
    v_to_pay,
    v_payment_reference,
    case when v_payment_status = 'paid' then v_now end
  );

  insert into public.event_outbox (
    event_type,
    aggregate_type,
    aggregate_id,
    source_command_id,
    deduplication_key,
    payload
  )
  values (
    'booking.created',
    'booking',
    v_booking_id,
    v_command_id,
    'booking.created:' || v_booking_id::text,
    jsonb_build_object(
      'booking_id', v_booking_id,
      'booking_reference', v_booking_reference,
      'client_id', v_client.id,
      'booking_status', v_booking_status,
      'payment_status', v_payment_status,
      'date', v_hold.date,
      'start_minutes', v_hold.start_minutes,
      'total_gbp', v_quote.total_gbp,
      'gift_voucher_id', v_gift.id,
      'gift_covered_gbp', v_gift_covered,
      'to_pay_gbp', v_to_pay
    )
  )
  returning id into v_event_id;

  if v_gift.id is not null then
    perform public.gift_booking_messages(v_event_id, v_booking_id, v_gift, v_to_pay);
  end if;

  update public.command_requests cr
  set
    status = 'succeeded',
    result_reference = v_booking_id::text,
    completed_at = v_now
  where cr.id = v_command_id;

  return query
  select
    v_booking_id,
    v_booking_reference,
    v_booking_status,
    v_payment_status,
    v_to_pay::numeric(10,2),
    v_payment_reference,
    v_address.id;
end;
$function$;

-- admin_create_booking: copied from 20261231100000_admin_over_holds.sql; the quote is now given the day and time.
CREATE OR REPLACE FUNCTION public.admin_create_booking(p_request jsonb, p_request_id uuid)
 RETURNS TABLE(booking_id uuid, booking_reference text, booking_status text, payment_status text, total_gbp numeric)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_scope text := 'admin-booking:' || auth.uid()::text; v_fingerprint text;
  v_command public.command_requests%rowtype; v_client public.clients%rowtype; v_address public.client_addresses%rowtype;
  v_date date; v_start integer; v_area_id uuid; v_sessions jsonb; v_enhancement_ids uuid[];
  v_quote record; v_now timestamptz; v_booking_id uuid := gen_random_uuid(); v_reference text;
  v_payment text; v_payment_method text; v_payment_status text; v_note text;
  v_session jsonb; v_session_id uuid; v_position integer:=0; v_service_id uuid; v_duration integer;
  v_service_name text; v_price numeric(10,2); v_recipient text; v_preferences uuid[]; v_enhancement public.enhancements%rowtype;
  v_any boolean := false; v_today date; v_past boolean := false; v_started boolean; v_paid_at timestamptz;
begin
  if auth.uid() is null or coalesce((auth.jwt()->>'is_anonymous')::boolean,false) or not public.is_booking_admin() then
    raise exception 'Admin authorization required' using errcode='42501';
  end if;
  if p_request_id is null or p_request is null or jsonb_typeof(p_request)<>'object' or octet_length(p_request::text)>32000 then
    raise exception 'Booking details and request key are required' using errcode='22023';
  end if;
  if exists(select 1 from jsonb_object_keys(p_request) k where k not in
    ('client_id','saved_address_id','address','service_area_id','sessions','enhancement_ids','date','start_minutes','payment_arrangement','note','any_time','past')) then
    raise exception 'Unsupported booking fields' using errcode='22023';
  end if;
  -- "Any time": the Admin chose a time the app would not normally offer (see the time check below).
  if p_request ? 'any_time' then
    if jsonb_typeof(p_request->'any_time') is distinct from 'boolean' then raise exception 'Unsupported booking fields' using errcode='22023'; end if;
    v_any:=(p_request->>'any_time')::boolean;
  end if;
  -- "Past": the Admin is recording an appointment that has already happened (see the time check below).
  if p_request ? 'past' then
    if jsonb_typeof(p_request->'past') is distinct from 'boolean' then raise exception 'Unsupported booking fields' using errcode='22023'; end if;
    v_past:=(p_request->>'past')::boolean;
    if v_past and v_any then raise exception 'Unsupported booking fields' using errcode='22023'; end if;
  end if;
  v_fingerprint:=md5(p_request::text);
  perform pg_advisory_xact_lock(hashtext(v_scope || ':' || p_request_id::text));
  select * into v_command from public.command_requests c where c.scope=v_scope and c.idempotency_key=p_request_id::text for update;
  if found then
    if v_command.request_fingerprint is distinct from v_fingerprint then raise exception 'Request key reused' using errcode='22023'; end if;
    if v_command.status='succeeded' then
      return query select b.id,b.booking_reference,b.booking_status,p.status,b.total_gbp from public.bookings b
        join public.booking_payments p on p.booking_id=b.id where b.id=v_command.result_reference::uuid;
      return;
    end if;
    raise exception 'Command in progress' using errcode='PT409';
  end if;
  v_date := (p_request->>'date')::date; v_start := (p_request->>'start_minutes')::integer;
  if v_date is null or v_start is null or v_start not between 0 and 1439 or mod(v_start,30)<>0 then
    raise exception 'Booking date and a 30-minute start boundary are required' using errcode='22023';
  end if;
  -- Every supported booking/hold/payment writer takes this date namespace.
  perform pg_advisory_xact_lock(42420,hashtext(v_date::text));
  v_now:=clock_timestamp();
  select * into v_client from public.clients c where c.id=(p_request->>'client_id')::uuid for share;
  if not found then raise exception 'Client unavailable' using errcode='22023'; end if;
  if nullif(p_request->>'saved_address_id','') is not null then
    if p_request->'address' is not null and p_request->'address'<>'null'::jsonb then
      raise exception 'Choose a saved address or a one-off address' using errcode='22023';
    end if;
    select * into v_address from public.client_addresses a where a.id=(p_request->>'saved_address_id')::uuid and a.client_id=v_client.id for share;
    if not found then raise exception 'Address does not belong to this client' using errcode='22023'; end if;
  else
    if jsonb_typeof(p_request->'address') is distinct from 'object' then raise exception 'Booking address is required' using errcode='22023'; end if;
    v_address.entry_instructions:=nullif(btrim(p_request->'address'->>'entry_instructions'),'');
    if p_request->'address' ? 'address' then
      -- The address as one text, tidied (line breaks become commas). The old parts are left empty.
      v_address.address:=public.clean_address(p_request->'address'->>'address');
      if v_address.address is null then raise exception 'Address is required' using errcode='22023'; end if;
      if length(v_address.address)>400 then raise exception 'That address is too long' using errcode='22023'; end if;
    else
      v_address.address_line_1:=nullif(btrim(p_request->'address'->>'address_line_1'),'');
      v_address.address_line_2:=nullif(btrim(p_request->'address'->>'address_line_2'),'');
      v_address.city:=nullif(btrim(p_request->'address'->>'city'),'');
      v_address.postcode:=upper(nullif(btrim(p_request->'address'->>'postcode'),''));
      if v_address.address_line_1 is null or v_address.city is null or v_address.postcode is null then
        raise exception 'Address, city and postcode are required' using errcode='22023';
      end if;
      v_address.address:=public.clean_address(concat_ws(', ',v_address.address_line_1,v_address.address_line_2,v_address.city,v_address.postcode));
    end if;
  end if;
  v_area_id:=(p_request->>'service_area_id')::uuid; v_sessions:=p_request->'sessions';
  if p_request ? 'enhancement_ids' and jsonb_typeof(p_request->'enhancement_ids')<>'array' then
    raise exception 'Enhancements must be an array' using errcode='22023';
  end if;
  select coalesce(array_agg(e::uuid),'{}'::uuid[]) into v_enhancement_ids from jsonb_array_elements_text(coalesce(p_request->'enhancement_ids','[]'::jsonb)) e;
  if cardinality(v_enhancement_ids)>50 then raise exception 'Too many enhancements' using errcode='22023'; end if;
  -- Prevent catalogue edits between the authoritative quote and the snapshots.
  -- Lock selected rows in deterministic table/id order before reading prices.
  perform 1 from public.service_areas a where a.id=v_area_id for share;
  if jsonb_typeof(v_sessions) is distinct from 'array' then raise exception 'Booking sessions must be an array' using errcode='22023'; end if;
  perform 1 from public.services s where s.id in(select (j->>'service_id')::uuid from jsonb_array_elements(v_sessions) j) order by s.id for share;
  perform 1 from public.service_duration_prices d where d.service_id in(select (j->>'service_id')::uuid from jsonb_array_elements(v_sessions) j) order by d.service_id,d.duration_minutes for share;
  perform 1 from public.enhancements e where e.id=any(v_enhancement_ids) order by e.id for share;
  select * into v_quote from public.admin_quote_booking(v_area_id,v_sessions,v_enhancement_ids,v_client.id,v_date,v_start);
  if v_past then
    -- Recording what has already happened, on purpose (a time that has begun is refused without "past", exactly as before):
    -- working hours, the usual gap and blocked time do not apply. A double booking is still refused.
    v_today:=(v_now at time zone 'Europe/London')::date;
    v_started:=(v_date+make_interval(mins=>v_start)) at time zone 'Europe/London'<=v_now;
    if not v_started then raise exception 'That time has not happened yet. Turn off "It has already happened" to book it.' using errcode='22023'; end if;
    if v_date<v_today-365 then raise exception 'Choose a date within the last 365 days' using errcode='22023'; end if;
    if v_start+v_quote.treatment_duration_minutes>1440 then raise exception 'That appointment would run past midnight. Choose an earlier time.' using errcode='22023'; end if;
    if public.admin_booking_clash(v_date,v_start,v_quote.treatment_duration_minutes) then
      raise exception 'That time overlaps another appointment, so it cannot be recorded. Choose another time.' using errcode='PT409';
    end if;
  elsif v_any then
    -- The usual run of appointments, the gap between them and working hours are set aside on purpose. A double booking is not.
    v_today:=(v_now at time zone 'Europe/London')::date;
    if v_date<v_today or v_date>v_today+365 then raise exception 'Choose a date within the next 365 days' using errcode='22023'; end if;
    if v_start+v_quote.treatment_duration_minutes>1440 then raise exception 'That appointment would run past midnight. Choose an earlier time.' using errcode='22023'; end if;
    if (v_date+make_interval(mins=>v_start)) at time zone 'Europe/London'<=v_now then raise exception 'That time is in the past. Choose another time.' using errcode='PT409'; end if;
    -- A time a client is holding on the booking page does not count: the Admin always comes first (their hold is let go below).
    if public.admin_booking_clash(v_date,v_start,v_quote.treatment_duration_minutes) then
      raise exception 'That time overlaps another appointment, so it is not available. Choose another time.' using errcode='PT409';
    end if;
  elsif not exists(select 1 from public.admin_booking_availability(v_date,v_quote.treatment_duration_minutes) a where a.start_minutes=v_start) then
    raise exception 'This time is no longer available. Choose another time.' using errcode='PT409';
  end if;
  v_payment:=p_request->>'payment_arrangement';
  -- (The usual times above already leave out what clients are holding: admin_booking_availability.)
  if v_payment is null or v_payment not in ('bank_pending','bank_received','cash_appointment','cash_received') then
    raise exception 'Choose a payment arrangement' using errcode='22023';
  end if;
  v_payment_method:=case when v_payment in ('bank_pending','bank_received') then 'bank_transfer' else 'cash' end;
  v_payment_status:=case v_payment when 'bank_pending' then 'awaiting_transfer' when 'cash_appointment' then 'approved' else 'paid' end;
  v_note:=nullif(btrim(p_request->>'note'),'');
  if length(v_note)>4000 then raise exception 'Appointment note is too long' using errcode='22023'; end if;
  v_reference:='VDM-' || to_char(v_now at time zone 'UTC','YYYYMMDDHH24MISS') || '-' || upper(substr(replace(v_booking_id::text,'-',''),1,8));
  insert into public.bookings(id,booking_reference,client_id,saved_address_id,service_area_id,date,start_minutes,treatment_duration_minutes,
    travel_buffer_minutes,booking_status,source_channel,created_by_actor_type,created_by_actor_id,
    address_line_1_snapshot,address_line_2_snapshot,city_snapshot,postcode_snapshot,address_snapshot,entry_instructions_snapshot,service_area_name_snapshot,
    service_subtotal_gbp,enhancements_total_gbp,travel_fee_gbp,congestion_fee_gbp,total_gbp,booking_email_snapshot,payment_reservation_expires_at,client_note)
  values(v_booking_id,v_reference,v_client.id,v_address.id,v_area_id,v_date,v_start,v_quote.treatment_duration_minutes,60,'confirmed','admin','admin',auth.uid()::text,
    v_address.address_line_1,v_address.address_line_2,v_address.city,v_address.postcode,v_address.address,v_address.entry_instructions,v_quote.service_area_name,
    v_quote.service_subtotal_gbp,v_quote.enhancements_total_gbp,v_quote.travel_fee_gbp,v_quote.congestion_fee_gbp,v_quote.total_gbp,v_client.email,null,v_note);
  for v_session in select value from jsonb_array_elements(v_sessions) loop
    v_position:=v_position+1; v_service_id:=(v_session->>'service_id')::uuid; v_duration:=(v_session->>'duration_minutes')::integer;
    v_recipient:=nullif(btrim(v_session->>'recipient_name'),'');
    if v_recipient is null or length(v_recipient)>120 then raise exception 'Each session needs a recipient name of at most 120 characters' using errcode='22023'; end if;
    select s.name,d.price_gbp into v_service_name,v_price from public.services s join public.service_duration_prices d on d.service_id=s.id
      where s.id=v_service_id and d.duration_minutes=v_duration and s.active and d.active;
    insert into public.booking_sessions(booking_id,position,service_id,duration_minutes,service_name_snapshot,unit_price_gbp,recipient_name)
      values(v_booking_id,v_position,v_service_id,v_duration,v_service_name,v_price,v_recipient) returning id into v_session_id;
    if v_session ? 'preference_ids' and jsonb_typeof(v_session->'preference_ids')<>'array' then
      raise exception 'Session preferences must be an array' using errcode='22023';
    end if;
    select coalesce(array_agg(p::uuid),'{}'::uuid[]) into v_preferences from jsonb_array_elements_text(coalesce(v_session->'preference_ids','[]'::jsonb)) p;
    if cardinality(v_preferences)>50 or cardinality(v_preferences)<>(select count(distinct p) from unnest(v_preferences) p) then
      raise exception 'Session preference selection contains duplicates or too many entries' using errcode='22023';
    end if;
    perform 1 from public.session_preferences p where p.id=any(v_preferences) order by p.id for share;
    if (select count(*) from public.session_preferences p where p.id=any(v_preferences) and p.active)<>cardinality(v_preferences) then
      raise exception 'Selected session preference is no longer available' using errcode='22023';
    end if;
    if exists(select 1 from public.session_preference_conflicts c where c.preference_id=any(v_preferences) and c.conflicting_preference_id=any(v_preferences)) then
      raise exception 'Selected session preferences conflict' using errcode='22023';
    end if;
    insert into public.booking_session_preferences(booking_session_id,preference_id,preference_label_snapshot,preference_category_snapshot)
      select v_session_id,p.id,p.label,p.category from public.session_preferences p where p.id=any(v_preferences);
  end loop;
  for v_enhancement in select e.* from public.enhancements e where e.id=any(v_enhancement_ids) loop
    insert into public.booking_enhancements(booking_id,enhancement_id,enhancement_name_snapshot,quantity,unit_price_gbp,duration_minutes_snapshot)
      values(v_booking_id,v_enhancement.id,v_enhancement.name,1,v_enhancement.price_gbp,0);
  end loop;
  v_now:=clock_timestamp();
  -- Something that has already happened was paid for at the time, as far as anyone knows, so a paid one is dated the day of the appointment (never
  -- later than now) and a receipt for it reads right. The Admin's check of it is dated now, which is when she recorded it.
  v_paid_at:=case when v_past then least(v_now,(v_date+make_interval(mins=>v_start)) at time zone 'Europe/London') else v_now end;
  insert into public.booking_payments(booking_id,method,status,amount_gbp,payment_reference,paid_at,verified_at,verified_by)
    values(v_booking_id,v_payment_method,v_payment_status,v_quote.total_gbp,v_reference,
      case when v_payment_status='paid' then v_paid_at end,case when v_payment='bank_received' then v_now end,case when v_payment='bank_received' then auth.uid() end);
  insert into public.command_requests(scope,idempotency_key,source_channel,actor_type,actor_id,command_type,request_fingerprint,status,result_reference,completed_at)
    values(v_scope,p_request_id::text,'admin','admin',auth.uid()::text,'admin_create_booking',v_fingerprint,'succeeded',v_booking_id::text,v_now) returning * into v_command;
  -- A client holding a time this appointment overlaps is let go now; they are told when they press Reserve.
  perform public.release_overtaken_holds(v_date,v_now);
  insert into public.event_outbox(event_type,aggregate_type,aggregate_id,source_command_id,deduplication_key,payload)
    values('booking.created','booking',v_booking_id,v_command.id,'booking.created:' || v_booking_id::text,
      jsonb_build_object('booking_id',v_booking_id,'booking_reference',v_reference,'client_id',v_client.id,'booking_status','confirmed',
        'payment_status',v_payment_status,'date',v_date,'start_minutes',v_start,'total_gbp',v_quote.total_gbp,'actor_id',auth.uid())
        || case when v_past then jsonb_build_object('past',true) else '{}'::jsonb end);
  -- Recorded as paid, it is a visit that happened and was paid for: completed straight away, through the one step the status guard allows
  -- (confirmed to completed), so the history shows both. Unpaid, it stays confirmed for the Admin to finish. No email goes either way.
  if v_past and v_payment_status='paid' then
    update public.bookings set booking_status='completed' where id=v_booking_id;
    perform public.admin_lifecycle_event('booking.completed',v_command.id,v_booking_id,'{}'::jsonb);
  end if;
  return query select v_booking_id,v_reference,(case when v_past and v_payment_status='paid' then 'completed' else 'confirmed' end)::text,v_payment_status,v_quote.total_gbp::numeric(10,2);
end; $function$;

-- ---------------------------------------------------------------------------------------------
-- 5. A booking moved (or changed) to outside the charging hours loses its charge
-- ---------------------------------------------------------------------------------------------
-- Whoever moves it (the client, their AI assistant, Vadim, Edit booking), once the change is saved the booking is looked at again. If its
-- new time is outside the hours, the congestion charge comes off, with the money rules of "Remove travel fee": not paid yet, the client
-- pays less; paid, it first comes off any extra still to pay and the rest is a refund to send. A receipt already made is corrected. A move
-- into the charging hours keeps the price the client agreed to (nothing is added on).
-- Left alone: a booking a gift voucher paid the charge for, one where the client says they sent an extra that Vadim has not checked yet,
-- and one with nothing left to pay without it. The booking's History shows "Congestion charge removed".
-- It runs when the change is saved (a deferred trigger), so it always sees the booking and its payment as they finally are.
create or replace function public.congestion_drop_if_free(p_booking_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  b public.bookings%rowtype;
  p public.booking_payments%rowtype;
  g public.gift_vouchers%rowtype;
  v_fee numeric(10,2);
  v_total numeric(10,2);
  v_gift numeric(10,2);
  v_balance numeric(10,2);
  v_from_balance numeric(10,2) := 0;
  v_refund numeric(10,2) := 0;
  v_amount numeric(10,2);
begin
  select * into b from public.bookings where id = p_booking_id for update;
  if b.id is null or coalesce(b.congestion_fee_gbp, 0) <= 0
     or b.booking_status not in ('awaiting_transfer', 'awaiting_payment_verification', 'awaiting_cash_approval', 'confirmed')
     or public.congestion_charge_applies(b.date, b.start_minutes, b.treatment_duration_minutes) then
    return;
  end if;
  select * into p from public.booking_payments where booking_id = b.id for update;
  if b.balance_reported_at is not null and coalesce(b.balance_due_gbp, 0) > 0 then return; end if;
  if b.gift_voucher_id is not null then
    select * into g from public.gift_vouchers where id = b.gift_voucher_id;
    if g.id is not null and coalesce(g.travel_cover_gbp, 0) > b.travel_fee_gbp then return; end if;
  end if;
  v_fee := b.congestion_fee_gbp;
  v_total := b.total_gbp - v_fee;
  v_gift := coalesce(b.gift_covered_gbp, 0);
  v_balance := coalesce(b.balance_due_gbp, 0);
  if p.id is not null and p.status not in ('rejected', 'refunded') then
    if p.status = 'paid' then
      v_from_balance := least(v_balance, v_fee);
      v_balance := v_balance - v_from_balance;
      v_refund := v_fee - v_from_balance;
      v_amount := p.amount_gbp - v_refund;
    else
      v_amount := p.amount_gbp - v_fee;
    end if;
    if v_total - v_gift <= 0 or v_amount < 0 or (v_gift > 0 and v_amount + v_balance <= 0) then return; end if;
  elsif v_total <= 0 then
    return;
  end if;
  update public.bookings set congestion_fee_gbp = 0, total_gbp = v_total,
    refund_due_gbp = coalesce(refund_due_gbp, 0) + v_refund, balance_due_gbp = v_balance,
    balance_reported_at = case when v_balance = 0 then null else balance_reported_at end,
    late_fee_due_gbp = least(late_fee_due_gbp, v_total), late_fee_standard_gbp = least(late_fee_standard_gbp, v_total)
  where id = b.id;
  if v_amount is not null and p.amount_gbp is distinct from v_amount then
    update public.booking_payments set amount_gbp = v_amount where id = p.id;
  end if;
  begin
    perform public.extension_refresh_receipt(b.id);
  exception when others then
    raise warning 'Receipt for booking % not corrected: %', b.id, sqlerrm;
  end;
  -- A line in the booking's History (and Alerts). It sends nothing to anyone.
  insert into public.event_outbox(event_type, aggregate_type, aggregate_id, deduplication_key, payload, delivery_status, delivered_at)
  values ('booking.congestion_removed', 'booking', b.id,
    'congestion-removed:' || b.id::text || ':' || extract(epoch from clock_timestamp())::text,
    jsonb_build_object('actor_type', 'system', 'booking_id', b.id, 'congestion_fee_gbp', v_fee, 'total_gbp', v_total,
      'previous_total_gbp', b.total_gbp, 'amount_gbp', v_amount, 'refund_added_gbp', v_refund, 'balance_due_gbp', v_balance,
      'date', b.date, 'start_minutes', b.start_minutes),
    'delivered', clock_timestamp());
end;
$$;
revoke all on function public.congestion_drop_if_free(uuid) from public, anon, authenticated;

create or replace function public.congestion_after_move()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.congestion_drop_if_free(new.id);
  return null;
end;
$$;
revoke all on function public.congestion_after_move() from public, anon, authenticated;

drop trigger if exists bookings_congestion_after_move on public.bookings;
create constraint trigger bookings_congestion_after_move
  after update of date, start_minutes, treatment_duration_minutes on public.bookings
  deferrable initially deferred
  for each row
  when (new.congestion_fee_gbp > 0 and (old.date, old.start_minutes, old.treatment_duration_minutes)
        is distinct from (new.date, new.start_minutes, new.treatment_duration_minutes))
  execute function public.congestion_after_move();
