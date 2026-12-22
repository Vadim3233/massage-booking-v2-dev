-- New bookings at the top of the calendar, and an Alerts number that counts only what Vadim has not dealt with (ADR-127).
--
-- 1. admin_new_bookings(): the client bookings to show on the card. One that needs his yes stays until he decides; an ordinary one until it is seen.
-- 2. admin_mark_booking_seen(): opening a booking, or "Seen it", marks that booking's alerts read.
-- 3. When Vadim confirms or cancels a booking, says a health note is fine, or records its payment, the alerts that asked him to are marked read by
--    themselves. When a client cancels, "New booking request" is marked read; the cancellation, and "the transfer is made" if they said so, stay.
--    A health note that needed no answer is only read by opening it, never by taking the payment.
-- 4. Once: alerts about bookings already dealt with, or over, are marked read. They stay in the list; only the number goes down.
--
-- 5. alert_todo(): what is red on the Alerts page, worked out from the bookings and vouchers themselves, so it stays until it is done. The number on
--    Alerts is now those, plus the unread alerts that say something else. A booking can be red twice (a refund to send, and something to check).
--
-- Safe to run again. Run it before or after the app goes live: without it the app shows no card and the old number.
-- To undo: drop the two triggers and the new functions, and run admin_unread_notification_count again from 20261013100000_notifications.sql.
begin;

create or replace function public.admin_new_bookings()
returns jsonb language plpgsql stable security definer set search_path to '' as $$
begin
  if auth.uid() is null or coalesce((auth.jwt()->>'is_anonymous')::boolean, false) or not public.is_booking_admin() then
    raise exception 'Admin authorization required' using errcode = '42501';
  end if;
  return coalesce((select jsonb_agg(to_jsonb(x) - 'since' order by x.needs_yes desc, x.since desc, x.id) from (
    select b.id, btrim(coalesce(c.first_name, '') || ' ' || coalesce(c.last_name, '')) as name, b.date, b.start_minutes, b.total_gbp,
      concat_ws(' · ', nullif(btrim(b.service_area_name_snapshot), ''), nullif(btrim(b.postcode_snapshot), '')) as place,
      -- A client can answer the health question long after booking: that is a note to look at, not a new booking.
      (a.at is not null or b.booking_status <> 'confirmed') as is_new,
      w.reason, w.reason in ('health', 'outside', 'no_postcode', 'cash') as needs_yes, coalesce(a.at, b.created_at) as since
    from public.bookings b
    join public.clients c on c.id = b.client_id
    join public.booking_payments p on p.booking_id = b.id
    left join lateral (select max(d.created_at) as at from public.notification_deliveries d join public.event_outbox e on e.id = d.event_id
      where d.channel = 'in_app' and d.read_at is null and d.link_path = '/admin/bookings/' || b.id::text
        and e.event_type in ('booking.created', 'booking.confirmed_pay_after')) a on true
    cross join lateral (select case
      when b.health_check = 'ask' then 'health'
      when b.booking_status <> 'confirmed' and b.area_check is not null then b.area_check
      when b.booking_status = 'awaiting_cash_approval' then 'cash'
      when b.booking_status = 'awaiting_payment_verification' then 'transfer_said'
      when b.booking_status = 'awaiting_transfer' then 'transfer_due'
      else 'confirmed' end as reason) w
    where b.booking_status in ('awaiting_transfer', 'awaiting_payment_verification', 'awaiting_cash_approval', 'confirmed')
      and b.date + make_interval(mins => b.start_minutes + b.treatment_duration_minutes) > (now() at time zone 'Europe/London')
      and (a.at is not null or w.reason in ('health', 'outside', 'no_postcode', 'cash'))) x), '[]'::jsonb);
end; $$;

create or replace function public.admin_mark_booking_seen(p_booking_id uuid)
returns integer language plpgsql security definer set search_path to '' as $$
declare v_count integer;
begin
  if auth.uid() is null or coalesce((auth.jwt()->>'is_anonymous')::boolean, false) or not public.is_booking_admin() then
    raise exception 'Admin authorization required' using errcode = '42501';
  end if;
  update public.notification_deliveries set read_at = clock_timestamp()
    where channel = 'in_app' and read_at is null and link_path = '/admin/bookings/' || p_booking_id::text;
  get diagnostics v_count = row_count;
  return v_count;
end; $$;

-- Marks read what a decision has answered. Only a decision made directly by the Admin counts: a later session confirmed by the app itself, as a
-- result of confirming the first (a trigger inside a trigger), is still news to him.
create or replace function public.alerts_dealt_with()
returns trigger language plpgsql security definer set search_path to '' as $$
declare
  v_booking uuid := (to_jsonb(new)->>tg_argv[0])::uuid;
  v_cancelled boolean := coalesce(to_jsonb(new)->>'booking_status' = 'cancelled', false);
  v_his boolean := pg_trigger_depth() = 1 and auth.uid() is not null and public.is_booking_admin();
  v_health_done boolean := coalesce(to_jsonb(old)->>'health_check' = 'ask' and to_jsonb(new)->>'health_check' is distinct from 'ask', false);
begin
  if v_cancelled or v_his then
    update public.notification_deliveries d set read_at = clock_timestamp()
      from public.event_outbox e
      where e.id = d.event_id and d.channel = 'in_app' and d.read_at is null and d.link_path = '/admin/bookings/' || v_booking::text
        and (e.event_type in ('booking.created', 'booking.confirmed_pay_after', 'booking.cash_requested')
          or (e.event_type = 'booking.transfer_declared' and v_his)
          or (e.event_type = 'booking.health_answered' and (v_cancelled or v_health_done)));
  end if;
  return null;
end; $$;

drop trigger if exists bookings_alerts_dealt_with on public.bookings;
create trigger bookings_alerts_dealt_with after update of booking_status, health_check on public.bookings for each row
  when ((old.booking_status is distinct from new.booking_status and new.booking_status in ('confirmed', 'completed', 'cancelled', 'no_show'))
    or (old.health_check = 'ask' and new.health_check is distinct from 'ask'))
  execute function public.alerts_dealt_with('id');
drop trigger if exists booking_payments_alerts_dealt_with on public.booking_payments;
create trigger booking_payments_alerts_dealt_with after update of status on public.booking_payments for each row
  when (old.status is distinct from new.status and new.status in ('paid', 'approved'))
  execute function public.alerts_dealt_with('booking_id');

-- What needs Vadim now (red). Internal: the two functions below check who is asking.
create or replace function public.alert_todo()
returns table(id uuid, kind text, reason text, name text, date date, start_minutes integer, amount numeric, since timestamptz)
language sql stable security definer set search_path to '' as $$
  select b.id, 'booking', w.reason, btrim(coalesce(c.first_name, '') || ' ' || coalesce(c.last_name, '')), b.date, b.start_minutes,
    case w.reason when 'refund' then b.refund_due_gbp when 'extra_said' then b.balance_due_gbp else coalesce(p.amount_gbp, b.total_gbp) end,
    case when w.reason = 'refund' then coalesce(b.cancelled_at, b.updated_at) else b.created_at end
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
  select b.id, 'booking', 'refund', btrim(coalesce(c.first_name, '') || ' ' || coalesce(c.last_name, '')), b.date, b.start_minutes, b.refund_due_gbp, b.updated_at
  from public.bookings b
  join public.clients c on c.id = b.client_id
  join public.booking_payments p on p.booking_id = b.id
  where b.refund_due_gbp > 0 and b.booking_status not in ('cancelled', 'no_show') and p.status in ('paid', 'awaiting_verification')
  union all
  select g.id, 'gift', case when g.status = 'cancelled' then 'gift_refund' else 'gift_transfer' end, g.buyer_name, null, null, g.price_gbp,
    case when g.status = 'cancelled' then g.refund_requested_at else g.transfer_declared_at end
  from public.gift_vouchers g
  where (g.status = 'awaiting_payment' and g.transfer_declared_at is not null) or (g.status = 'cancelled' and g.refund_requested_at is not null and g.refunded_at is null);
$$;

create or replace function public.admin_alert_todo()
returns jsonb language plpgsql stable security definer set search_path to '' as $$
begin
  if auth.uid() is null or coalesce((auth.jwt()->>'is_anonymous')::boolean, false) or not public.is_booking_admin() then
    raise exception 'Admin authorization required' using errcode = '42501';
  end if;
  return coalesce((select jsonb_agg(to_jsonb(t) order by t.since, t.id, t.reason) from public.alert_todo() t), '[]'::jsonb);
end; $$;

create or replace function public.admin_unread_notification_count()
returns integer language plpgsql stable security definer set search_path to '' as $$
begin
  if auth.uid() is null or coalesce((auth.jwt()->>'is_anonymous')::boolean, false) or not public.is_booking_admin() then
    raise exception 'Admin authorization required' using errcode = '42501';
  end if;
  -- What a red one already says is not counted again (the same list as ASKS in alertRank.js); other news about that booking is. Several moves or
  -- changes to one booking within ten minutes are one line on the page, so they count once. An alert about a booking or
  -- waitlist request that has since been deleted has no line on the page, so it is not counted either.
  return (with todo as materialized (select t.id, t.kind, t.reason from public.alert_todo() t),
    news as materialized (select distinct e.id, e.event_type, e.aggregate_id, e.created_at from public.notification_deliveries d join public.event_outbox e on e.id = d.event_id
      where d.channel = 'in_app' and d.read_at is null
        and (e.aggregate_type <> 'booking' or exists (select 1 from public.bookings b where b.id = e.aggregate_id))
        and (e.aggregate_type <> 'waitlist' or exists (select 1 from public.waitlist_requests w where w.id = e.aggregate_id))
        and not exists (select 1 from todo where todo.id = e.aggregate_id and (todo.kind = 'gift'
        or (e.event_type = 'booking.health_answered' and todo.reason = 'health')
        or e.event_type in ('booking.created', 'booking.confirmed_pay_after', 'booking.cash_requested', 'booking.transfer_declared', 'booking.extra_reported'))))
    select (select count(*) from todo) + count(*) from news n
    where not (n.event_type in ('booking.rescheduled', 'booking.services_changed', 'client.details_changed') and exists (select 1 from news later
      where later.event_type = n.event_type and later.aggregate_id = n.aggregate_id and (later.created_at, later.id) > (n.created_at, n.id)
        and later.created_at <= n.created_at + interval '10 minutes')))::integer;
end; $$;

revoke all on function public.alert_todo() from public, anon, authenticated;
revoke all on function public.admin_alert_todo() from public, anon;
grant execute on function public.admin_alert_todo() to authenticated;
revoke all on function public.admin_new_bookings() from public, anon;
revoke all on function public.admin_mark_booking_seen(uuid) from public, anon;
revoke all on function public.alerts_dealt_with() from public, anon, authenticated;
grant execute on function public.admin_new_bookings() to authenticated;
grant execute on function public.admin_mark_booking_seen(uuid) to authenticated;

update public.notification_deliveries d set read_at = clock_timestamp()
from public.event_outbox e, public.bookings b join public.booking_payments p on p.booking_id = b.id
where e.id = d.event_id and d.channel = 'in_app' and d.read_at is null and d.link_path = '/admin/bookings/' || b.id::text
  and (b.booking_status in ('completed', 'no_show')
    or b.date + make_interval(mins => b.start_minutes + b.treatment_duration_minutes) <= (now() at time zone 'Europe/London')
    or (b.booking_status = 'cancelled' and e.event_type not in ('booking.cancelled', 'booking.transfer_declared'))
    or (b.booking_status = 'confirmed' and b.health_check is distinct from 'ask' and (e.event_type in ('booking.created', 'booking.cash_requested')
      or (e.event_type = 'booking.transfer_declared' and p.status = 'paid'))));

commit;
