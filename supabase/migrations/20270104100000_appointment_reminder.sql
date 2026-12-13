-- VAD Massage Booking V2
-- "Send reminder" (Vadim, 13 Dec 2026). Plan: https://claude.ai/artifact/PuH2BcF6mYTN5SkQBbnktK
--
--   * A confirmed appointment still to come offers a ready-written WhatsApp reminder for the client (booking share button, and "Remind" on
--     today's and tomorrow's Agenda cards). The message itself is made in the browser; nothing new is needed in the database for it.
--   * This file adds one thing: a quiet line in the booking's History (and in Alerts, as something Vadim did) when he opens the reminder in
--     WhatsApp, shares it or copies it, so he (and the reminder sheet) can see it was done and not send it twice. The app can only know that
--     WhatsApp was opened, not that Send was pressed, and the line says so ("WhatsApp opened").
--   * The line is an event like every other line of the record (event_outbox, booking.reminder_shared). It sends nothing to anyone: no
--     notification is planned for this event type, and the Alerts red number is not raised (no in-app alert is made).
--   * Tapping twice within 10 minutes records one line, not two.
--
-- Safe before the new screens are live: nothing existing calls it. If the new screens load before this file is applied, the reminder still
-- works; only the History line (and "You opened a reminder in WhatsApp…") is missing.
--
-- To take this back: drop function public.admin_record_reminder(uuid, text). The lines already recorded can stay (History shows them under
-- their plain name) or be removed with: delete from public.event_outbox where event_type = 'booking.reminder_shared';

create or replace function public.admin_record_reminder(p_booking_id uuid, p_channel text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare v_booking uuid; v_status text;
begin
  if auth.uid() is null or not public.is_booking_admin() then
    raise exception 'Only the Admin can record this.' using errcode = '42501';
  end if;
  if p_channel is null or p_channel not in ('whatsapp', 'share', 'copy') then
    raise exception 'Unknown way of sending.' using errcode = '22023';
  end if;
  select b.id, b.booking_status into v_booking, v_status from public.bookings b where b.id = p_booking_id;
  if v_booking is null then
    raise exception 'Booking not found' using errcode = 'P0002';
  end if;
  -- A reminder is only offered for a confirmed appointment.
  if v_status <> 'confirmed' then
    raise exception 'This booking is not confirmed.' using errcode = '22023';
  end if;
  -- One line for a quick second tap on the same thing.
  if exists (select 1 from public.event_outbox e
             where e.aggregate_type = 'booking' and e.aggregate_id = v_booking and e.event_type = 'booking.reminder_shared'
               and e.payload->>'channel' = p_channel
               and e.created_at > clock_timestamp() - interval '10 minutes') then
    return false;
  end if;
  insert into public.event_outbox(event_type, aggregate_type, aggregate_id, deduplication_key, payload, delivery_status, delivered_at)
  values ('booking.reminder_shared', 'booking', v_booking,
    'reminder-shared:' || v_booking::text || ':' || p_channel || ':' || extract(epoch from clock_timestamp())::text,
    jsonb_build_object('actor_type', 'admin', 'actor_id', auth.uid()::text, 'channel', p_channel),
    'delivered', clock_timestamp());
  return true;
end; $$;
revoke all on function public.admin_record_reminder(uuid, text) from public, anon;
grant execute on function public.admin_record_reminder(uuid, text) to authenticated;
