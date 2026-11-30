-- Security check, 29 Nov 2026 (ADR-118).
--
-- 1. A script could block the whole calendar. Holding a time (create_booking_hold, create_offer_hold) needs no sign-in, and its only
--    identity is the "browser key", which the browser makes up itself. A script could invent a new key for every free time and hold
--    them all, 20 minutes at a time, again and again: real clients would see "no times free". Now each internet connection (IP
--    address) can hold at most 4 times at once (an AI assistant: 4 for the client's account, wherever it is). A browser's own
--    earlier hold is still let go first, so choosing another time always works. The address is never stored as it is, only as a
--    one-way fingerprint, and only on the hold.
--    If Supabase ever stops passing the address, holding works exactly as before (nothing is refused).
--
-- 2. Unused table permissions removed (TRUNCATE, REFERENCES, TRIGGER, MAINTAIN) from visitors and signed-in users. The app never
--    uses them and the web API cannot reach them; this is a second lock on the door.
--
-- Safe to run more than once.

alter table public.booking_holds add column if not exists holder_ip_hash text;
create index if not exists booking_holds_active_ip_idx on public.booking_holds (holder_ip_hash, expires_at)
  where status = 'active' and holder_ip_hash is not null;

-- Who is holding, as a one-way fingerprint. An AI assistant (a sign-in made through the OAuth server, whose token carries a client_id)
-- calls from a shared server, so it is counted by the client's account. Everyone else (visitors, guest sessions, ordinary accounts, which
-- can all be made in numbers) is counted by internet address; an IPv6 address by its /64 block, which is what one home or one server
-- gets. Null when no address is known (database tests): then nothing is limited.
-- Cloudflare's own header comes first: Supabase sits behind Cloudflare, which sets it and overwrites any value a browser sends.
create or replace function public.request_ip_hash()
returns text
language plpgsql
stable
set search_path = ''
as $$
declare
  v_headers jsonb;
  v_ip text;
  v_inet inet;
begin
  if auth.uid() is not null and not coalesce((auth.jwt()->>'is_anonymous')::boolean, false)
     and coalesce(auth.jwt()->>'client_id', '') <> '' then
    return encode(sha256(convert_to('vm-hold:user:' || auth.uid()::text, 'UTF8')), 'hex');
  end if;
  begin
    v_headers := nullif(current_setting('request.headers', true), '')::jsonb;
  exception when others then
    return null;
  end;
  if v_headers is null then return null; end if;
  v_ip := nullif(btrim(coalesce(v_headers->>'cf-connecting-ip', '')), '');
  if v_ip is null then
    v_ip := nullif(btrim(split_part(coalesce(v_headers->>'x-forwarded-for', ''), ',', 1)), '');
  end if;
  if v_ip is null then return null; end if;
  begin
    v_inet := v_ip::inet;
    if family(v_inet) = 6 then v_inet := network(set_masklen(v_inet, 64)); end if;
    v_ip := host(v_inet);
  exception when others then
    v_ip := lower(v_ip);
  end;
  return encode(sha256(convert_to('vm-hold:' || v_ip, 'UTF8')), 'hex');
end;
$$;

revoke all on function public.request_ip_hash() from public, anon, authenticated;

-- Refuses a new hold when this connection (or account) already holds 4 other times. Called after the browser's own holds were let go.
create or replace function public.hold_ip_limit_check(p_ip_hash text)
returns void
language plpgsql
set search_path = ''
as $$
begin
  if p_ip_hash is null then return; end if;
  -- Two requests from one connection at the same moment must not both pass the limit.
  perform pg_advisory_xact_lock(hashtext('booking-hold-ip:' || p_ip_hash));
  if (select count(*) from public.booking_holds h
      where h.holder_ip_hash = p_ip_hash and h.status = 'active' and h.expires_at > now()) >= 4 then
    raise exception 'Several times are already being held for you. Please finish that booking first, or try again in 20 minutes.'
      using errcode = '22023';
  end if;
end;
$$;

revoke all on function public.hold_ip_limit_check(text) from public, anon, authenticated;

create or replace function public.create_booking_hold(
  p_date date,
  p_start_minutes integer,
  p_treatment_duration_minutes integer,
  p_client_key text
)
returns table (
  hold_id uuid,
  hold_token uuid,
  expires_at timestamptz
)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_now timestamptz := now();
  v_client_key text := btrim(coalesce(p_client_key, ''));
  v_london_today date := (now() at time zone 'Europe/London')::date;
  v_london_now_minutes integer := (
    extract(hour from now() at time zone 'Europe/London')::integer * 60
    + extract(minute from now() at time zone 'Europe/London')::integer
  );
  v_existing_hold_id uuid;
  v_hold public.booking_holds%rowtype;
  v_ip_hash text := public.request_ip_hash();
begin
  if (
    length(v_client_key) < 20
    or length(v_client_key) > 120
    or v_client_key !~ '^[A-Za-z0-9:_-]+$'
  ) then
    raise exception 'A valid booking hold client key is required'
      using errcode = '22023';
  end if;

  if p_date is null then
    raise exception 'Booking date is required' using errcode = '22023';
  end if;

  if p_date < v_london_today then
    raise exception 'Booking hold date cannot be in the past'
      using errcode = '22023';
  end if;

  if p_date > v_london_today + public.business_setting_int('booking_horizon_days', 40) then
    raise exception '%', format('Online appointments can currently be arranged up to %s days ahead. Please choose an earlier date.', public.business_setting_int('booking_horizon_days', 40))
      using errcode = '22023';
  end if;

  if p_start_minutes is null or p_start_minutes not between 0 and 1439 then
    raise exception 'Start time is invalid' using errcode = '22023';
  end if;

  if (
    p_treatment_duration_minutes is null
    or p_treatment_duration_minutes < 60
    or p_treatment_duration_minutes > 240
    or mod(p_treatment_duration_minutes, 30) <> 0
  ) then
    raise exception 'Booking hold duration is invalid'
      using errcode = '22023';
  end if;

  if p_start_minutes + p_treatment_duration_minutes > 1440 then
    raise exception 'Booking hold time range is invalid'
      using errcode = '22023';
  end if;

  if ((p_date + make_interval(mins => p_start_minutes)) at time zone 'Europe/London') < clock_timestamp() + make_interval(mins => public.business_setting_int('minimum_notice_minutes', 120)) then
    raise exception '%', format('Online appointments need at least %s notice. Please choose a later time.', public.notice_text(public.business_setting_int('minimum_notice_minutes', 120)))
      using errcode = '23P01';
  end if;

  -- A browser client key is the pre-auth idempotency identity. Serialize it so
  -- double-clicks/retries cannot create multiple simultaneous holds.
  perform pg_advisory_xact_lock(hashtext('booking-hold-client:' || v_client_key));

  -- Serialize scheduling writes by business date. Booking finalization,
  -- rescheduling and admin scheduling RPCs must take the same date lock.
  perform pg_advisory_xact_lock(42420, hashtext(p_date::text));

  select h.id
  into v_existing_hold_id
  from public.booking_holds h
  where h.client_key = v_client_key
    and h.status = 'active'
    and h.expires_at > v_now
    and h.date = p_date
    and h.start_minutes = p_start_minutes
    and h.treatment_duration_minutes = p_treatment_duration_minutes
    and h.travel_buffer_minutes = 60
  order by h.created_at desc
  limit 1
  for update;

  -- Retries keep the same token, deadline and extension allowance. They must
  -- not provide another way to renew a reservation indefinitely.
  if v_existing_hold_id is not null then
    return query select h.id, h.hold_token, h.expires_at
      from public.booking_holds h where h.id = v_existing_hold_id;
    return;
  end if;

  -- Own current hold must not block moving or refreshing the selection.
  update public.booking_holds as h
  set
    status = 'released',
    expires_at = least(h.expires_at, v_now)
  where h.client_key = v_client_key
    and h.status = 'active'
    and h.expires_at > v_now;

  -- At most 4 times held at once from one internet connection (ADR-118).
  perform public.hold_ip_limit_check(v_ip_hash);

  if not exists (
    select 1
    from public.compute_booking_availability(
      p_date,
      p_treatment_duration_minutes,
      v_now,
      60
    ) a
    where a.start_minutes = p_start_minutes
  ) then
    raise exception 'Requested time is no longer available'
      using errcode = '23P01';
  end if;

  insert into public.booking_holds (
    client_id,
    client_key,
    hold_token,
    date,
    start_minutes,
    treatment_duration_minutes,
    travel_buffer_minutes,
    expires_at,
    status,
    holder_ip_hash
  )
  values (
    null,
    v_client_key,
    gen_random_uuid(),
    p_date,
    p_start_minutes,
    p_treatment_duration_minutes,
    60,
    v_now + interval '20 minutes',
    'active',
    v_ip_hash
  )
  returning * into v_hold;

  hold_id := v_hold.id;
  hold_token := v_hold.hold_token;
  expires_at := v_hold.expires_at;
  return next;
end;
$$;

revoke all on function public.create_booking_hold(date, integer, integer, text) from public;
grant execute on function public.create_booking_hold(date, integer, integer, text) to anon, authenticated;

create or replace function public.create_offer_hold(p_code text, p_client_key text)
returns table (hold_id uuid, hold_token uuid, expires_at timestamptz)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_key text := btrim(coalesce(p_client_key, '')); v_offer public.slot_offers%rowtype; v_hold public.booking_holds%rowtype; v_now timestamptz := now();
  v_ip_hash text := public.request_ip_hash();
begin
  if length(v_key) < 20 or length(v_key) > 120 or v_key !~ '^[A-Za-z0-9:_-]+$' then
    raise exception 'A valid booking hold client key is required' using errcode = '22023';
  end if;
  select * into v_offer from public.slot_offers o where o.code = upper(btrim(coalesce(p_code, '')));
  if not found then raise exception 'Sorry, this special offer link does not work. Please check it with Vadim.' using errcode = '22023'; end if;
  -- The same lock order as create_booking_hold: browser key, then date.
  perform pg_advisory_xact_lock(hashtext('booking-hold-client:' || v_key));
  perform pg_advisory_xact_lock(42420, hashtext(v_offer.date::text));
  select * into v_offer from public.slot_offers o where o.id = v_offer.id for update;
  if v_offer.status <> 'open' or v_offer.closes_at <= clock_timestamp() then
    raise exception 'Sorry, this special time is no longer available.' using errcode = '23P01';
  end if;
  -- A retry keeps the same hold.
  select h.* into v_hold from public.booking_holds h
   where h.client_key = v_key and h.status = 'active' and h.expires_at > v_now and h.slot_offer_id = v_offer.id
   order by h.created_at desc limit 1;
  if found then return query select v_hold.id, v_hold.hold_token, v_hold.expires_at; return; end if;
  -- The browser's other hold is let go, as when choosing another usual time.
  update public.booking_holds h set status = 'released', expires_at = least(h.expires_at, v_now)
   where h.client_key = v_key and h.status = 'active' and h.expires_at > v_now;
  -- At most 4 times held at once from one internet connection (ADR-118).
  perform public.hold_ip_limit_check(v_ip_hash);
  if public.admin_time_clash(v_offer.date, v_offer.start_minutes, v_offer.duration_minutes, v_now) then
    raise exception 'Sorry, this special time is no longer available.' using errcode = '23P01';
  end if;
  insert into public.booking_holds (client_id, client_key, hold_token, date, start_minutes, treatment_duration_minutes, travel_buffer_minutes, expires_at, status, slot_offer_id, holder_ip_hash)
  values (null, v_key, gen_random_uuid(), v_offer.date, v_offer.start_minutes, v_offer.duration_minutes, 60, v_now + interval '20 minutes', 'active', v_offer.id, v_ip_hash)
  returning * into v_hold;
  return query select v_hold.id, v_hold.hold_token, v_hold.expires_at;
end;
$$;

revoke all on function public.create_offer_hold(text, text) from public;
grant execute on function public.create_offer_hold(text, text) to anon, authenticated;

-- 2. Unused table permissions.
do $$
declare
  t record;
  v_privs text := 'truncate, references, trigger';
begin
  -- MAINTAIN exists from PostgreSQL 17.
  if current_setting('server_version_num')::integer >= 170000 then v_privs := v_privs || ', maintain'; end if;
  for t in select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
           where n.nspname = 'public' and c.relkind in ('r', 'p') loop
    execute format('revoke %s on table public.%I from anon, authenticated', v_privs, t.relname);
  end loop;
end;
$$;

-- Tables made later start without them too.
do $$
begin
  execute 'alter default privileges in schema public revoke truncate, references, trigger'
    || case when current_setting('server_version_num')::integer >= 170000 then ', maintain' else '' end
    || ' on tables from anon, authenticated';
end;
$$;
