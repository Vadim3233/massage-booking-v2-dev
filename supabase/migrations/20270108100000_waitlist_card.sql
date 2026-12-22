-- Waitlist requests that cannot be missed (ADR-128): one that is waiting is red in Alerts and a card at the top of the calendar.
--
-- 1. alert_todo() also lists the people waiting for a time, until he offers one or closes the request, their time passes, or they book.
-- 2. The number on Alerts counts those, and no longer counts "joined the waitlist" once nobody is waiting on it.
-- 3. The alert (app, Telegram, email) is titled "Waitlist: <name> wants <day>" instead of "Someone joined the waitlist".
--
-- 4. Asking again for the same day puts a request that was offered a time, or whose person has booked since, back as waiting, with a new alert.
--
-- Needs 20270107100000_new_booking_card.sql. Safe to run again. Run it before the app goes live.
-- To undo: run admin_unread_notification_count and alert_todo again from that file (drop alert_todo first, and run its "revoke all" line after, or
-- anyone could read it), plan_waitlist_notifications from 20261130100000_visitors_and_wanted_times.sql, and join_waitlist from 20261018100000_waitlist.sql.
begin;

alter table public.waitlist_requests add column if not exists last_asked_at timestamptz;

-- Whether the person has made any booking since they (last) asked: the same client, email, or last ten digits of the phone. A repeat booking the app
-- adds by itself is not them booking.
create or replace function public.waitlist_booked_since(p_id uuid)
returns boolean language sql stable security definer set search_path to '' as $$
  select exists (select 1 from public.waitlist_requests w join public.bookings b on b.created_at > coalesce(w.last_asked_at, w.created_at)
      join public.clients c on c.id = b.client_id
    where w.id = p_id and b.booking_status not in ('cancelled', 'no_show') and b.series_id is null
      and (c.id = w.client_id or c.normalized_email = lower(btrim(w.contact_email))
        or (length(regexp_replace(w.contact_phone, '[^0-9]', '', 'g')) >= 10
          and right(regexp_replace(c.phone, '[^0-9]', '', 'g'), 10) = right(regexp_replace(w.contact_phone, '[^0-9]', '', 'g'), 10))));
$$;
revoke all on function public.waitlist_booked_since(uuid) from public, anon, authenticated;

create or replace function public.join_waitlist(
  p_date date, p_from_minutes integer, p_to_minutes integer, p_duration_minutes integer,
  p_name text, p_phone text, p_email text, p_note text default null
) returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_today date := (clock_timestamp() at time zone 'Europe/London')::date;
  v_name text := nullif(btrim(p_name), '');
  v_phone text := nullif(btrim(p_phone), '');
  v_phone_digits text := nullif(regexp_replace(coalesce(p_phone, ''), '[^0-9]', '', 'g'), '');
  v_email text := lower(nullif(btrim(p_email), ''));
  v_note text := nullif(btrim(p_note), '');
  v_id uuid;
  v_client uuid;
  w public.waitlist_requests%rowtype;
  v_news boolean;
begin
  if p_date is null or p_date < v_today or p_date > v_today + public.business_setting_int('booking_horizon_days', 40) then
    raise exception 'Please choose a day within the dates you can book.' using errcode = '22023';
  end if;
  if p_duration_minutes is null or p_duration_minutes not between 60 and 240 or p_duration_minutes % 30 <> 0 then
    raise exception 'Please choose a treatment length.' using errcode = '22023';
  end if;
  if p_from_minutes is null or p_to_minutes is null or p_from_minutes < 0 or p_to_minutes > 1440 or p_from_minutes >= p_to_minutes then
    raise exception 'Please choose a time of day.' using errcode = '22023';
  end if;
  if v_name is null or length(v_name) > 120 then raise exception 'Please enter your name.' using errcode = '22023'; end if;
  if v_phone_digits is null and v_email is null then raise exception 'Please enter a phone number or an email address.' using errcode = '22023'; end if;
  if v_phone_digits is not null and length(v_phone_digits) not between 7 and 20 then raise exception 'That phone number does not look right.' using errcode = '22023'; end if;
  if v_email is not null and (length(v_email) > 254 or v_email !~ '^[^@[:space:]]+@[^@[:space:]]+[.][^@[:space:]]+$') then raise exception 'That email address does not look right.' using errcode = '22023'; end if;
  if length(coalesce(v_note, '')) > 500 then raise exception 'Please keep your note under 500 characters.' using errcode = '22023'; end if;
  perform pg_advisory_xact_lock(hashtext('waitlist-contact:' || coalesce(v_email, '') || '|' || coalesce(v_phone_digits, '')));
  -- Asking twice for the same day and length is the same request.
  select id into v_id from public.waitlist_requests
    where requested_date = p_date and duration_minutes = p_duration_minutes and status <> 'closed' and ((v_email is not null and lower(contact_email) = v_email) or (v_phone_digits is not null and regexp_replace(coalesce(contact_phone, ''), '[^0-9]', '', 'g') = v_phone_digits)) limit 1;
  if v_id is not null then
    -- But they are asking again, so they are waiting again, even if they were offered a time or have booked something since. The one request
    -- covers both times. He is told, unless it is the very same wish he already has in front of him (a second tap).
    select * into w from public.waitlist_requests where id = v_id for update;
    v_news := w.status = 'offered' or p_from_minutes < w.preferred_from_minutes or p_to_minutes > w.preferred_to_minutes or public.waitlist_booked_since(v_id);
    update public.waitlist_requests set status = 'active', offered_at = null, last_asked_at = clock_timestamp(),
        preferred_from_minutes = least(preferred_from_minutes, p_from_minutes), preferred_to_minutes = greatest(preferred_to_minutes, p_to_minutes)
      where id = v_id and status <> 'closed';
    if v_news then
      insert into public.event_outbox(event_type, aggregate_type, aggregate_id, deduplication_key, payload)
      values ('waitlist.joined', 'waitlist', v_id, 'waitlist.joined:' || v_id::text || ':' || extract(epoch from clock_timestamp())::text,
        jsonb_build_object('waitlist_id', v_id, 'date', p_date, 'from_minutes', p_from_minutes, 'to_minutes', p_to_minutes, 'duration_minutes', p_duration_minutes));
    end if;
    return v_id;
  end if;
  if (select count(*) from public.waitlist_requests where status <> 'closed' and ((v_email is not null and lower(contact_email) = v_email) or (v_phone_digits is not null and regexp_replace(coalesce(contact_phone, ''), '[^0-9]', '', 'g') = v_phone_digits))) >= 3 then
    raise exception 'You are already on the waitlist for a few days. Please contact Vad if you need something else.' using errcode = '22023';
  end if;
  if (select count(*) from public.waitlist_requests where status <> 'closed') >= 300 then
    raise exception 'The waitlist is full at the moment. Please contact Vad.' using errcode = '22023';
  end if;
  select id into v_client from public.clients where auth_user_id = auth.uid() and auth.uid() is not null;
  insert into public.waitlist_requests(created_by, client_id, contact_name, contact_phone, contact_email, requested_date,
    preferred_from_minutes, preferred_to_minutes, duration_minutes, note)
  values (auth.uid(), v_client, v_name, v_phone, v_email, p_date, p_from_minutes, p_to_minutes, p_duration_minutes, v_note)
  returning id into v_id;
  insert into public.event_outbox(event_type, aggregate_type, aggregate_id, deduplication_key, payload)
  values ('waitlist.joined', 'waitlist', v_id, 'waitlist.joined:' || v_id::text,
    jsonb_build_object('waitlist_id', v_id, 'date', p_date, 'from_minutes', p_from_minutes, 'to_minutes', p_to_minutes, 'duration_minutes', p_duration_minutes));
  return v_id;
end;
$$;

drop function if exists public.alert_todo();
create function public.alert_todo()
returns table(id uuid, kind text, reason text, name text, date date, start_minutes integer, amount numeric, since timestamptz, until_minutes integer, minutes integer)
language sql stable security definer set search_path to '' as $$
  select b.id, 'booking', w.reason, btrim(coalesce(c.first_name, '') || ' ' || coalesce(c.last_name, '')), b.date, b.start_minutes,
    case w.reason when 'refund' then b.refund_due_gbp when 'extra_said' then b.balance_due_gbp else coalesce(p.amount_gbp, b.total_gbp) end,
    case when w.reason = 'refund' then coalesce(b.cancelled_at, b.updated_at) else b.created_at end, null::integer, null::integer
  from public.bookings b
  join public.clients c on c.id = b.client_id
  join public.booking_payments p on p.booking_id = b.id
  cross join lateral (select b.date + make_interval(mins => b.start_minutes + b.treatment_duration_minutes) <= (now() at time zone 'Europe/London') as ended,
    b.booking_status in ('awaiting_transfer', 'awaiting_payment_verification', 'awaiting_cash_approval') as pending) t
  cross join lateral (select case
    when b.booking_status = 'cancelled' then case when p.status = 'paid' and b.refund_due_gbp > 0 then 'refund' end
    when b.health_check = 'ask' and not t.ended and (t.pending or b.booking_status = 'confirmed') then 'health'
    when t.pending and b.area_check is not null then b.area_check
    when b.booking_status = 'awaiting_cash_approval' then 'cash'
    when p.method = 'bank_transfer' and p.status = 'awaiting_verification' and (t.pending or b.booking_status in ('confirmed', 'completed')) then 'transfer_said'
    when b.booking_status in ('confirmed', 'completed') and p.status = 'paid' and b.balance_due_gbp > 0 and b.balance_reported_at is not null then 'extra_said'
    end as reason) w
  where w.reason is not null
  union all
  -- A paid booking made shorter or cheaper owes money back while it still goes ahead (admin_record_refund settles it).
  select b.id, 'booking', 'refund', btrim(coalesce(c.first_name, '') || ' ' || coalesce(c.last_name, '')), b.date, b.start_minutes, b.refund_due_gbp, b.updated_at, null, null
  from public.bookings b
  join public.clients c on c.id = b.client_id
  join public.booking_payments p on p.booking_id = b.id
  where b.refund_due_gbp > 0 and b.booking_status not in ('cancelled', 'no_show') and p.status in ('paid', 'awaiting_verification')
  union all
  select g.id, 'gift', case when g.status = 'cancelled' then 'gift_refund' else 'gift_transfer' end, g.buyer_name, null, null, g.price_gbp,
    case when g.status = 'cancelled' then g.refund_requested_at else g.transfer_declared_at end, null, null
  from public.gift_vouchers g
  where (g.status = 'awaiting_payment' and g.transfer_declared_at is not null) or (g.status = 'cancelled' and g.refund_requested_at is not null and g.refunded_at is null)
  union all
  -- Someone waiting for a time: until he offers one or closes it, the time they asked for has passed, or they have booked since.
  select w.id, 'waitlist', 'waitlist', case when w.contact_name = 'Visitor' then coalesce(w.contact_phone, w.contact_email, w.contact_name) else w.contact_name end, w.requested_date, w.preferred_from_minutes, null, coalesce(w.last_asked_at, w.created_at), w.preferred_to_minutes, w.duration_minutes
  from public.waitlist_requests w
  where w.status = 'active' and w.requested_date + make_interval(mins => w.preferred_to_minutes) > (now() at time zone 'Europe/London')
    and not public.waitlist_booked_since(w.id);
$$;
revoke all on function public.alert_todo() from public, anon, authenticated;

create or replace function public.admin_unread_notification_count()
returns integer language plpgsql stable security definer set search_path to '' as $$
begin
  if auth.uid() is null or coalesce((auth.jwt()->>'is_anonymous')::boolean, false) or not public.is_booking_admin() then
    raise exception 'Admin authorization required' using errcode = '42501';
  end if;
  -- What a red one already says is not counted again (the same list as ASKS in alertRank.js); other news about that booking is. Several moves or
  -- changes to one booking within ten minutes are one line on the page, so they count once. An alert about a booking
  -- or client that has since been deleted has no line on the page, so it is not counted either. Someone joining the waitlist is red while they wait, and
  -- history after that, so its alert is never counted by itself.
  return (with todo as materialized (select t.id, t.kind, t.reason from public.alert_todo() t),
    news as materialized (select distinct e.id, e.event_type, e.aggregate_id, e.created_at from public.notification_deliveries d join public.event_outbox e on e.id = d.event_id
      where d.channel = 'in_app' and d.read_at is null
        and (e.aggregate_type <> 'booking' or exists (select 1 from public.bookings b where b.id = e.aggregate_id))
        and (e.aggregate_type <> 'client' or exists (select 1 from public.clients c where c.id = public.activity_current_client(e.aggregate_id)))
        and e.event_type <> 'waitlist.joined'
        and not exists (select 1 from todo where todo.id = e.aggregate_id and (todo.kind = 'gift'
        or (e.event_type = 'booking.health_answered' and todo.reason = 'health')
        or e.event_type in ('booking.created', 'booking.confirmed_pay_after', 'booking.cash_requested', 'booking.transfer_declared', 'booking.extra_reported'))))
    select (select count(*) from todo) + count(*) from news n
    where not (n.event_type in ('booking.rescheduled', 'booking.services_changed', 'client.details_changed') and exists (select 1 from news later
      where later.event_type = n.event_type and later.aggregate_id = n.aggregate_id and (later.created_at, later.id) > (n.created_at, n.id)
        and later.created_at <= n.created_at + interval '10 minutes')))::integer;
end; $$;

create or replace function public.plan_waitlist_notifications()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_title text;
  v_body text;
  v_date date;
  v_waiting integer;
  v_name text;
  v_from integer;
  v_to integer;
  v_start integer;
  v_end integer;
  v_wanted text;
begin
  if new.event_type = 'waitlist.joined' then
    -- Somebody who left only a phone number or an email is named by it.
    select case when w.contact_name = 'Visitor' then coalesce(w.contact_phone, w.contact_email, w.contact_name) else w.contact_name end, w.requested_date into v_name, v_date from public.waitlist_requests w where w.id = new.aggregate_id;
    if v_name is null then return null; end if;
    v_from := (new.payload->>'from_minutes')::integer;
    v_to := (new.payload->>'to_minutes')::integer;
    -- Who and when, so it says something on a phone's lock screen (the name is what a visitor typed, so it is kept to one short line).
    v_title := format('Waitlist: %s wants %s', left(btrim(regexp_replace(v_name, '\s+', ' ', 'g')), 60), to_char(v_date, 'FMDy FMDD FMMon'));
    v_body := format('%s: %s, %s, %s minutes.', v_name, to_char(v_date, 'FMDy FMDD FMMon'),
      case when v_from = 0 and v_to = 1440 then 'any time'
           when v_to - v_from = 30 then 'at ' || lpad((v_from / 60)::text, 2, '0') || ':' || lpad((v_from % 60)::text, 2, '0')
           else lpad((v_from / 60)::text, 2, '0') || ':' || lpad((v_from % 60)::text, 2, '0')
             || ' to ' || lpad((v_to / 60)::text, 2, '0') || ':' || lpad((v_to % 60)::text, 2, '0') end,
      new.payload->>'duration_minutes');
  elsif new.event_type in ('booking.cancelled', 'booking.pending_removed', 'booking.cash_rejected') and new.aggregate_type = 'booking' then
    select b.date, b.start_minutes - coalesce(b.travel_buffer_minutes, 0), b.start_minutes + b.treatment_duration_minutes + coalesce(b.travel_buffer_minutes, 0)
      into v_date, v_start, v_end from public.bookings b where b.id = new.aggregate_id;
    if v_date is null or v_date < (clock_timestamp() at time zone 'Europe/London')::date then return null; end if;
    select count(*)::integer into v_waiting from public.waitlist_requests w where w.requested_date = v_date and w.status <> 'closed';
    if v_waiting = 0 then return null; end if;
    -- Who asked for a time this booking (with its travel) was in the way of.
    select string_agg(w.contact_name || ' wanted ' || case when w.preferred_from_minutes = 0 and w.preferred_to_minutes = 1440 then 'any time'
             else lpad((w.preferred_from_minutes / 60)::text, 2, '0') || ':' || lpad((w.preferred_from_minutes % 60)::text, 2, '0') end, '; ' order by w.created_at)
      into v_wanted
      from (select * from public.waitlist_requests w where w.requested_date = v_date and w.status <> 'closed'
               and w.preferred_from_minutes < v_end and w.preferred_to_minutes > v_start order by w.created_at limit 3) w;
    v_title := 'A time may have opened up';
    v_body := concat_ws(' ', v_wanted || '.',
      format('%s waiting for %s. Open the waitlist to see who could be booked.', case when v_waiting = 1 then '1 person is' else v_waiting::text || ' people are' end, to_char(v_date, 'FMDy FMDD FMMon')));
  else
    return null;
  end if;
  insert into public.notification_deliveries(event_id, channel, audience, recipient, title, body, link_path, status, sent_at)
  values (new.id, 'in_app', 'admin', 'admin-waitlist', v_title, v_body, '/admin/waitlist', 'sent', clock_timestamp());
  insert into public.notification_deliveries(event_id, channel, audience, recipient, title, body, link_path)
  values (new.id, 'telegram', 'admin', 'admin-waitlist', v_title, v_body, '/admin/waitlist'),
         (new.id, 'email', 'admin', 'admin-waitlist', v_title, v_body, '/admin/waitlist');
  return null;
end;
$$;
revoke all on function public.plan_waitlist_notifications() from public, anon, authenticated;

commit;
