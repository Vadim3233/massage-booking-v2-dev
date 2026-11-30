-- VAD Massage Booking V2
-- The Admin always comes first: a time a client is holding on the booking page never stops the Admin (ADR-120, 30 Nov 2026).
--
-- Tapping a time on the booking page holds it for that browser for 20 minutes, so nobody else can take it while the client types their
-- details. Until now the Admin was stopped by those holds too: a held time showed as "overlaps another appointment", and every unusual
-- time that day was "paused while a client is booking". Vadim was blocked by his own test on the booking page.
--
-- Now, for the Admin only (New booking, the first booking of a repeat, a past appointment, Move, Edit booking):
--   * a held time counts as free, and the usual times are worked out as if nothing were held;
--   * nothing is paused while a client is booking;
--   * "Show all times" lists the held times apart ('held', with until when), so the screen can say so;
--   * once the Admin's change is saved, any hold it has overtaken (overlapping, or no longer one of the usual times) is let go. That
--     client is never double booked: when they press Reserve they read "Sorry, that time has just been taken. Please choose another;
--     your details are saved." (finalize_client_booking already checked the time again; nothing has been paid at that point).
-- Real appointments still block the Admin, exactly as before. The booking page, the client's own changes, the AI connector and
-- special-price offers are unchanged: they still count every hold.
--
-- Safe to run more than once.

-- ---------------------------------------------------------------------------------------------
-- 1. The usual times, worked out once, with or without the times clients are holding. The booking page (and every client step) counts
--    them, exactly as before; the Admin does not. The function everything already calls stays, and simply asks for "with holds".
-- ---------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.compute_booking_availability_core(p_date date, p_treatment_duration_minutes integer, p_now timestamp with time zone, p_travel_buffer_minutes integer, p_excluded_hold_id uuid, p_excluded_booking_id uuid, p_count_holds boolean)
 RETURNS TABLE(start_minutes integer)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_available boolean;
  v_working_start integer;
  v_working_end integer;
  v_start_mode text;
  v_fixed_start integer;
  v_chain_count integer;
  v_chain_start integer;
  v_chain_end integer;
  v_candidate integer;
  v_release integer;
  v_released boolean := false;
  v_schedule_mode text;
  v_first_end integer;
  v_item_starts integer[];
  v_item_ends integer[];
begin
  if p_date is null then
    raise exception 'Booking date is required' using errcode = '22023';
  end if;

  if (
    p_treatment_duration_minutes is null
    or p_treatment_duration_minutes < 60
    or p_treatment_duration_minutes > 1440
    or mod(p_treatment_duration_minutes, 30) <> 0
  ) then
    raise exception 'Treatment duration must be at least 60 minutes and use 30-minute increments'
      using errcode = '22023';
  end if;

  if p_travel_buffer_minutes is null or p_travel_buffer_minutes < 0 then
    raise exception 'Travel buffer must be zero or greater'
      using errcode = '22023';
  end if;

  select
    o.available,
    o.start_minutes,
    o.end_minutes,
    o.start_mode,
    o.fixed_start_minutes,
    o.anchor_release_minutes,
    o.schedule_mode
  into
    v_available,
    v_working_start,
    v_working_end,
    v_start_mode,
    v_fixed_start,
    v_release,
    v_schedule_mode
  from public.working_hours_overrides o
  where o.date = p_date;

  if not found then
    select
      w.available,
      w.start_minutes,
      w.end_minutes,
      w.start_mode,
      w.fixed_start_minutes,
      w.anchor_release_minutes,
      w.schedule_mode
    into
      v_available,
      v_working_start,
      v_working_end,
      v_start_mode,
      v_fixed_start,
      v_release,
      v_schedule_mode
    from public.working_hours w
    where w.weekday = extract(isodow from p_date)::smallint;
  end if;

  if not found or not v_available then
    return;
  end if;

  -- A first appointment that nobody has booked can be released the day before: from then on an empty day is offered as
  -- "any time in my hours". The release time is counted in London time, on the previous date.
  v_released := v_release is not null
    and p_now >= ((p_date - 1)::timestamp + make_interval(mins => v_release)) at time zone 'Europe/London';

  select
    count(*)::integer,
    min(chain.start_minutes)::integer,
    max(chain.end_minutes)::integer,
    min(chain.end_minutes)::integer,
    array_agg(chain.start_minutes order by chain.start_minutes, chain.end_minutes),
    array_agg(chain.end_minutes order by chain.start_minutes, chain.end_minutes)
  into
    v_chain_count,
    v_chain_start,
    v_chain_end,
    v_first_end,
    v_item_starts,
    v_item_ends
  from (
    select
      b.start_minutes,
      b.start_minutes + b.treatment_duration_minutes as end_minutes
    from public.bookings b
    where b.date = p_date
      and b.id is distinct from p_excluded_booking_id
      and b.booking_status in (
        'awaiting_transfer',
        'awaiting_payment_verification',
        'awaiting_cash_approval',
        'confirmed',
        'completed'
      )

    union all

    select
      h.start_minutes,
      h.start_minutes + h.treatment_duration_minutes as end_minutes
    from public.booking_holds h
    where h.date = p_date
      and h.status = 'active'
      and h.expires_at > p_now
      and h.id is distinct from p_excluded_hold_id
      -- Only the booking page counts the times clients are holding; the Admin's own times leave them out.
      and p_count_holds
  ) chain;

  if v_chain_count = 0 and v_start_mode = 'fixed' and not v_released then
    v_candidate := v_fixed_start;

    if (
      v_candidate is not null
      and v_candidate >= v_working_start
      and v_candidate + p_treatment_duration_minutes <= v_working_end
      and not exists (
        select 1
        from public.calendar_blocks cb
        where cb.date = p_date
          and v_candidate < cb.end_minutes
          and v_candidate + p_treatment_duration_minutes > cb.start_minutes
      )
    ) then
      start_minutes := v_candidate;
      return next;
    end if;

    return;
  end if;

  if v_chain_count = 0 then
    return query
    select candidate
    from generate_series(
      v_working_start,
      v_working_end - p_treatment_duration_minutes,
      30
    ) as candidate
    where not exists (
      select 1
      from public.calendar_blocks cb
      where cb.date = p_date
        and candidate < cb.end_minutes
        and candidate + p_treatment_duration_minutes > cb.start_minutes
    )
    order by candidate;

    return;
  end if;

  -- A flexible day, once it has appointments: every half-hour start that leaves room for the travel on both sides of every other
  -- appointment is offered, gaps between appointments included, instead of only the two ends of the day's run. Blocked time may
  -- not overlap the treatment, nor the travel into it from the appointment before it, nor (when it would be the day's first
  -- appointment) the travel on to the appointment after it. These are the same checks as at the two ends of a chain below, so a
  -- flexible day always offers everything a chain day would. A day with no appointments was handled above, so a first appointment
  -- (and its release time) still decides an empty flexible day.
  if v_schedule_mode = 'flexible' then
    return query
    select candidate
    from generate_series(
      v_working_start,
      v_working_end - p_treatment_duration_minutes,
      30
    ) as candidate
    where not exists (
      select 1
      from unnest(v_item_starts, v_item_ends) as item(s, e)
      where candidate < item.e + p_travel_buffer_minutes
        and candidate + p_treatment_duration_minutes + p_travel_buffer_minutes > item.s
    )
    and not exists (
      select 1
      from public.calendar_blocks cb
      where cb.date = p_date
        and (
          (candidate < cb.end_minutes and candidate + p_treatment_duration_minutes > cb.start_minutes)
          or (candidate >= v_first_end and candidate - p_travel_buffer_minutes < cb.end_minutes and candidate > cb.start_minutes)
          or (candidate < v_first_end and v_chain_start - p_travel_buffer_minutes < cb.end_minutes and v_chain_start > cb.start_minutes)
        )
    )
    order by candidate;

    return;
  end if;

  v_candidate :=
    v_chain_start - p_travel_buffer_minutes - p_treatment_duration_minutes;

  if (
    v_candidate >= v_working_start
    and v_candidate + p_treatment_duration_minutes <= v_working_end
    and not exists (
      select 1
      from public.calendar_blocks cb
      where cb.date = p_date
        and v_candidate < cb.end_minutes
        and v_chain_start > cb.start_minutes
    )
  ) then
    start_minutes := v_candidate;
    return next;
  end if;

  v_candidate := v_chain_end + p_travel_buffer_minutes;

  if (
    v_candidate >= v_working_start
    and v_candidate + p_treatment_duration_minutes <= v_working_end
    and not exists (
      select 1
      from public.calendar_blocks cb
      where cb.date = p_date
        and v_chain_end < cb.end_minutes
        and v_candidate + p_treatment_duration_minutes > cb.start_minutes
    )
  ) then
    start_minutes := v_candidate;
    return next;
  end if;
end;
$function$;
revoke all on function public.compute_booking_availability_core(date, integer, timestamptz, integer, uuid, uuid, boolean) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION public.compute_booking_availability(p_date date, p_treatment_duration_minutes integer, p_now timestamp with time zone, p_travel_buffer_minutes integer, p_excluded_hold_id uuid, p_excluded_booking_id uuid)
 RETURNS TABLE(start_minutes integer)
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  select a.start_minutes from public.compute_booking_availability_core(
    p_date, p_treatment_duration_minutes, p_now, p_travel_buffer_minutes, p_excluded_hold_id, p_excluded_booking_id, true) a;
$function$;

-- ---------------------------------------------------------------------------------------------
-- 2. Two inside helpers for the Admin: does a time overlap a real appointment (holds are not counted), and letting go of the holds
--    an Admin change has overtaken.
-- ---------------------------------------------------------------------------------------------
create or replace function public.admin_booking_clash(p_date date, p_start integer, p_duration integer, p_exclude_booking_id uuid default null)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.bookings b
     where b.date = p_date
       and b.id is distinct from p_exclude_booking_id
       and b.booking_status in ('awaiting_transfer', 'awaiting_payment_verification', 'awaiting_cash_approval', 'confirmed', 'completed')
       and p_start < b.start_minutes + b.treatment_duration_minutes and b.start_minutes < p_start + p_duration);
$$;
revoke all on function public.admin_booking_clash(date, integer, integer, uuid) from public, anon, authenticated;

-- After the Admin books, moves or changes an appointment on a day, a client holding a time that day may no longer be able to have it:
-- it overlaps the appointment, or (on the booking page's rules) it is no longer one of the usual times, for example too close for the
-- travel. Their booking would be refused when they press Reserve anyway (finalize_client_booking checks again); letting the hold go
-- now frees the time for others sooner, and the client is told "that time has just been taken" with their details kept.
-- A hold from a special-price offer link is let go only when it overlaps an appointment (the offer's own rules decide the rest).
-- Letting one hold go can change which times are usual for another (a run of appointments), so it repeats until nothing changes.
-- The caller already holds the day's lock (42420, the date), as every booking and hold writer does.
create or replace function public.release_overtaken_holds(p_date date, p_now timestamptz)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_round integer := 0;
  v_count integer;
  v_total integer := 0;
begin
  if p_date is null then return 0; end if;
  loop
    v_round := v_round + 1;
    update public.booking_holds h
       set status = 'released', expires_at = least(h.expires_at, p_now)
     where h.date = p_date and h.status = 'active' and h.expires_at > p_now
       and (
         public.admin_booking_clash(h.date, h.start_minutes, h.treatment_duration_minutes)
         or (h.slot_offer_id is null and not exists (
               select 1 from public.compute_booking_availability_core(h.date, h.treatment_duration_minutes, p_now, h.travel_buffer_minutes, h.id, null, true) a
                where a.start_minutes = h.start_minutes))
       );
    get diagnostics v_count = row_count;
    v_total := v_total + v_count;
    exit when v_count = 0 or v_round >= 10;
  end loop;
  return v_total;
end;
$$;
revoke all on function public.release_overtaken_holds(date, timestamptz) from public, anon, authenticated;

-- ---------------------------------------------------------------------------------------------
-- 3. The Admin's usual times leave out the times clients are holding.
-- ---------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_booking_availability(p_date date, p_treatment_duration_minutes integer, p_exclude_booking_id uuid DEFAULT NULL::uuid)
 RETURNS TABLE(start_minutes integer)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_now timestamptz := clock_timestamp(); v_today date;
begin
  if auth.uid() is null or coalesce((auth.jwt()->>'is_anonymous')::boolean,false) or not public.is_booking_admin() then
    raise exception 'Admin authorization required' using errcode='42501';
  end if;
  v_today := (v_now at time zone 'Europe/London')::date;
  if p_date is null or p_date<v_today or p_date>v_today+365 then
    raise exception 'Choose a date within the next 365 days' using errcode='22023';
  end if;
  if p_treatment_duration_minutes is null or p_treatment_duration_minutes not between 60 and 240 or mod(p_treatment_duration_minutes,30)<>0 then
    raise exception 'Booking duration is invalid' using errcode='22023';
  end if;
  return query select a.start_minutes from public.compute_booking_availability_core(p_date,p_treatment_duration_minutes,v_now,60,null,p_exclude_booking_id,false) a
    where (p_date + make_interval(mins=>a.start_minutes)) at time zone 'Europe/London' > v_now
    order by a.start_minutes;
end; $function$;

-- ---------------------------------------------------------------------------------------------
-- 4. "Show all times": a time is greyed only when it overlaps a real appointment. Held times are listed apart ('held').
-- ---------------------------------------------------------------------------------------------
create or replace function public.admin_booking_times(p_date date, p_treatment_duration_minutes integer, p_exclude_booking_id uuid default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_now timestamptz := clock_timestamp();
  v_today date;
  v_open boolean;
  v_from integer;
  v_to integer;
  v_usual integer[];
begin
  if auth.uid() is null or coalesce((auth.jwt()->>'is_anonymous')::boolean, false) or not public.is_booking_admin() then
    raise exception 'Admin authorization required' using errcode = '42501';
  end if;
  v_today := (v_now at time zone 'Europe/London')::date;
  if p_date is null or p_date < v_today or p_date > v_today + 365 then
    raise exception 'Choose a date within the next 365 days' using errcode = '22023';
  end if;
  if p_treatment_duration_minutes is null or p_treatment_duration_minutes not between 60 and 240 or mod(p_treatment_duration_minutes, 30) <> 0 then
    raise exception 'Booking duration is invalid' using errcode = '22023';
  end if;
  select o.available, o.start_minutes, o.end_minutes into v_open, v_from, v_to from public.working_hours_overrides o where o.date = p_date;
  if not found then
    select w.available, w.start_minutes, w.end_minutes into v_open, v_from, v_to from public.working_hours w where w.weekday = extract(isodow from p_date)::smallint;
  end if;
  v_usual := array(select a.start_minutes from public.compute_booking_availability_core(p_date, p_treatment_duration_minutes, v_now, 60, null, p_exclude_booking_id, false) a);
  return jsonb_build_object(
    'working', jsonb_build_object('open', coalesce(v_open, false), 'start', v_from, 'end', v_to),
    'buffer_minutes', 60,
    -- Nothing is paused any more. Kept, always false, for a page loaded before this change.
    'client_booking', false,
    -- Times clients have open on the booking page right now, and until when: shown to the Admin as a note, never as a clash.
    'held', coalesce((
      select jsonb_agg(jsonb_build_object('start', h.start_minutes, 'end', h.start_minutes + h.treatment_duration_minutes,
               'until', h.expires_at) order by h.start_minutes)
      from public.booking_holds h where h.date = p_date and h.status = 'active' and h.expires_at > v_now), '[]'::jsonb),
    'booked', coalesce((
      select jsonb_agg(jsonb_build_object('start', x.start_minutes, 'end', x.end_minutes, 'label', x.label, 'kind', x.kind) order by x.start_minutes, x.end_minutes)
      from (
        select b.start_minutes, b.start_minutes + b.treatment_duration_minutes as end_minutes,
               nullif(btrim(concat_ws(' ', c.first_name, c.last_name)), '') as label, 'booking'::text as kind
          from public.bookings b join public.clients c on c.id = b.client_id
         where b.date = p_date and b.id is distinct from p_exclude_booking_id and b.booking_status in ('awaiting_transfer', 'awaiting_payment_verification', 'awaiting_cash_approval', 'confirmed', 'completed')
      ) x), '[]'::jsonb),
    'blocks', coalesce((
      select jsonb_agg(jsonb_build_object('start', cb.start_minutes, 'end', cb.end_minutes, 'title', coalesce(nullif(btrim(cb.title), ''), 'Blocked time'), 'series', cb.series_id is not null) order by cb.start_minutes, cb.end_minutes)
      from public.calendar_blocks cb where cb.date = p_date), '[]'::jsonb),
    'slots', coalesce((
      select jsonb_agg(jsonb_build_object('start', s.start_minutes, 'usual', s.start_minutes = any(v_usual),
               'clash', public.admin_booking_clash(p_date, s.start_minutes, p_treatment_duration_minutes, p_exclude_booking_id)) order by s.start_minutes)
      from (select g as start_minutes from generate_series(360, 1440 - p_treatment_duration_minutes, 30) g
            union
            select u from unnest(v_usual) u) s
      where (p_date + make_interval(mins => s.start_minutes)) at time zone 'Europe/London' > v_now), '[]'::jsonb));
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- 5. Recording a past appointment: the same, holds are not counted.
-- ---------------------------------------------------------------------------------------------
create or replace function public.admin_past_booking_times(p_date date, p_treatment_duration_minutes integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_now timestamptz := clock_timestamp();
  v_today date;
  v_open boolean;
  v_from integer;
  v_to integer;
begin
  if auth.uid() is null or coalesce((auth.jwt()->>'is_anonymous')::boolean, false) or not public.is_booking_admin() then
    raise exception 'Admin authorization required' using errcode = '42501';
  end if;
  v_today := (v_now at time zone 'Europe/London')::date;
  if p_date is null or p_date < v_today - 365 or p_date > v_today then
    raise exception 'Choose a date within the last 365 days' using errcode = '22023';
  end if;
  if p_treatment_duration_minutes is null or p_treatment_duration_minutes not between 60 and 240 or mod(p_treatment_duration_minutes, 30) <> 0 then
    raise exception 'Booking duration is invalid' using errcode = '22023';
  end if;
  select o.available, o.start_minutes, o.end_minutes into v_open, v_from, v_to from public.working_hours_overrides o where o.date = p_date;
  if not found then
    select w.available, w.start_minutes, w.end_minutes into v_open, v_from, v_to from public.working_hours w where w.weekday = extract(isodow from p_date)::smallint;
  end if;
  return jsonb_build_object(
    'working', jsonb_build_object('open', coalesce(v_open, false), 'start', v_from, 'end', v_to),
    'buffer_minutes', 60,
    'client_booking', false,
    'booked', coalesce((
      select jsonb_agg(jsonb_build_object('start', x.start_minutes, 'end', x.end_minutes, 'label', x.label, 'kind', x.kind) order by x.start_minutes, x.end_minutes)
      from (
        select b.start_minutes, b.start_minutes + b.treatment_duration_minutes as end_minutes,
               nullif(btrim(concat_ws(' ', c.first_name, c.last_name)), '') as label, 'booking'::text as kind
          from public.bookings b join public.clients c on c.id = b.client_id
         where b.date = p_date and b.booking_status in ('awaiting_transfer', 'awaiting_payment_verification', 'awaiting_cash_approval', 'confirmed', 'completed')
      ) x), '[]'::jsonb),
    'blocks', coalesce((
      select jsonb_agg(jsonb_build_object('start', cb.start_minutes, 'end', cb.end_minutes, 'title', coalesce(nullif(btrim(cb.title), ''), 'Blocked time'), 'series', cb.series_id is not null) order by cb.start_minutes, cb.end_minutes)
      from public.calendar_blocks cb where cb.date = p_date), '[]'::jsonb),
    'slots', coalesce((
      select jsonb_agg(jsonb_build_object('start', s.start_minutes, 'usual', false,
               'clash', public.admin_booking_clash(p_date, s.start_minutes, p_treatment_duration_minutes)) order by s.start_minutes)
      from (select g as start_minutes from generate_series(360, 1440 - p_treatment_duration_minutes, 30) g) s
      where (p_date + make_interval(mins => s.start_minutes)) at time zone 'Europe/London' <= v_now), '[]'::jsonb));
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- 6. A new booking (and the first of a repeat, which is made through this): as 20261122100000_no_travel_fee.sql, except that a time a
--    client is holding never stops the Admin, and their hold is let go once the booking is made.
-- ---------------------------------------------------------------------------------------------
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
  select * into v_quote from public.admin_quote_booking(v_area_id,v_sessions,v_enhancement_ids,v_client.id);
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
  -- A client holding a time this appointment has taken (or made impossible) is let go now; they are told when they press Reserve.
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
-- 7. Moving a booking: as 20261114100000_admin_reschedule_any_time.sql, holds never stop the Admin.
-- ---------------------------------------------------------------------------------------------
create or replace function public.admin_reschedule_booking(
  p_booking_id uuid, p_request_id uuid, p_booking_updated_at timestamptz,
  p_new_date date, p_new_start_minutes integer, p_initiated_by text, p_any_time boolean default false
) returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  b public.bookings%rowtype;
  v_date date;
  v_now timestamptz := clock_timestamp();
  v_today date := (clock_timestamp() at time zone 'Europe/London')::date;
  v_fingerprint text;
  v_existing uuid;
  v_command uuid;
  v_fee numeric(10,2);
begin
  v_fingerprint := md5(concat_ws('|', 'admin_reschedule_booking', p_booking_id::text, extract(epoch from p_booking_updated_at)::text,
    coalesce(p_new_date::text, ''), coalesce(p_new_start_minutes::text, ''), coalesce(p_initiated_by, ''),
    -- Only "any time" adds to it (a missing part is skipped), so a request made without it is fingerprinted exactly as before.
    case when p_any_time is true then 'any_time' end));
  v_existing := public.admin_begin_command(p_request_id, v_fingerprint);
  if v_existing is not null then return v_existing; end if;
  if p_booking_id is null or p_booking_updated_at is null or p_new_date is null or p_new_start_minutes is null then
    raise exception 'Missing command arguments' using errcode = '22023';
  end if;
  if p_initiated_by is null or p_initiated_by not in ('client', 'admin') then
    raise exception 'Say who asked for the change' using errcode = '22023';
  end if;
  if p_new_date < v_today or p_new_date > v_today + 365 or p_new_start_minutes not between 0 and 1439 or mod(p_new_start_minutes, 30) <> 0 then
    raise exception 'Choose a date within the next 365 days and a 30-minute start' using errcode = '22023';
  end if;
  select date into v_date from public.bookings where id = p_booking_id;
  if not found then raise exception 'Booking unavailable' using errcode = 'P0002'; end if;
  -- Lock both days in a fixed order so two moves between the same days cannot deadlock.
  perform pg_advisory_xact_lock(42420, hashtext(least(v_date, p_new_date)::text));
  if p_new_date <> v_date then perform pg_advisory_xact_lock(42420, hashtext(greatest(v_date, p_new_date)::text)); end if;
  select * into b from public.bookings where id = p_booking_id for update;
  if b.id is null or b.date is distinct from v_date or b.updated_at is distinct from p_booking_updated_at
     or b.booking_status not in ('awaiting_transfer', 'awaiting_payment_verification', 'awaiting_cash_approval', 'confirmed') then
    raise exception 'Booking state changed' using errcode = 'PT409';
  end if;
  if p_any_time is true then
    -- The usual run of appointments, the gap between them, working hours, a day off and blocked time are set aside on purpose, as for a new
    -- booking with "any time". A double booking is not, nor a time that has begun, nor one that would run past midnight.
    if p_new_start_minutes + b.treatment_duration_minutes > 1440 then
      raise exception 'That appointment would run past midnight. Choose an earlier time.' using errcode = '22023';
    end if;
    if ((p_new_date + make_interval(mins => p_new_start_minutes)) at time zone 'Europe/London') <= v_now then
      raise exception 'That time is in the past. Choose another time.' using errcode = 'PT409';
    end if;
    -- The booking being moved does not count against itself.
    if public.admin_booking_clash(p_new_date, p_new_start_minutes, b.treatment_duration_minutes, b.id) then
      raise exception 'That time overlaps another appointment, so it is not available. Choose another time.' using errcode = 'PT409';
    end if;
    -- A time a client is holding on the booking page does not count: the Admin always comes first (their hold is let go below).
  elsif not exists (
    select 1 from public.compute_booking_availability_core(p_new_date, b.treatment_duration_minutes, v_now, b.travel_buffer_minutes, null, b.id, false) a
    where a.start_minutes = p_new_start_minutes
  ) or ((p_new_date + make_interval(mins => p_new_start_minutes)) at time zone 'Europe/London') <= v_now then
    raise exception 'This time is not available. Choose another time.' using errcode = 'PT409';
  end if;
  v_fee := public.change_fee_gbp(b, p_initiated_by, v_now);
  v_command := public.admin_finish_command('admin_reschedule_booking', p_request_id, v_fingerprint, b.id);
  perform public.apply_booking_reschedule(b, p_new_date, p_new_start_minutes, v_fee);
  perform public.release_overtaken_holds(p_new_date, v_now);
  perform public.admin_lifecycle_event('booking.rescheduled', v_command, b.id,
    jsonb_build_object('initiated_by', p_initiated_by, 'from_date', b.date, 'from_start_minutes', b.start_minutes,
      'to_date', p_new_date, 'to_start_minutes', p_new_start_minutes));
  return b.id;
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- 8. Editing a booking (people, lengths, time): as 20261204100000_edit_booking_services.sql, holds never stop the Admin.
-- ---------------------------------------------------------------------------------------------
create or replace function public.admin_edit_booking(
  p_booking_id uuid, p_request_id uuid, p_booking_updated_at timestamptz, p_sessions jsonb,
  p_new_date date default null, p_new_start_minutes integer default null, p_any_time boolean default false,
  p_notify_client boolean default true, p_lower_price boolean default false
) returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  b public.bookings%rowtype;
  p public.booking_payments%rowtype;
  v_now timestamptz := clock_timestamp();
  v_today date := (clock_timestamp() at time zone 'Europe/London')::date;
  v_fingerprint text;
  v_existing uuid;
  v_command uuid;
  v_event uuid;
  v_date date;
  v_target_date date;
  v_target_start integer;
  v_moved boolean;
  v_plan jsonb;
  v_minutes integer;
  v_before text;
begin
  v_fingerprint := md5(concat_ws('|', 'admin_edit_booking', p_booking_id::text, extract(epoch from p_booking_updated_at)::text,
    coalesce(p_sessions::text, ''), coalesce(p_new_date::text, ''), coalesce(p_new_start_minutes::text, ''),
    coalesce(p_any_time, false)::text, coalesce(p_notify_client, true)::text, coalesce(p_lower_price, false)::text));
  v_existing := public.admin_begin_command(p_request_id, v_fingerprint);
  if v_existing is not null then return v_existing; end if;
  if p_booking_id is null or p_booking_updated_at is null or (p_new_date is null) <> (p_new_start_minutes is null) then
    raise exception 'Missing command arguments' using errcode = '22023';
  end if;
  if p_new_date is not null and (p_new_date < v_today or p_new_date > v_today + 365 or p_new_start_minutes not between 0 and 1439 or mod(p_new_start_minutes, 30) <> 0) then
    raise exception 'Choose a date within the next 365 days and a 30-minute start' using errcode = '22023';
  end if;
  select date into v_date from public.bookings where id = p_booking_id;
  if not found then raise exception 'Booking unavailable' using errcode = 'P0002'; end if;
  -- Lock both days in a fixed order (as moving a booking does), then the booking, then its payment.
  v_target_date := coalesce(p_new_date, v_date);
  perform pg_advisory_xact_lock(42420, hashtext(least(v_date, v_target_date)::text));
  if v_target_date <> v_date then perform pg_advisory_xact_lock(42420, hashtext(greatest(v_date, v_target_date)::text)); end if;
  select * into b from public.bookings where id = p_booking_id for update;
  select * into p from public.booking_payments where booking_id = p_booking_id for update;
  if b.id is null or b.date is distinct from v_date or b.updated_at is distinct from p_booking_updated_at then
    raise exception 'Booking state changed' using errcode = 'PT409';
  end if;
  if b.booking_status not in ('awaiting_transfer', 'awaiting_payment_verification', 'awaiting_cash_approval', 'confirmed') then
    raise exception 'Only an appointment still to happen can be changed.' using errcode = '22023';
  end if;
  v_target_start := coalesce(p_new_start_minutes, b.start_minutes);
  v_moved := v_target_date <> b.date or v_target_start <> b.start_minutes;
  v_plan := public.booking_change_plan(b, p, p_sessions, p_lower_price, v_now);
  v_minutes := (v_plan->>'minutes')::integer;
  if not (v_plan->>'changed')::boolean and not v_moved and v_plan->>'total_gbp' = v_plan->>'previous_total_gbp' then
    raise exception 'Nothing has changed.' using errcode = '22023';
  end if;

  -- The time: a new one is checked as moving a booking checks it; the same one, made longer, must not run into anything.
  if v_moved then
    if ((v_target_date + make_interval(mins => v_target_start)) at time zone 'Europe/London') <= v_now then
      raise exception 'That time is in the past. Choose another time.' using errcode = 'PT409';
    end if;
    if p_any_time is true then
      if v_target_start + v_minutes > 1440 then
        raise exception 'That appointment would run past midnight. Choose an earlier time.' using errcode = '22023';
      end if;
      if public.admin_booking_clash(v_target_date, v_target_start, v_minutes, b.id) then
        raise exception 'That time overlaps another appointment, so it is not available. Choose another time.' using errcode = 'PT409';
      end if;
    elsif not exists (
      select 1 from public.compute_booking_availability_core(v_target_date, v_minutes, v_now, b.travel_buffer_minutes, null, b.id, false) a
      where a.start_minutes = v_target_start
    ) then
      raise exception 'This time is not available. Choose another time.' using errcode = 'PT409';
    end if;
  elsif v_minutes > b.treatment_duration_minutes then
    if b.start_minutes + v_minutes > 1440 then
      raise exception 'That appointment would run past midnight. Choose an earlier time.' using errcode = '22023';
    end if;
    if public.admin_booking_clash(b.date, b.start_minutes, v_minutes, b.id) then
      raise exception 'Made longer, it would run into another appointment. Choose another time as well.' using errcode = 'PT409';
    end if;
  end if;

  v_command := public.admin_finish_command('admin_edit_booking', p_request_id, v_fingerprint, b.id);
  v_before := coalesce(public.booking_people_sentence(b.id), b.treatment_duration_minutes || ' minutes');
  perform public.booking_apply_change(b, p, v_plan, v_target_date, v_target_start, v_now);
  perform public.release_overtaken_holds(v_target_date, v_now);
  perform public.admin_lifecycle_event('booking.services_changed', v_command, b.id, jsonb_build_object(
    'source', 'admin', 'from_date', b.date, 'from_start_minutes', b.start_minutes, 'to_date', v_target_date, 'to_start_minutes', v_target_start,
    'previous_sessions', v_before, 'previous_total_gbp', b.total_gbp, 'total_gbp', v_plan->'total_gbp', 'price_kept', v_plan->'price_kept',
    'balance_due_gbp', v_plan->'balance_due_gbp', 'notify_client', coalesce(p_notify_client, true)));
  select o.id into v_event from public.event_outbox o where o.deduplication_key = 'admin-lifecycle:' || v_command::text;
  perform public.booking_change_notify(v_event, b, v_before, v_plan, coalesce(p_notify_client, true), false);
  return b.id;
end;
$$;
