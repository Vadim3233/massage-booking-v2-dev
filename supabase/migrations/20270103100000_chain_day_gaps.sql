-- VAD Massage Booking V2
-- Chain days offer the gaps between appointments too (ADR-122, 11 Dec 2026).
--
-- Until now a Chain day only ever offered a time before the first appointment or after the last one. When a booking in the middle
-- was cancelled or moved, its time could never be booked again by a client (Sun 13 Dec, 14:00). Now a gap between two appointments is
-- offered as well, for every length that fits with travel on both sides, at the times snug against a neighbour: straight after the
-- travel from the appointment before, or ending straight before the travel to the appointment after. The two ends of the day, an empty
-- day, the first appointment and its release time, and Flexible days are unchanged.
--
-- Everything that offers usual times uses this one function: the booking page, holds and Reserve, a client moving their own booking,
-- the AI assistant and the Admin's usual times. Special-price offers use their own clash check and are unchanged. Its signature and grants are unchanged.
--
-- Safe to run more than once.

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
  -- flexible day always offers everything a chain day would (a chain day's gap times included: they are a stricter version of these). A day with no appointments was handled above, so a first appointment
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

  -- A chain day with a gap between two appointments (a cancellation, a move, or just how the day was booked): offer the times that
  -- sit snug against a neighbour, starting straight after the travel from the appointment before, or ending straight before the
  -- travel to the appointment after (owner's rule, 11 Dec 2026). Times in the middle of a gap are not offered, so what is left stays
  -- in one piece. Every length that fits is offered. The time must leave room for travel on both sides of every appointment, stay
  -- inside the working hours, and no blocked time may overlap the treatment or the travel on either side of it.
  return query
  select gap.candidate
  from (
    select item.e + p_travel_buffer_minutes as candidate
    from unnest(v_item_starts, v_item_ends) as item(s, e)
    union
    select item.s - p_travel_buffer_minutes - p_treatment_duration_minutes
    from unnest(v_item_starts, v_item_ends) as item(s, e)
  ) gap
  where gap.candidate > v_chain_start
    and gap.candidate + p_treatment_duration_minutes < v_chain_end
    and gap.candidate >= v_working_start
    and gap.candidate + p_treatment_duration_minutes <= v_working_end
    and not exists (
      select 1
      from unnest(v_item_starts, v_item_ends) as item(s, e)
      where gap.candidate < item.e + p_travel_buffer_minutes
        and gap.candidate + p_treatment_duration_minutes + p_travel_buffer_minutes > item.s
    )
    and not exists (
      select 1
      from public.calendar_blocks cb
      where cb.date = p_date
        and gap.candidate - p_travel_buffer_minutes < cb.end_minutes
        and gap.candidate + p_treatment_duration_minutes + p_travel_buffer_minutes > cb.start_minutes
    )
  order by gap.candidate;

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
