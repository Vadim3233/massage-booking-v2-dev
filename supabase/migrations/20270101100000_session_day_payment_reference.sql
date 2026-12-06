-- VAD Massage Booking V2
-- The bank transfer reference is the day of the session, e.g. "Sat 12 Dec" (ADR-121, 6 Dec 2026).
--
-- Clients did not type the long booking reference (VDM-20261212...) when they paid, so Vadim could not tell which session a transfer was
-- for. A short day is easy to type, fits every UK bank's 18 characters, and says straight away which session the money is for.
--
--   * Every new booking payment gets the session's day as its reference, whatever made the booking (booking page, Admin, AI connector,
--     special-price offer, repeat). Each session of a several-session booking is its own booking, so each has its own day.
--   * When a booking moves to another day, its reference follows the new day.
--   * Extra time, or the rest after a change that cost more, is paid with the same day.
--   * Bookings already made get the day now (step 3). Receipts never showed this reference, so nothing on them changes.
--   * The booking reference (VDM-...) is unchanged: receipts and questions still use it. Gift vouchers keep their own GIFT-... reference.
-- Everything that already shows or sends payment_reference (the payment page, Your bookings, emails, Telegram, share message, reminders,
-- the AI connector) then shows the day without any other change.
--
-- Safe to run more than once.

-- ---------------------------------------------------------------------------------------------
-- 1. The day as a reference: "Sat 12 Dec" (always English: to_char's Dy and Mon are not translated).
-- ---------------------------------------------------------------------------------------------
create or replace function public.session_pay_reference(p_date date)
returns text language sql immutable set search_path = '' as $$
  select to_char(p_date, 'Dy FMDD Mon');
$$;
grant execute on function public.session_pay_reference(date) to anon, authenticated, service_role;

-- ---------------------------------------------------------------------------------------------
-- 2. New payments take the day; a move before paying changes it.
-- ---------------------------------------------------------------------------------------------
create or replace function public.booking_payment_day_reference()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_date date;
begin
  select b.date into v_date from public.bookings b where b.id = new.booking_id;
  if v_date is not null then new.payment_reference := public.session_pay_reference(v_date); end if;
  return new;
end; $$;
revoke all on function public.booking_payment_day_reference() from public, anon, authenticated;
drop trigger if exists booking_payments_day_reference on public.booking_payments;
create trigger booking_payments_day_reference
  before insert on public.booking_payments
  for each row execute function public.booking_payment_day_reference();

create or replace function public.booking_moved_day_reference()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  update public.booking_payments p
     set payment_reference = public.session_pay_reference(new.date)
   where p.booking_id = new.id
     and p.payment_reference is distinct from public.session_pay_reference(new.date);
  return null;
end; $$;
revoke all on function public.booking_moved_day_reference() from public, anon, authenticated;
drop trigger if exists bookings_moved_day_reference on public.bookings;
create trigger bookings_moved_day_reference
  after update of date on public.bookings
  for each row when (old.date is distinct from new.date)
  execute function public.booking_moved_day_reference();

-- ---------------------------------------------------------------------------------------------
-- 3. Bookings already made get the day now.
-- ---------------------------------------------------------------------------------------------
update public.booking_payments p
   set payment_reference = public.session_pay_reference(b.date)
  from public.bookings b
 where b.id = p.booking_id
   and p.payment_reference is distinct from public.session_pay_reference(b.date);

-- ---------------------------------------------------------------------------------------------
-- 4. Client messages: one reference to pay with. A booking message's closing "Reference: VDM-..." line becomes "Booking reference: VDM-...",
--    so it is not taken for the payment reference beside "using the reference Sat 12 Dec". The repeat-booking "Time to pay for your next
--    appointment" email gains the day to pay with. Done as each message is saved, like pay_after_confirmation_wording, so the long
--    message functions stay as they are.
-- ---------------------------------------------------------------------------------------------
create or replace function public.client_message_day_reference()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_event text; v_booking uuid; v_day text;
begin
  select o.event_type, o.aggregate_id into v_event, v_booking from public.event_outbox o where o.id = new.event_id and o.aggregate_type = 'booking';
  if v_booking is null or new.body is null then return new; end if;
  new.body := regexp_replace(new.body, E'(^|\n)Reference: ', E'\\1Booking reference: ', 'g');
  if v_event = 'booking.series_due' then
    select public.session_pay_reference(b.date) into v_day from public.bookings b where b.id = v_booking;
    if v_day is not null then
      new.body := replace(new.body, 'Please pay by bank transfer before the day; the bank details are on your booking page.',
        format('Please pay by bank transfer before the day, using the reference %s. The bank details are on your booking page.', v_day));
    end if;
  end if;
  return new;
end; $$;
revoke all on function public.client_message_day_reference() from public, anon, authenticated;
drop trigger if exists notification_deliveries_day_reference on public.notification_deliveries;
create trigger notification_deliveries_day_reference before insert on public.notification_deliveries
  for each row when (new.audience = 'client')
  execute function public.client_message_day_reference();
