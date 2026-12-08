-- VAD Massage Booking V2
-- "Tell the client" after a move or a cancellation (Vadim, 8 Dec 2026). Plan: https://claude.ai/artifact/HWcnzWGGjdFvyASHA3dhjN
--
--   * After Vadim moves or cancels a session, the booking offers a ready-written WhatsApp message for the client (WhatsApp, Share, Copy).
--     The message itself is made in the browser; nothing new is needed in the database for it.
--   * This file adds one thing Vadim asked for: a quiet line in the booking's History (and in Alerts, as something he did) when he opens the
--     message in WhatsApp, shares it or copies it, so he can see later whether he told the client. The app can only know that WhatsApp was
--     opened, not that Send was pressed, and the line says so ("WhatsApp opened").
--   * The line is an event like every other line of the record (event_outbox, booking.client_messaged). It sends nothing to anyone: no
--     notification is planned for this event type, and the Alerts red number is not raised (no in-app alert is made).
--   * Tapping twice within 10 minutes records one line, not two.
--
-- Safe before the new screens are live: nothing existing calls it. If the new screens load before this file is applied, the message still
-- works; only the History line is missing.
--
-- To take this back: drop function public.admin_record_client_message(uuid, text, text). The lines already recorded can stay (History
-- shows them under their plain name) or be removed with: delete from public.event_outbox where event_type = 'booking.client_messaged';

create or replace function public.admin_record_client_message(p_booking_id uuid, p_message text, p_channel text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare v_booking uuid; v_status text;
begin
  if auth.uid() is null or not public.is_booking_admin() then
    raise exception 'Only the Admin can record this.' using errcode = '42501';
  end if;
  if p_message is null or p_message not in ('moved', 'cancelled') then
    raise exception 'Unknown message.' using errcode = '22023';
  end if;
  if p_channel is null or p_channel not in ('whatsapp', 'share', 'copy') then
    raise exception 'Unknown way of sending.' using errcode = '22023';
  end if;
  select b.id, b.booking_status into v_booking, v_status from public.bookings b where b.id = p_booking_id;
  if v_booking is null then
    raise exception 'Booking not found' using errcode = 'P0002';
  end if;
  -- The message must match the booking: a cancellation message only for a cancelled booking, a new-time message only for one going ahead.
  if (p_message = 'cancelled') <> (v_status = 'cancelled') then
    raise exception 'This message does not match the booking.' using errcode = '22023';
  end if;
  -- One line for a quick second tap on the same thing.
  if exists (select 1 from public.event_outbox e
             where e.aggregate_type = 'booking' and e.aggregate_id = v_booking and e.event_type = 'booking.client_messaged'
               and e.payload->>'message' = p_message and e.payload->>'channel' = p_channel
               and e.created_at > clock_timestamp() - interval '10 minutes') then
    return false;
  end if;
  insert into public.event_outbox(event_type, aggregate_type, aggregate_id, deduplication_key, payload, delivery_status, delivered_at)
  values ('booking.client_messaged', 'booking', v_booking,
    'client-messaged:' || v_booking::text || ':' || p_message || ':' || p_channel || ':' || extract(epoch from clock_timestamp())::text,
    jsonb_build_object('actor_type', 'admin', 'actor_id', auth.uid()::text, 'message', p_message, 'channel', p_channel),
    'delivered', clock_timestamp());
  return true;
end; $$;
revoke all on function public.admin_record_client_message(uuid, text, text) from public, anon;
grant execute on function public.admin_record_client_message(uuid, text, text) to authenticated;
