-- Talk to Claude (ADR-137): Vadim runs his diary by telling his own Claude what to do.
-- Run it AFTER 20270109100000_alarms_and_two_step.sql, which it builds on. Safe to run while clients are booking.
--
-- The security, in one place. A sign-in given to an assistant (its token names the assistant in "client_id") is never the Admin, whatever
-- account it is for: is_booking_admin() says no to it. The only door is admin_assistant_call, which
--   1. wants the Admin's account, with two-step sign-in on;
--   2. wants a connection the Admin allowed on the consent page, signed in with the code from the phone, and not ended since;
--   3. does only what is in its fixed list, and gives back only the facts each action needs (never health answers, private notes or ways in);
--   4. counts: 400 look-ups an hour, 20 changes a day, and every change is written down where the Admin can read it.

-- ---------------------------------------------------------------------------------------------
-- 1. Who may connect
-- ---------------------------------------------------------------------------------------------

-- The assistant the Admin allowed. At most one at a time: allowing a new one ends the old one.
create table public.admin_assistant_connections (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  client_id text not null,
  connected_at timestamptz not null default clock_timestamp(),
  last_used_at timestamptz not null default clock_timestamp(),
  ended_at timestamptz
);
create unique index admin_assistant_one_live on public.admin_assistant_connections (user_id) where ended_at is null;

-- What it changed. The client's name is not kept here (it is read from the booking when the list is shown), so a deleted client leaves nothing.
create table public.admin_assistant_changes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  request_id uuid not null,
  action text not null,
  summary text not null,
  booking_id uuid references public.bookings(id) on delete set null,
  result jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default clock_timestamp(),
  constraint admin_assistant_changes_once unique (user_id, request_id)
);
create index admin_assistant_changes_recent on public.admin_assistant_changes (user_id, created_at desc);
create index admin_assistant_changes_booking on public.admin_assistant_changes (booking_id) where booking_id is not null;

alter table public.admin_assistant_connections enable row level security;
alter table public.admin_assistant_changes enable row level security;
revoke all on table public.admin_assistant_connections, public.admin_assistant_changes from public, anon, authenticated;
grant select, insert, update, delete on table public.admin_assistant_connections, public.admin_assistant_changes to service_role;

-- Warnings about the assistant go the way the app's other warnings go (ADR-131).
alter table public.system_alerts drop constraint system_alerts_kind_valid;
alter table public.system_alerts add constraint system_alerts_kind_valid check (kind in ('page_crash', 'message_failed', 'calendar', 'sender_job', 'assistant'));

-- Every Admin action and every Admin-only row asks this function. An assistant's sign-in is not the Admin, except inside admin_assistant_call,
-- which says so for the length of its own transaction. For everyone else it answers as 20270109100000 made it.
create or replace function public.is_booking_admin()
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (select 1 from public.admin_users where user_id = auth.uid())
    and case when coalesce(auth.jwt() ->> 'client_id', '') <> '' then coalesce(current_setting('app.admin_assistant', true), '') = 'on'
      else coalesce(auth.jwt() ->> 'aal', '') = 'aal2'
        or not exists (select 1 from auth.mfa_factors f where f.user_id = auth.uid() and f.status = 'verified') end;
$$;

create function public.admin_has_two_step(p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from auth.mfa_factors f where f.user_id = p_user_id and f.status = 'verified');
$$;

-- The Admin's own sign-in, never an assistant's.
create function public.require_admin_in_person()
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform public.require_booking_admin();
  if coalesce(auth.jwt() ->> 'client_id', '') <> '' then raise exception 'Admin authorization required' using errcode = '42501'; end if;
end;
$$;

-- Pressed on the consent page. Anyone can register an assistant and call it Claude; where it sends the sign-in to is what proves it.
create function public.admin_allow_assistant(p_client_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_redirects text;
begin
  perform public.require_admin_in_person();
  if coalesce(auth.jwt() ->> 'aal', '') <> 'aal2' or not public.admin_has_two_step(auth.uid()) then
    raise exception 'Turn on two-step sign-in first' using errcode = '22023';
  end if;
  select c.redirect_uris into v_redirects from auth.oauth_clients c where c.id = p_client_id and c.deleted_at is null;
  if coalesce(btrim(v_redirects), '') = ''
    or exists (select 1 from unnest(string_to_array(v_redirects, ',')) r where btrim(r) !~ '^https://claude\.(ai|com)/') then
    raise exception 'Only Claude can be connected to the Admin' using errcode = '22023';
  end if;
  update public.admin_assistant_connections set ended_at = clock_timestamp() where user_id = auth.uid() and ended_at is null;
  insert into public.admin_assistant_connections(user_id, client_id) values (auth.uid(), p_client_id::text);
  perform public.raise_system_alert('assistant', 'connected:' || clock_timestamp()::text, 'Claude was connected to your Admin',
    'If this was you, there is nothing to do. If it was not, open More, Talk to Claude, press Disconnect, then change your password.', '/admin/settings/talk-to-claude');
end;
$$;

-- The Claude he allowed asks to sign in once more (he pressed Connect again). He confirms it on the page, and is told.
create function public.admin_reconnect_assistant()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.require_admin_in_person();
  if coalesce(auth.jwt() ->> 'aal', '') <> 'aal2' or not public.admin_has_two_step(auth.uid()) then
    raise exception 'Turn on two-step sign-in first' using errcode = '22023';
  end if;
  if not exists (select 1 from public.admin_assistant_connections where user_id = auth.uid() and ended_at is null and last_used_at > now() - interval '30 days') then
    raise exception 'Claude is not connected' using errcode = '22023';
  end if;
  perform public.raise_system_alert('assistant', 'again:' || clock_timestamp()::text, 'Claude signed in to your Admin again',
    'If this was you, there is nothing to do. If it was not, open More, Talk to Claude, press Disconnect, then change your password.', '/admin/settings/talk-to-claude');
end;
$$;

create function public.admin_disconnect_assistant()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.require_admin_in_person();
  update public.admin_assistant_connections set ended_at = clock_timestamp() where user_id = auth.uid() and ended_at is null;
end;
$$;

create function public.assistant_day_start()
returns timestamptz
language sql
stable
set search_path = ''
as $$ select date_trunc('day', now() at time zone 'Europe/London') at time zone 'Europe/London'; $$;
create function public.assistant_daily_limit() returns integer language sql immutable set search_path = '' as $$ select 20; $$;

-- What More, Talk to Claude shows.
create function public.admin_assistant_status()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_live public.admin_assistant_connections%rowtype;
begin
  perform public.require_admin_in_person();
  select * into v_live from public.admin_assistant_connections where user_id = auth.uid() and ended_at is null;
  return jsonb_build_object(
    'two_step', public.admin_has_two_step(auth.uid()),
    'connected', v_live.id is not null and v_live.last_used_at > now() - interval '30 days',
    'expired', v_live.id is not null and v_live.last_used_at <= now() - interval '30 days',
    'client_id', v_live.client_id, 'connected_at', v_live.connected_at, 'last_used_at', v_live.last_used_at,
    'daily_limit', public.assistant_daily_limit(),
    'changes_today', (select count(*) from public.admin_assistant_changes c where c.user_id = auth.uid() and c.created_at >= public.assistant_day_start()),
    'recent', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'at', x.created_at, 'summary', x.summary, 'booking_id', x.booking_id, 'client', x.client) order by x.created_at desc)
      from (select c.id, c.created_at, c.summary, c.booking_id, nullif(btrim(concat_ws(' ', k.first_name, k.last_name)), '') as client
              from public.admin_assistant_changes c left join public.bookings b on b.id = c.booking_id left join public.clients k on k.id = b.client_id
             where c.user_id = auth.uid() order by c.created_at desc limit 20) x), '[]'::jsonb));
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- 2. What it can look up
-- ---------------------------------------------------------------------------------------------

create function public.assistant_day_words(p_date date) returns text language sql immutable set search_path = ''
as $$ select to_char(p_date, 'FMDy FMDD Mon'); $$;
create function public.assistant_clock(p_minutes integer) returns text language sql immutable set search_path = ''
as $$ select lpad((p_minutes / 60)::text, 2, '0') || ':' || lpad((p_minutes % 60)::text, 2, '0'); $$;

-- How alike two names sound when typed by a microphone: the share of letter pairs they have in common (1 is the same).
create function public.assistant_alike(p_a text, p_b text)
returns numeric
language sql
immutable
set search_path = ''
as $$
  with a as (select distinct substr(' ' || lower(p_a) || ' ', g, 2) as pair from generate_series(1, length(p_a) + 1) g),
       b as (select distinct substr(' ' || lower(p_b) || ' ', g, 2) as pair from generate_series(1, length(p_b) + 1) g)
  select 2.0 * (select count(*) from a join b using (pair)) / greatest((select count(*) from a) + (select count(*) from b), 1);
$$;

-- A few clients by name or phone: enough to tell two people apart, nothing more.
create function public.assistant_find_clients(p_args jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_query text := lower(btrim(coalesce(p_args ->> 'query', '')));
  v_digits text := regexp_replace(coalesce(p_args ->> 'query', ''), '[^0-9]', '', 'g');
  v_words text[];
  v_ids uuid[];
  v_guess boolean := false;
begin
  if length(v_query) not between 2 and 120 then raise exception 'Give the client''s name or phone number.' using errcode = '22023'; end if;
  if length(v_digits) >= 7 then
    v_ids := array(select c.id from public.clients c where c.normalized_phone like '%' || right(v_digits, 9) order by c.updated_at desc limit 6);
  else
    v_words := regexp_split_to_array(v_query, '\s+');
    v_ids := array(select c.id from public.clients c
      where not exists (select 1 from unnest(v_words) w where not exists (
        select 1 from regexp_split_to_table(lower(concat_ws(' ', c.first_name, c.last_name)), '[\s-]+') n where starts_with(n, w)))
      order by c.updated_at desc limit 6);
    if cardinality(v_ids) = 0 then
      v_guess := true;
      v_ids := array(select x.id from (select c.id, (select min(best) from (select (select max(public.assistant_alike(w, n))
          from regexp_split_to_table(concat_ws(' ', c.first_name, c.last_name), '[\s-]+') n) as best from unnest(v_words) w) each_word) as score
        from public.clients c) x where x.score >= 0.45 order by x.score desc limit 4);
    end if;
  end if;
  return jsonb_build_object('only_similar', v_guess and cardinality(v_ids) > 0, 'clients', coalesce((
    select jsonb_agg(jsonb_build_object('client_id', c.id, 'name', btrim(concat_ws(' ', c.first_name, c.last_name)),
      'area', (select b.service_area_name_snapshot from public.bookings b where b.client_id = c.id order by b.date desc limit 1),
      'last_booking', (select max(b.date) from public.bookings b where b.client_id = c.id and b.booking_status <> 'cancelled')) order by array_position(v_ids, c.id))
    from public.clients c where c.id = any(v_ids)), '[]'::jsonb));
end;
$$;

-- One client, ready to book: addresses (without the way in), what they usually have, how they last paid, what is coming up.
create function public.assistant_client(p_client_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  c public.clients%rowtype;
  v_last public.bookings%rowtype;
begin
  select * into c from public.clients where id = p_client_id;
  if not found then raise exception 'That client was not found.' using errcode = '22023'; end if;
  select * into v_last from public.bookings b where b.client_id = c.id and b.booking_status <> 'cancelled' order by b.date desc, b.start_minutes desc limit 1;
  return jsonb_build_object('client_id', c.id, 'first_name', c.first_name, 'last_name', c.last_name, 'name', btrim(concat_ws(' ', c.first_name, c.last_name)),
    'has_email', c.email is not null, 'no_minimum', coalesce(c.no_minimum_booking, false),
    'addresses', coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'address', a.address, 'is_default', a.is_default) order by a.is_default desc, a.created_at desc)
      from public.client_addresses a where a.client_id = c.id), '[]'::jsonb),
    'last', case when v_last.id is not null then jsonb_build_object('date', v_last.date, 'address_id', v_last.saved_address_id, 'address', v_last.address_snapshot, 'area_id', v_last.service_area_id,
      'method', (select p.method from public.booking_payments p where p.booking_id = v_last.id),
      'sessions', (select jsonb_agg(jsonb_build_object('service_id', s.service_id, 'minutes', s.duration_minutes) order by s.position) from public.booking_sessions s where s.booking_id = v_last.id)) end,
    'upcoming', coalesce((select jsonb_agg(jsonb_build_object('reference', b.booking_reference, 'date', b.date, 'start', b.start_minutes, 'minutes', b.treatment_duration_minutes) order by b.date, b.start_minutes)
      from public.bookings b where b.client_id = c.id and b.date >= (now() at time zone 'Europe/London')::date
        and b.booking_status in ('awaiting_transfer', 'awaiting_payment_verification', 'awaiting_cash_approval', 'confirmed')), '[]'::jsonb));
end;
$$;

-- One booking, by its reference: what is needed to change it, cancel it, or write the message that goes with it.
create function public.assistant_booking(p_reference text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  b public.bookings%rowtype;
begin
  select * into b from public.bookings x where x.booking_reference = upper(btrim(p_reference));
  if not found then raise exception 'There is no booking with that reference.' using errcode = '22023'; end if;
  return jsonb_build_object('id', b.id, 'booking_reference', b.booking_reference, 'client_id', b.client_id, 'date', b.date, 'start_minutes', b.start_minutes,
    'treatment_duration_minutes', b.treatment_duration_minutes, 'booking_status', b.booking_status, 'total_gbp', b.total_gbp, 'balance_due_gbp', b.balance_due_gbp,
    'refund_due_gbp', b.refund_due_gbp, 'late_fee_due_gbp', b.late_fee_due_gbp, 'address_snapshot', b.address_snapshot, 'area', b.service_area_name_snapshot,
    'area_check', b.area_check, 'health_check', case when b.health_check = 'ask' then 'ask' end, 'updated_at', b.updated_at, 'in_series', b.series_id is not null,
    'clients', (select jsonb_build_object('first_name', c.first_name, 'last_name', c.last_name, 'phone', c.phone, 'has_email', c.email is not null) from public.clients c where c.id = b.client_id),
    'booking_sessions', (select jsonb_agg(jsonb_build_object('id', s.id, 'position', s.position, 'service_id', s.service_id, 'duration_minutes', s.duration_minutes,
      'service_name_snapshot', s.service_name_snapshot, 'recipient_name', s.recipient_name, 'unit_price_gbp', s.unit_price_gbp) order by s.position) from public.booking_sessions s where s.booking_id = b.id),
    'booking_payments', (select jsonb_build_object('method', p.method, 'status', p.status, 'amount_gbp', p.amount_gbp, 'updated_at', p.updated_at) from public.booking_payments p where p.booking_id = b.id));
end;
$$;

-- His diary, day by day: hours, bookings, time off and open offers.
create function public.assistant_diary(p_from date, p_to date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 31 then raise exception 'Ask for up to a month at a time.' using errcode = '22023'; end if;
  return (select jsonb_agg(jsonb_build_object('date', d.day, 'working', h.available,
      'usually_off', not exists (select 1 from public.working_hours w where w.weekday = extract(isodow from d.day)::smallint and w.available), 'start', h.start_minutes, 'end', h.end_minutes,
      'bookings', coalesce((select jsonb_agg(jsonb_build_object('reference', b.booking_reference, 'client', btrim(concat_ws(' ', c.first_name, c.last_name)), 'start', b.start_minutes,
          'minutes', b.treatment_duration_minutes, 'area', b.service_area_name_snapshot, 'address', b.address_snapshot, 'status', b.booking_status, 'payment', p.status, 'method', p.method, 'total_gbp', b.total_gbp) order by b.start_minutes)
        from public.bookings b join public.clients c on c.id = b.client_id left join public.booking_payments p on p.booking_id = b.id
        where b.date = d.day and b.booking_status <> 'cancelled'), '[]'::jsonb),
      'time_off', coalesce((select jsonb_agg(jsonb_build_object('title', nullif(btrim(k.title), ''), 'start', k.start_minutes, 'end', k.end_minutes, 'personal', k.kind = 'personal_event') order by k.start_minutes)
        from public.calendar_blocks k where k.date = d.day and k.kind in ('blocked', 'personal_event')), '[]'::jsonb),
      'kept_free', coalesce((select jsonb_agg(jsonb_build_object('start', k.start_minutes, 'end', k.end_minutes) order by k.start_minutes)
        from public.calendar_blocks k where k.date = d.day and k.kind = 'series_hold'), '[]'::jsonb),
      'offers', coalesce((select jsonb_agg(jsonb_build_object('offer_id', o.id, 'start', o.start_minutes, 'minutes', o.duration_minutes, 'price_gbp', o.price_gbp) order by o.start_minutes)
        from public.slot_offers o where o.date = d.day and o.status = 'open' and o.closes_at > now()), '[]'::jsonb)) order by d.day)
    from (select g::date as day from generate_series(p_from::timestamp, p_to::timestamp, interval '1 day') g) d cross join lateral public.day_hours(d.day) h);
end;
$$;

-- The usual start times for a length, over up to two weeks.
create function public.assistant_free_times(p_from date, p_to date, p_minutes integer)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_today date := (now() at time zone 'Europe/London')::date;
begin
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 13 or p_from < v_today or p_to > v_today + 365 then
    raise exception 'Ask for up to two weeks at a time, from today on.' using errcode = '22023';
  end if;
  if p_minutes is null or p_minutes not between 60 and 240 or p_minutes % 30 <> 0 then raise exception 'A visit is 60 to 240 minutes.' using errcode = '22023'; end if;
  return (select jsonb_agg(jsonb_build_object('date', g::date, 'starts', coalesce((select jsonb_agg(a.start_minutes order by a.start_minutes)
      from public.compute_booking_availability_core(g::date, p_minutes, clock_timestamp(), 60, null, null, false) a), '[]'::jsonb)) order by g)
    from generate_series(p_from::timestamp, p_to::timestamp, interval '1 day') g);
end;
$$;

-- Income for a week, month, year or tax year, and who still owes. Totals only, as on the Income page.
create function public.assistant_money(p_args jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_summary jsonb := public.admin_income_summary(p_args ->> 'kind', (p_args ->> 'date')::date);
begin
  return jsonb_build_object('from', v_summary -> 'from', 'to', v_summary -> 'to', 'total_gbp', v_summary -> 'total_gbp', 'previous_gbp', v_summary -> 'previous_gbp',
    'bank_gbp', v_summary -> 'bank_gbp', 'cash_gbp', v_summary -> 'cash_gbp', 'gift_gbp', v_summary -> 'gift_gbp', 'bookings', v_summary -> 'bookings',
    'average_gbp', v_summary -> 'average_gbp', 'still_to_come_gbp', v_summary -> 'still_to_come_gbp',
    'owed', coalesce((select jsonb_agg(jsonb_build_object('client', o.client_name, 'date', o.date, 'amount_gbp', o.amount_gbp, 'reason', o.reason) order by o.date) from public.money_owed_lines() o), '[]'::jsonb));
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- 3. Time off
-- ---------------------------------------------------------------------------------------------

-- The stretches asked for, checked: [{"from","from_minutes","to","to_minutes"}].
create function public.assistant_ranges(p_ranges jsonb)
returns table (start_date date, start_minutes integer, end_date date, end_minutes integer)
language plpgsql
stable
set search_path = ''
as $$
declare
  v_today date := (now() at time zone 'Europe/London')::date;
begin
  if jsonb_typeof(p_ranges) is distinct from 'array' or jsonb_array_length(p_ranges) not between 1 and 31 then
    raise exception 'Give between 1 and 31 days or stretches of time.' using errcode = '22023';
  end if;
  return query select (r ->> 'from')::date, (r ->> 'from_minutes')::integer, (r ->> 'to')::date, (r ->> 'to_minutes')::integer from jsonb_array_elements(p_ranges) r;
  if exists (select 1 from jsonb_array_elements(p_ranges) r where (r ->> 'from') is null or (r ->> 'to') is null or (r ->> 'from_minutes') is null or (r ->> 'to_minutes') is null
      or (r ->> 'from')::date < v_today or (r ->> 'to')::date > v_today + 730 or (r ->> 'to')::date - (r ->> 'from')::date > 366) then
    raise exception 'Time off runs from today up to two years ahead, a year at most at a time.' using errcode = '22023';
  end if;
end;
$$;

-- What is already in the time asked for: bookings (with the hour of travel either side), open offers, and time off already there.
create function public.assistant_time_off_check(p_ranges jsonb)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with r as (select * from public.assistant_ranges(p_ranges))
  select jsonb_build_object(
    'bookings', coalesce((select jsonb_agg(to_jsonb(x) order by x.date, x.start) from (
      select distinct b.booking_reference as reference, c.client_name as client, c.date, c.start_minutes as start, c.treatment_duration_minutes as minutes
      from r cross join lateral public.admin_block_range_conflicts(r.start_date, r.start_minutes, r.end_date, r.end_minutes) c join public.bookings b on b.id = c.booking_id) x), '[]'::jsonb),
    'offers', coalesce((select jsonb_agg(distinct jsonb_build_object('offer_id', o.id, 'date', o.date, 'start', o.start_minutes, 'minutes', o.duration_minutes))
      from r join public.slot_offers o on o.date between r.start_date and r.end_date and o.status = 'open' and o.closes_at > now()
        and o.start_minutes < case when o.date = r.end_date then r.end_minutes else 1440 end and o.start_minutes + o.duration_minutes > case when o.date = r.start_date then r.start_minutes else 0 end), '[]'::jsonb),
    'already_off', coalesce((select jsonb_agg(distinct jsonb_build_object('date', k.date, 'start', k.start_minutes, 'end', k.end_minutes, 'title', nullif(btrim(k.title), '')))
      from r join public.calendar_blocks k on k.date between r.start_date and r.end_date and k.kind in ('blocked', 'personal_event')
        and k.start_minutes < case when k.date = r.end_date then r.end_minutes else 1440 end and k.end_minutes > case when k.date = r.start_date then r.start_minutes else 0 end), '[]'::jsonb));
$$;

-- Opens time again, for whole days (no times given) or the same hours on each day. Time off that only partly covers it keeps the rest of itself:
-- a holiday with a day opened in the middle becomes two. A day that was a day off gets its usual hours back, or the hours asked for.
create function public.assistant_open_time(p_args jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_from date := (p_args ->> 'from')::date;
  v_to date := (p_args ->> 'to')::date;
  v_start integer := (p_args ->> 'from_minutes')::integer;
  v_end integer := (p_args ->> 'to_minutes')::integer;
  v_whole boolean := v_start is null and v_end is null;
  v_today date := (now() at time zone 'Europe/London')::date;
  v_day date;
  v_block public.calendar_blocks%rowtype;
  v_later uuid;
  v_hours record;
  v_open integer[];
begin
  if v_from is null or v_to is null or v_to < v_from or v_to - v_from > 61 or v_from < v_today then
    raise exception 'Choose days from today on, two months at most at a time.' using errcode = '22023';
  end if;
  if not v_whole and (v_start is null or v_end is null or v_start not between 0 and 1410 or v_end not between 30 and 1440 or v_start % 30 <> 0 or v_end % 30 <> 0 or v_end <= v_start) then
    raise exception 'Give a start and an end, each on the hour or half hour.' using errcode = '22023';
  end if;
  for v_day in select g::date from generate_series(v_from::timestamp, v_to::timestamp, interval '1 day') g order by g loop
    perform pg_advisory_xact_lock(42420, hashtext(v_day::text));
    for v_block in select * from public.calendar_blocks k where k.date = v_day and k.kind in ('blocked', 'personal_event')
        and k.start_minutes < coalesce(v_end, 1440) and k.end_minutes > coalesce(v_start, 0) for update loop
      -- Everything after the opened time becomes its own stretch of time off.
      v_later := gen_random_uuid();
      update public.calendar_blocks k set group_id = v_later where k.group_id = v_block.group_id and k.date > v_day;
      if not v_whole and v_block.end_minutes > v_end then
        insert into public.calendar_blocks(group_id, date, start_minutes, end_minutes, kind, title, notes, color_key, created_by)
        values (v_later, v_day, v_end, v_block.end_minutes, v_block.kind, v_block.title, v_block.notes, v_block.color_key, v_block.created_by);
      end if;
      if not v_whole and v_block.start_minutes < v_start then update public.calendar_blocks k set end_minutes = v_start where k.id = v_block.id;
      else delete from public.calendar_blocks k where k.id = v_block.id; end if;
    end loop;
    select * into v_hours from public.day_hours(v_day);
    if v_whole then
      if not v_hours.available then
        if not exists (select 1 from public.working_hours w where w.weekday = extract(isodow from v_day)::smallint and w.available) then
          -- His usual day off inside a holiday stays a day off.
          continue when v_from < v_to;
          raise exception '%', format('You do not usually work on %s. Say which hours you want to work.', public.assistant_day_words(v_day)) using errcode = '22023';
        end if;
        delete from public.working_hours_overrides o where o.date = v_day;
      end if;
    else
      v_open := array(select g.start_minutes from public.day_grid(v_day) g where g.open or (g.locked is null and g.start_minutes >= v_start and g.start_minutes + 30 <= v_end));
      if exists (select 1 from public.day_grid(v_day) g where not g.open and g.start_minutes = any(v_open)) then perform public.admin_save_day_grid(v_day, v_open, false); end if;
    end if;
  end loop;
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- 4. The changes, and the one door
-- ---------------------------------------------------------------------------------------------

-- Makes one change and says what it did: {"summary", "booking_id", "result"}. Each goes through the same command as the Admin's own button.
create function public.assistant_change(p_action text, p_args jsonb, p_request_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_client uuid;
  v_request jsonb;
  v_made record;
  v_booking uuid;
  b public.bookings%rowtype;
  v_offer public.slot_offers%rowtype;
  v_range record;
  v_count integer := 0;
  v_words text := '';
  v_saved jsonb;
begin
  if p_action = 'book' then
    v_client := (p_args ->> 'client_id')::uuid;
    v_request := (p_args -> 'booking') - 'client_id' - 'past' - 'note';
    if coalesce(v_request ->> 'payment_arrangement', '') not in ('bank_pending', 'cash_appointment') then
      raise exception 'A booking made here is not paid yet: bank transfer or cash.' using errcode = '22023';
    end if;
    if v_client is null then
      select c.id into v_client from public.admin_create_client(p_args -> 'new_client', p_request_id) c;
      v_request := v_request || jsonb_build_object('address', null, 'saved_address_id', (select a.id from public.client_addresses a where a.client_id = v_client order by a.is_default desc limit 1));
    end if;
    select * into v_made from public.admin_create_booking(v_request || jsonb_build_object('client_id', v_client, 'any_time', true), p_request_id);
    select * into b from public.bookings x where x.id = v_made.booking_id;
    return jsonb_build_object('booking_id', b.id, 'result', jsonb_build_object('reference', b.booking_reference),
      'summary', format('%s: %s at %s, %s min', case when p_args ->> 'client_id' is null then 'New client and booking' else 'Booked' end, public.assistant_day_words(b.date), public.assistant_clock(b.start_minutes), b.treatment_duration_minutes));
  elsif p_action = 'cancel' then
    v_booking := public.admin_cancel_booking((p_args ->> 'booking_id')::uuid, p_request_id, (p_args ->> 'updated_at')::timestamptz, (p_args ->> 'payment_updated_at')::timestamptz,
      p_args ->> 'reason', p_args ->> 'asked_by', (p_args ->> 'fee_gbp')::numeric);
    select * into b from public.bookings x where x.id = v_booking;
    return jsonb_build_object('booking_id', b.id, 'result', jsonb_build_object('reference', b.booking_reference),
      'summary', format('Cancelled: %s at %s', public.assistant_day_words(b.date), public.assistant_clock(b.start_minutes)));
  elsif p_action = 'change' then
    v_booking := public.admin_edit_booking((p_args ->> 'booking_id')::uuid, p_request_id, (p_args ->> 'updated_at')::timestamptz, p_args -> 'sessions',
      null, null, false, coalesce((p_args ->> 'tell_client')::boolean, true), coalesce((p_args ->> 'lower_price')::boolean, false));
    select * into b from public.bookings x where x.id = v_booking;
    return jsonb_build_object('booking_id', b.id, 'result', jsonb_build_object('reference', b.booking_reference),
      'summary', format('Changed: %s at %s, now %s min', public.assistant_day_words(b.date), public.assistant_clock(b.start_minutes), b.treatment_duration_minutes));
  elsif p_action = 'time_off' then
    for v_range in select * from public.assistant_ranges(p_args -> 'ranges') order by 1, 2 loop
      perform public.admin_save_block_range(null, 'blocked', p_args ->> 'title', null, v_range.start_date, v_range.start_minutes, v_range.end_date, v_range.end_minutes);
      v_count := v_count + 1;
      if v_count <= 4 then
        v_words := v_words || case when v_count > 1 then ', ' else '' end || public.assistant_day_words(v_range.start_date)
          || case when v_range.start_minutes > 0 or (v_range.end_date = v_range.start_date and v_range.end_minutes < 1440) then ' ' || public.assistant_clock(v_range.start_minutes) else '' end
          || case when v_range.end_date > v_range.start_date then ' to ' || public.assistant_day_words(v_range.end_date) || case when v_range.end_minutes < 1440 then ' ' || public.assistant_clock(v_range.end_minutes) else '' end
                  when v_range.end_minutes < 1440 or v_range.start_minutes > 0 then ' to ' || public.assistant_clock(v_range.end_minutes) else '' end;
      end if;
    end loop;
    return jsonb_build_object('summary', 'Time off: ' || v_words || case when v_count > 4 then format(' and %s more', v_count - 4) else '' end);
  elsif p_action = 'open_time' then
    perform public.assistant_open_time(p_args);
    return jsonb_build_object('summary', 'Opened again: ' || public.assistant_day_words((p_args ->> 'from')::date)
      || case when p_args ->> 'to' <> p_args ->> 'from' then ' to ' || public.assistant_day_words((p_args ->> 'to')::date) else '' end
      || case when p_args ->> 'from_minutes' is not null then ', ' || public.assistant_clock((p_args ->> 'from_minutes')::integer) || ' to ' || public.assistant_clock((p_args ->> 'to_minutes')::integer) else '' end);
  elsif p_action = 'set_hours' then
    v_saved := public.admin_save_day_grid((p_args ->> 'date')::date, array(select jsonb_array_elements_text(p_args -> 'open')::integer), false);
    if not (v_saved ->> 'saved')::boolean then raise exception 'A client is booking a time that day right now. Try again in a few minutes.' using errcode = '22023'; end if;
    return jsonb_build_object('summary', format('Hours on %s: %s', public.assistant_day_words((p_args ->> 'date')::date),
      case when (v_saved ->> 'available')::boolean then public.assistant_clock((v_saved ->> 'start_minutes')::integer) || ' to ' || public.assistant_clock((v_saved ->> 'end_minutes')::integer) else 'day off' end));
  elsif p_action = 'offer' then
    v_offer := public.admin_create_slot_offer((p_args ->> 'date')::date, (p_args ->> 'start')::integer, (p_args ->> 'minutes')::integer, (p_args ->> 'price_gbp')::numeric,
      (p_args ->> 'closes_at')::timestamptz, coalesce((p_args ->> 'add_travel_fee')::boolean, false));
    return jsonb_build_object('summary', format('Offer: %s at %s, %s min, £%s', public.assistant_day_words(v_offer.date), public.assistant_clock(v_offer.start_minutes), v_offer.duration_minutes, v_offer.price_gbp),
      'result', jsonb_build_object('offer_id', v_offer.id, 'code', v_offer.code, 'date', v_offer.date, 'start_minutes', v_offer.start_minutes, 'duration_minutes', v_offer.duration_minutes,
        'price_gbp', v_offer.price_gbp, 'normal_price_gbp', v_offer.normal_price_gbp));
  elsif p_action = 'stop_offer' then
    v_offer := public.admin_stop_slot_offer((p_args ->> 'offer_id')::uuid);
    if v_offer.status <> 'stopped' then raise exception 'That offer has already been booked.' using errcode = '22023'; end if;
    return jsonb_build_object('summary', format('Offer stopped: %s at %s', public.assistant_day_words(v_offer.date), public.assistant_clock(v_offer.start_minutes)));
  end if;
  raise exception 'That cannot be done through Claude.' using errcode = '22023';
end;
$$;

-- The one door. A refusal is an answer, not an error, so that the warning it raises is kept.
create function public.admin_assistant_call(p_action text, p_args jsonb default '{}'::jsonb, p_request_id uuid default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_client text := coalesce(auth.jwt() ->> 'client_id', '');
  v_live public.admin_assistant_connections%rowtype;
  v_args jsonb := coalesce(p_args, '{}'::jsonb);
  v_data jsonb;
  v_done public.admin_assistant_changes%rowtype;
  v_today integer;
  v_asked integer;
begin
  if v_user is null or v_client = '' or not public.is_admin_account() then raise exception 'Admin authorization required' using errcode = '42501'; end if;
  if octet_length(v_args::text) > 16000 then raise exception 'That is too much at once.' using errcode = '22023'; end if;
  select * into v_live from public.admin_assistant_connections x where x.user_id = v_user and x.client_id = v_client and x.ended_at is null;
  if v_live.id is null then
    perform public.raise_system_alert('assistant', 'refused:' || v_client, 'An assistant tried to use your Admin and was stopped',
      'It was signed in as you, but it is not the Claude you connected. Nothing was shown or changed. If you have just disconnected or reconnected Claude, this is normal. If not, change your password.', '/admin/settings/talk-to-claude');
    return jsonb_build_object('refused', 'This Claude is not connected to the Admin. Vadim connects it again from More, Talk to Claude.');
  end if;
  if not public.admin_has_two_step(v_user) then return jsonb_build_object('refused', 'Two-step sign-in is off, so Claude cannot be used. Turn it on in More, Two-step sign-in.'); end if;
  if v_live.last_used_at <= now() - interval '30 days' then
    return jsonb_build_object('refused', 'This connection was not used for 30 days, so it has ended. Vadim presses Disconnect in More, Talk to Claude, then connects Claude again.');
  end if;
  -- One thing he asks for can take up to ten look-ups, so his limit is higher than a client's assistant has (note_ai_request).
  delete from public.ai_request_counts where user_id = v_user and window_start < date_trunc('hour', now()) - interval '1 day';
  insert into public.ai_request_counts as counts (user_id, window_start, requests) values (v_user, date_trunc('hour', now()), 1)
  on conflict (user_id, window_start) do update set requests = counts.requests + 1 returning requests into v_asked;
  if v_asked > 400 then
    perform public.raise_system_alert('assistant', 'busy', 'Claude looked up an unusual amount',
      'It made more than 400 look-ups in an hour, so it was stopped until the next hour. If you were not using Claude, open More, Talk to Claude and press Disconnect.', '/admin/settings/talk-to-claude');
    return jsonb_build_object('refused', 'Too many look-ups in the last hour. Try again in an hour, or use the app.');
  end if;
  update public.admin_assistant_connections set last_used_at = clock_timestamp() where id = v_live.id;

  -- From here to the end of this function, and no longer, this sign-in counts as the Admin.
  perform set_config('app.admin_assistant', 'on', true);
  case p_action
    -- Whether a change already said yes to was made (an answer that got lost on the way back).
    when 'done' then v_data := (select x.result || jsonb_build_object('already_done', true) from public.admin_assistant_changes x where x.user_id = v_user and x.request_id = p_request_id);
    when 'find_clients' then v_data := public.assistant_find_clients(v_args);
    when 'client' then v_data := public.assistant_client((v_args ->> 'client_id')::uuid);
    when 'booking' then v_data := public.assistant_booking(v_args ->> 'reference');
    when 'diary' then v_data := public.assistant_diary((v_args ->> 'from')::date, (v_args ->> 'to')::date);
    when 'free_times' then v_data := public.assistant_free_times((v_args ->> 'from')::date, (v_args ->> 'to')::date, (v_args ->> 'minutes')::integer);
    when 'money' then v_data := public.assistant_money(v_args);
    when 'day_times' then v_data := public.admin_booking_times((v_args ->> 'date')::date, (v_args ->> 'minutes')::integer, (v_args ->> 'booking_id')::uuid);
    when 'day_grid' then v_data := (select jsonb_agg(to_jsonb(g) order by g.start_minutes) from public.day_grid((v_args ->> 'date')::date) g);
    when 'quote' then v_data := (select to_jsonb(q) from public.admin_quote_booking((v_args ->> 'area_id')::uuid, v_args -> 'sessions', '{}'::uuid[], (v_args ->> 'client_id')::uuid) q);
    when 'cancel_terms' then v_data := public.admin_cancellation_terms((v_args ->> 'booking_id')::uuid)
      || jsonb_build_object('fee_gbp', public.admin_late_fee_preview((v_args ->> 'booking_id')::uuid, coalesce(v_args ->> 'asked_by', 'admin')));
    when 'change_plan' then v_data := public.admin_preview_booking_change((v_args ->> 'booking_id')::uuid, v_args -> 'sessions', coalesce((v_args ->> 'lower_price')::boolean, false));
    when 'time_off_check' then v_data := public.assistant_time_off_check(v_args -> 'ranges');
    when 'message_settings' then v_data := jsonb_build_object('bank', public.admin_bank_details(), 'wording', (select s.value from public.business_settings s where s.key = 'share_message'));
    else
      if p_request_id is null then raise exception 'That cannot be done through Claude.' using errcode = '22023'; end if;
      -- One change at a time, so the day's count is right and the same yes never counts twice.
      perform pg_advisory_xact_lock(42422, hashtext(v_user::text));
      select * into v_done from public.admin_assistant_changes x where x.user_id = v_user and x.request_id = p_request_id;
      if v_done.id is not null then
        perform set_config('app.admin_assistant', 'off', true);
        return jsonb_build_object('data', v_done.result || jsonb_build_object('already_done', true));
      end if;
      select count(*) into v_today from public.admin_assistant_changes x where x.user_id = v_user and x.created_at >= public.assistant_day_start();
      if v_today >= public.assistant_daily_limit() then
        perform set_config('app.admin_assistant', 'off', true);
        return jsonb_build_object('refused', format('Claude has made %s changes today, which is the most it may make in a day. Vadim can carry on in the app.', v_today));
      end if;
      v_data := public.assistant_change(p_action, v_args, p_request_id);
      insert into public.admin_assistant_changes(user_id, request_id, action, summary, booking_id, result)
      values (v_user, p_request_id, p_action, left(v_data ->> 'summary', 300), (v_data ->> 'booking_id')::uuid, coalesce(v_data -> 'result', '{}'::jsonb));
      if v_today + 1 = public.assistant_daily_limit() then
        perform public.raise_system_alert('assistant', 'limit:' || (now() at time zone 'Europe/London')::date, 'Claude has reached its limit for today',
          format('It made %s changes today and can make no more until tomorrow. You can see them all in More, Talk to Claude. If they were not yours, press Disconnect there.', v_today + 1), '/admin/settings/talk-to-claude');
      end if;
      v_data := coalesce(v_data -> 'result', '{}'::jsonb);
  end case;
  perform set_config('app.admin_assistant', 'off', true);
  return jsonb_build_object('data', v_data);
end;
$$;

revoke all on function public.admin_has_two_step(uuid) from public, anon, authenticated;
revoke all on function public.require_admin_in_person() from public, anon, authenticated;
revoke all on function public.assistant_day_start() from public, anon, authenticated;
revoke all on function public.assistant_daily_limit() from public, anon, authenticated;
revoke all on function public.assistant_day_words(date) from public, anon, authenticated;
revoke all on function public.assistant_clock(integer) from public, anon, authenticated;
revoke all on function public.assistant_alike(text, text) from public, anon, authenticated;
revoke all on function public.assistant_find_clients(jsonb) from public, anon, authenticated;
revoke all on function public.assistant_client(uuid) from public, anon, authenticated;
revoke all on function public.assistant_booking(text) from public, anon, authenticated;
revoke all on function public.assistant_diary(date, date) from public, anon, authenticated;
revoke all on function public.assistant_free_times(date, date, integer) from public, anon, authenticated;
revoke all on function public.assistant_money(jsonb) from public, anon, authenticated;
revoke all on function public.assistant_ranges(jsonb) from public, anon, authenticated;
revoke all on function public.assistant_time_off_check(jsonb) from public, anon, authenticated;
revoke all on function public.assistant_open_time(jsonb) from public, anon, authenticated;
revoke all on function public.assistant_change(text, jsonb, uuid) from public, anon, authenticated;
revoke all on function public.admin_allow_assistant(uuid) from public, anon;
revoke all on function public.admin_reconnect_assistant() from public, anon;
revoke all on function public.admin_disconnect_assistant() from public, anon;
revoke all on function public.admin_assistant_status() from public, anon;
revoke all on function public.admin_assistant_call(text, jsonb, uuid) from public, anon;
grant execute on function public.admin_allow_assistant(uuid) to authenticated;
grant execute on function public.admin_reconnect_assistant() to authenticated;
grant execute on function public.admin_disconnect_assistant() to authenticated;
grant execute on function public.admin_assistant_status() to authenticated;
grant execute on function public.admin_assistant_call(text, jsonb, uuid) to authenticated;

-- ---------------------------------------------------------------------------------------------
-- 5. Time off in Google Calendar too
-- ---------------------------------------------------------------------------------------------

-- The calendar copy works by an id and what it should show. Blocked time and personal events join it under their group's id, and a day marked as
-- a day off under an id made from its date. One that has passed is left in Google as it is, and older ones are not put in now.
alter table public.calendar_sync_events drop constraint calendar_sync_events_kind_valid;
alter table public.calendar_sync_events add constraint calendar_sync_events_kind_valid check (kind in ('booking', 'travel', 'time_off'));

create function public.day_off_calendar_id(p_date date) returns uuid language sql immutable security definer set search_path = ''
as $$ select md5('day-off:' || to_char(p_date, 'YYYY-MM-DD'))::uuid; $$;
revoke all on function public.day_off_calendar_id(date) from public, anon, authenticated;

create or replace function public.calendar_desired_events(p_from date default null, p_to date default null, p_booking_ids uuid[] default null)
returns table (booking_id uuid, kind text, google_event_id text, title text, starts_at timestamptz, ends_at timestamptz, description text, location text, content_hash text)
language sql
stable
security definer
set search_path = ''
as $$
  with shown as (
    select b.id, b.travel_buffer_minutes,
      (b.date::timestamp + make_interval(mins => b.start_minutes)) at time zone 'Europe/London' as starts_at,
      (b.date::timestamp + make_interval(mins => b.start_minutes + b.treatment_duration_minutes)) at time zone 'Europe/London' as ends_at,
      case b.booking_status
        when 'confirmed' then 'Massage – '
        when 'awaiting_transfer' then '⏳ Awaiting payment – '
        when 'awaiting_payment_verification' then '⏳ Payment being checked – '
        when 'awaiting_cash_approval' then '⏳ Awaiting cash approval – '
        when 'completed' then '✓ Massage – '
        when 'no_show' then 'No-show – '
      end || coalesce(nullif(btrim(concat_ws(' ', btrim(c.first_name), nullif(btrim(c.last_name), ''))), ''), 'Client') as title,
      concat_ws(' · ',
        (select string_agg(concat_ws(' ', nullif(btrim(s.service_name_snapshot), ''), s.duration_minutes || ' min'), ' + ' order by s.position)
           from public.booking_sessions s where s.booking_id = b.id),
        b.treatment_duration_minutes || ' min total') as description,
      nullif(btrim(b.address_snapshot), '') as location
    from public.bookings b
    left join public.clients c on c.id = b.client_id
    where b.booking_status in ('confirmed', 'awaiting_transfer', 'awaiting_payment_verification', 'awaiting_cash_approval', 'completed', 'no_show')
      and (p_from is null or b.date >= p_from) and (p_to is null or b.date <= p_to)
      and (p_booking_ids is null or b.id = any(p_booking_ids))
  ), off as (
    select k.group_id as id, min(k.date) as first_day, max(k.date) as last_day,
      coalesce(nullif(btrim(min(k.title)), ''), 'Time off') as title,
      min(k.date::timestamp + make_interval(mins => k.start_minutes)) at time zone 'Europe/London' as starts_at,
      max(k.date::timestamp + make_interval(mins => k.end_minutes)) at time zone 'Europe/London' as ends_at
    from public.calendar_blocks k
    where k.kind in ('blocked', 'personal_event') and (p_booking_ids is null or k.group_id = any(p_booking_ids))
    group by k.group_id
    -- A gap of some hours without a name is the shape of a working day (the Edit hours grid makes them), not time off.
    having nullif(btrim(min(k.title)), '') is not null or max(k.date) > min(k.date) or sum(k.end_minutes - k.start_minutes) >= 1440
    union all
    select public.day_off_calendar_id(o.date), o.date, o.date, coalesce(nullif(btrim(o.note), ''), 'Day off'),
      o.date::timestamp at time zone 'Europe/London', (o.date + 1)::timestamp at time zone 'Europe/London'
    from public.working_hours_overrides o
    where not o.available and (p_booking_ids is null or public.day_off_calendar_id(o.date) = any(p_booking_ids))
  ), events as (
    select id as booking_id, 'booking'::text as kind, 'vm' || replace(id::text, '-', '') || 'b' as google_event_id, title, starts_at, ends_at, description, location from shown
    union all
    select id, 'travel', 'vm' || replace(id::text, '-', '') || 't', 'Travel', ends_at, ends_at + make_interval(mins => travel_buffer_minutes), '', null::text from shown
    where travel_buffer_minutes > 0
    union all
    select id, 'time_off', 'vm' || replace(id::text, '-', '') || 'o', title, starts_at, ends_at, '', null::text from off
    where (p_from is null or last_day >= p_from) and (p_to is null or first_day <= p_to)
      and (last_day >= (now() at time zone 'Europe/London')::date or exists (select 1 from public.calendar_sync_events s where s.booking_id = off.id))
  )
  select e.booking_id, e.kind, e.google_event_id, e.title, e.starts_at, e.ends_at, e.description, e.location,
    md5(concat_ws('|', e.title, to_char(e.starts_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'), to_char(e.ends_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'), e.description, e.location)) as content_hash
  from events e
  order by e.starts_at, e.kind;
$$;

create or replace function public.calendar_queue_all(p_force boolean default false)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ids uuid[] := array(select id from public.bookings union select booking_id from public.calendar_sync_events
    union select d.booking_id from public.calendar_desired_events() d where d.kind = 'time_off');
begin
  perform public.queue_calendar_sync(v_ids, p_force);
  return coalesce(array_length(v_ids, 1), 0);
end;
$$;

-- As before, with bookings ahead of time off: the first copy of his time off must not hold up a new booking.
create or replace function public.claim_calendar_sync(p_limit integer default 20)
returns table (booking_id uuid, queued_at timestamptz, attempt_count integer, force boolean)
language sql
security definer
set search_path = ''
as $$
  with picked as (
    select q.booking_id from public.calendar_sync_queue q
    where q.failed_at is null and q.next_attempt_at <= clock_timestamp()
    order by exists (select 1 from public.bookings b where b.id = q.booking_id) desc, q.queued_at
    limit least(greatest(coalesce(p_limit, 20), 1), 100)
    for update skip locked
  )
  update public.calendar_sync_queue q set attempt_count = q.attempt_count + 1, next_attempt_at = clock_timestamp() + interval '10 minutes'
  from picked where q.booking_id = picked.booking_id
  returning q.booking_id, q.queued_at, q.attempt_count, q.force;
$$;

create function public.calendar_queue_time_off()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_table_name = 'calendar_blocks' then
    perform public.queue_calendar_sync(array_remove(array[case when tg_op <> 'INSERT' then old.group_id end, case when tg_op <> 'DELETE' then new.group_id end], null));
  else
    perform public.queue_calendar_sync(array_remove(array[case when tg_op <> 'INSERT' then public.day_off_calendar_id(old.date) end, case when tg_op <> 'DELETE' then public.day_off_calendar_id(new.date) end], null));
  end if;
  return null;
end;
$$;
revoke all on function public.calendar_queue_time_off() from public, anon, authenticated;
create trigger calendar_blocks_calendar_sync after insert or update or delete on public.calendar_blocks for each row execute function public.calendar_queue_time_off();
create trigger working_hours_overrides_calendar_sync after insert or update or delete on public.working_hours_overrides for each row execute function public.calendar_queue_time_off();
