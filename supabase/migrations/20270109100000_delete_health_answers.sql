-- Deleting the health answers when a client no longer wants them kept (ADR-128). The client presses "Delete my health answers" on their booking page,
-- or Vadim does it for them on their profile. What was tapped goes, with the notes he saved about it and the none / note / ask mark. The booking, its
-- payment and its receipt stay. What is kept instead is one short line for each booking: when, and who pressed. For somebody under 18 it also keeps
-- the words an adult agreed to. Nothing changes until somebody presses.
begin;

-- ---------------------------------------------------------------------------------------------
-- The short record: that answers were deleted, never what they said.
-- ---------------------------------------------------------------------------------------------
create table if not exists public.booking_health_deletions (
  id uuid primary key default gen_random_uuid(),
  booking_id uuid not null references public.bookings(id) on delete cascade,
  deleted_by text not null check (deleted_by in ('client', 'guest', 'link', 'admin')),
  actor_id text,
  -- [{words, at}]: what an adult ticked for somebody under 18, and when.
  agreements jsonb not null default '[]'::jsonb check (jsonb_typeof(agreements) = 'array'),
  created_at timestamptz not null default clock_timestamp()
);
create index if not exists booking_health_deletions_booking on public.booking_health_deletions(booking_id, created_at);
alter table public.booking_health_deletions enable row level security;
revoke all on public.booking_health_deletions from public, anon, authenticated;
grant select on public.booking_health_deletions to authenticated;
grant select, insert, update, delete on public.booking_health_deletions to service_role;
drop policy if exists booking_health_deletions_admin_read on public.booking_health_deletions;
create policy booking_health_deletions_admin_read on public.booking_health_deletions for select to authenticated using (public.is_booking_admin());
drop trigger if exists booking_health_deletions_locked on public.booking_health_deletions;
create trigger booking_health_deletions_locked before update or delete on public.booking_health_deletions for each row execute function public.health_record_is_locked();
drop trigger if exists booking_health_deletions_no_truncate on public.booking_health_deletions;
create trigger booking_health_deletions_no_truncate before truncate on public.booking_health_deletions for each statement execute function public.health_record_is_locked();

-- ---------------------------------------------------------------------------------------------
-- Helpers (not callable from outside)
-- ---------------------------------------------------------------------------------------------
-- A session still to come: the same test as "Needs you" (alert_todo).
create or replace function public.booking_still_to_come(b public.bookings)
returns boolean language sql stable set search_path to '' as $$
  select b.booking_status in ('awaiting_transfer', 'awaiting_payment_verification', 'awaiting_cash_approval', 'confirmed')
    and b.date + make_interval(mins => b.start_minutes + b.treatment_duration_minutes) > (now() at time zone 'Europe/London');
$$;

-- Deletes what is saved for these bookings and returns the ones it touched. The callers check who is asking.
create or replace function public.delete_health_answers(p_bookings uuid[], p_by text)
returns uuid[] language plpgsql security definer set search_path to '' as $$
declare v_touched uuid[]; v_unmarked uuid[];
begin
  -- Locked in one order, so an answer or a yes being saved at the same moment is either deleted too or comes after.
  perform 1 from public.bookings b where b.id = any(p_bookings) order by b.id for update;
  if not exists (select 1 from public.booking_health_checks h where h.booking_id = any(p_bookings)) then return '{}'; end if;
  -- Besides the bookings with an answer: one to come that relied on an answer given for another booking. It would otherwise start asking again.
  select array_agg(b.id) into v_touched from public.bookings b where b.id = any(p_bookings)
    and (exists (select 1 from public.booking_health_checks h where h.booking_id = b.id)
      or (public.booking_still_to_come(b) and not (public.booking_health_for_client(b.id)->>'needed')::boolean));
  insert into public.booking_health_deletions(booking_id, deleted_by, actor_id, agreements)
  select x.id, p_by, auth.uid()::text, coalesce((select jsonb_agg(jsonb_build_object('words', a.words, 'at', h.created_at) order by h.created_at, a.words)
      from public.booking_health_checks h, jsonb_array_elements(h.people) person, jsonb_array_elements_text(person.value->'agreed') a(words) where h.booking_id = x.id), '[]'::jsonb)
    from unnest(v_touched) x(id);
  perform set_config('vad.health_purge', 'on', true);
  delete from public.booking_health_checks h where h.booking_id = any(v_touched);
  perform set_config('vad.health_purge', '', true);
  -- A request still waiting for Vadim's yes keeps waiting: deleting is not a way round it. Every other mark goes.
  with cleared as (update public.bookings b set health_check = null
      where b.id = any(v_touched) and b.health_check is not null and not (b.health_check = 'ask' and public.booking_still_to_come(b)) returning b.id)
  select coalesce(array_agg(c.id), '{}') into v_unmarked from cleared c;
  -- And what the alerts and the activity record said about it. An email to the client that has not gone yet still goes.
  delete from public.event_outbox e where e.aggregate_type = 'booking' and e.aggregate_id = any(v_unmarked) and e.event_type in ('booking.health_answered', 'booking.health_ok')
    and not exists (select 1 from public.notification_deliveries d where d.event_id = e.id and d.audience = 'client' and d.status <> 'sent');
  update public.notification_deliveries d set title = replace(d.title, ', health note to check', ''),
      body = replace(replace(d.body, E'\nThere is a health note on the booking.', ''),
        E'\nHealth note: open the booking and say if it is fine to go ahead. The client is waiting for your reply.', '')
    from public.event_outbox e where e.id = d.event_id and e.aggregate_type = 'booking' and e.aggregate_id = any(v_unmarked) and d.audience = 'admin'
      and (d.title like '%, health note to check%' or d.body like '%ealth note%');
  return v_touched;
end; $$;

-- What a client's own booking page may know, as before, with: when the answers were deleted, and whether there is something to delete ('all' for
-- a client, every booking of theirs; 'booking' from the link in an email, which opens one booking). A deleted answer is not asked for again.
create or replace function public.booking_health_for_client(p_booking_id uuid)
returns jsonb language plpgsql stable security definer set search_path to '' as $$
declare b public.bookings%rowtype; h public.booking_health_checks%rowtype; v_last public.booking_health_checks%rowtype; v_names text[]; v_needed boolean; v_deleted timestamptz; v_scope text;
begin
  select * into b from public.bookings where id = p_booking_id;
  select * into h from public.booking_health_checks x where x.booking_id = b.id and x.kind in ('answer', 'no_change') order by x.created_at desc, x.id limit 1;
  select max(d.created_at) into v_deleted from public.booking_health_deletions d where d.booking_id = b.id;
  v_names := public.health_names(b.id);
  if h.id is null then v_last := public.last_health_check(b.client_id, v_names); end if;
  -- Still to answer: never asked (a booking Vadim or an AI app made) and no answer in the last year, or one Vadim has not said yes to; or someone was
  -- added or replaced since.
  v_needed := v_deleted is null and b.booking_status in ('awaiting_transfer', 'awaiting_payment_verification', 'awaiting_cash_approval', 'confirmed')
    and ((b.date + make_interval(mins => b.start_minutes)) at time zone 'Europe/London') > clock_timestamp()
    and case when h.id is null then v_last.id is null or public.health_not_cleared(v_last)
      else jsonb_array_length(h.people) < coalesce(cardinality(v_names), 0) or exists (select 1 from unnest(v_names) n(name)
        where not exists (select 1 from jsonb_array_elements(h.people) x(v) where lower(btrim(coalesce(x.v->>'name', ''))) = lower(btrim(coalesce(n.name, ''))))) end;
  if public.health_answered_by() = 'link' then
    if h.id is not null then v_scope := 'booking'; end if;
  elsif exists (select 1 from public.booking_health_checks x join public.bookings o on o.id = x.booking_id where o.client_id = b.client_id and x.kind in ('answer', 'no_change')) then
    v_scope := 'all';
  end if;
  return jsonb_build_object('state', b.health_check, 'needed', v_needed, 'saved_at', h.created_at, 'deleted_at', case when h.id is null then v_deleted end, 'can_delete', v_scope,
    'answers', case when h.id is not null and public.health_answered_by() = 'client' then
      (select coalesce(jsonb_agg(jsonb_build_object('name', x.v->>'name', 'labels', x.v->'labels')), '[]'::jsonb) from jsonb_array_elements(h.people) x(v)) end);
end; $$;

-- ---------------------------------------------------------------------------------------------
-- The client's button
-- ---------------------------------------------------------------------------------------------
create or replace function public.delete_my_health_answers(p_booking_id uuid)
returns jsonb language plpgsql security definer set search_path to '' as $$
declare v_by text := public.health_answered_by(); v_client uuid; v_scope uuid[]; v_touched uuid[]; v_first uuid; v_when text; v_waiting boolean; v_event uuid; v_name text; v_title text; v_body text;
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  -- The link in an email opens one booking, so it deletes for that one only. A client signed in deletes for all of theirs.
  select b.client_id into v_client from public.bookings b join public.clients c on c.id = b.client_id
    where b.id = p_booking_id and case when v_by = 'link' then c.id::text = auth.jwt()->>'link_client' and b.id::text = coalesce(auth.jwt()->>'link_booking', '')
      else c.auth_user_id = auth.uid() end;
  if v_client is null then raise exception 'Booking is not available to this client' using errcode = '42501'; end if;
  select array_agg(b.id) into v_scope from public.bookings b where b.client_id = v_client and (v_by <> 'link' or b.id = p_booking_id);
  v_touched := public.delete_health_answers(v_scope, v_by);
  -- Pressed twice, or nothing there: nothing to say.
  if cardinality(v_touched) = 0 then return public.get_my_booking(p_booking_id); end if;

  select (array_agg(b.id order by b.date, b.start_minutes))[1], string_agg(public.notification_when(b.date, b.start_minutes), E'\n' order by b.date, b.start_minutes), bool_or(b.health_check = 'ask')
    into v_first, v_when, v_waiting from public.bookings b where b.id = any(v_touched) and public.booking_still_to_come(b);
  select coalesce(nullif(btrim(coalesce(c.first_name, '') || ' ' || coalesce(c.last_name, '')), ''), 'A client') into v_name from public.clients c where c.id = v_client;
  insert into public.event_outbox(event_type, aggregate_type, aggregate_id, deduplication_key, payload)
  values ('booking.health_deleted', 'booking', coalesce(v_first, p_booking_id), 'booking.health_deleted:' || p_booking_id::text || ':' || extract(epoch from clock_timestamp())::text,
    jsonb_build_object('actor_type', 'client')) returning id into v_event;
  v_title := v_name || ' deleted their health answers';
  v_body := case when v_first is null then 'They have no appointment coming up, so there is nothing for you to do.'
    else v_when || E'\nPlease ask about their health yourself before you start.'
      || case when v_waiting then E'\nA request that was waiting for your yes is still waiting, and they cannot pay until you say it is fine.' else '' end end;
  insert into public.notification_deliveries(event_id, channel, audience, recipient, title, body, link_path, status, sent_at)
  values (v_event, 'in_app', 'admin', 'admin', v_title, v_body, '/admin/bookings/' || coalesce(v_first, p_booking_id)::text, 'sent', clock_timestamp());
  -- With a session to come he has to know before it, so it goes to his phone too.
  if v_first is not null then
    insert into public.notification_deliveries(event_id, channel, audience, recipient, title, body, link_path)
    select v_event, x.ch, 'admin', 'admin', v_title, v_body, '/admin/bookings/' || v_first::text from (values ('telegram'), ('email')) x(ch);
  end if;
  return public.get_my_booking(p_booking_id);
end; $$;

create or replace function public.delete_health_by_key(p_booking_id uuid, p_key text)
returns jsonb language plpgsql security definer set search_path to '' as $$
declare v_claims text := current_setting('request.jwt.claims', true); v_sub text := current_setting('request.jwt.claim.sub', true); v_result jsonb;
begin
  perform public.booking_link_client(p_booking_id, p_key);
  v_result := public.delete_my_health_answers(p_booking_id);
  perform public.booking_link_end(v_claims, v_sub);
  return v_result;
end; $$;

-- ---------------------------------------------------------------------------------------------
-- Vadim's side
-- ---------------------------------------------------------------------------------------------
-- For the client's profile: on how many bookings something is saved, and when it was last deleted.
create or replace function public.admin_client_health(p_client_id uuid)
returns jsonb language plpgsql stable security definer set search_path to '' as $$
begin
  if auth.uid() is null or coalesce((auth.jwt()->>'is_anonymous')::boolean, false) or not public.is_booking_admin() then
    raise exception 'Admin authorization required' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'bookings', (select count(distinct h.booking_id) from public.booking_health_checks h join public.bookings b on b.id = h.booking_id where b.client_id = p_client_id),
    'deleted_at', (select max(d.created_at) from public.booking_health_deletions d join public.bookings b on b.id = d.booking_id where b.client_id = p_client_id));
end; $$;

create or replace function public.admin_delete_client_health(p_client_id uuid)
returns jsonb language plpgsql security definer set search_path to '' as $$
declare v_touched uuid[]; v_latest uuid;
begin
  if auth.uid() is null or coalesce((auth.jwt()->>'is_anonymous')::boolean, false) or not public.is_booking_admin() then
    raise exception 'Admin authorization required' using errcode = '42501';
  end if;
  if not exists (select 1 from public.clients c where c.id = p_client_id) then raise exception 'Client unavailable' using errcode = 'P0002'; end if;
  v_touched := public.delete_health_answers((select array_agg(b.id) from public.bookings b where b.client_id = p_client_id), 'admin');
  if cardinality(v_touched) > 0 then
    select b.id into v_latest from public.bookings b where b.id = any(v_touched) order by b.date desc, b.start_minutes desc limit 1;
    -- In the activity record only: he pressed it himself, so there is no alert.
    insert into public.event_outbox(event_type, aggregate_type, aggregate_id, deduplication_key, payload)
    values ('booking.health_deleted', 'booking', v_latest, 'booking.health_deleted:' || v_latest::text || ':' || extract(epoch from clock_timestamp())::text,
      jsonb_build_object('actor_type', 'admin', 'actor_id', auth.uid()::text));
  end if;
  return public.admin_client_health(p_client_id);
end; $$;

-- As before, with the deletion. An earlier answer from another booking is not shown on one whose answers were deleted.
create or replace function public.admin_booking_health(p_booking_id uuid)
returns jsonb language plpgsql stable security definer set search_path to '' as $$
declare b public.bookings%rowtype; v_last public.booking_health_checks%rowtype; d public.booking_health_deletions%rowtype;
begin
  if auth.uid() is null or not public.is_booking_admin() then raise exception 'Admin authorization required' using errcode = '42501'; end if;
  select * into b from public.bookings where id = p_booking_id;
  if b.id is null then raise exception 'Booking unavailable' using errcode = 'P0002'; end if;
  select * into d from public.booking_health_deletions x where x.booking_id = b.id order by x.created_at desc, x.id limit 1;
  if b.health_check is null and d.id is null then v_last := public.latest_health_check(b.client_id, public.health_names(b.id), b.id); end if;
  return jsonb_build_object('state', b.health_check,
    'records', (select coalesce(jsonb_agg(jsonb_build_object('id', h.id, 'kind', h.kind, 'version', h.version, 'people', h.people, 'outcome', h.outcome, 'button', h.button,
      'consent', h.consent, 'answered_by', h.answered_by, 'note', h.note, 'created_at', h.created_at) order by h.created_at, h.id), '[]'::jsonb)
      from public.booking_health_checks h where h.booking_id = b.id),
    'deleted', case when d.id is not null then jsonb_build_object('at', d.created_at, 'by', d.deleted_by,
      'agreements', (select coalesce(jsonb_agg(a.value order by a.value->>'at'), '[]'::jsonb) from public.booking_health_deletions x, jsonb_array_elements(x.agreements) a where x.booking_id = b.id)) end,
    'last', case when v_last.id is not null then jsonb_build_object('booking_id', v_last.booking_id, 'people', v_last.people, 'outcome', v_last.outcome, 'created_at', v_last.created_at) end);
end; $$;

-- The clear-out takes the short records too, on the same dates.
create or replace function public.purge_old_health_checks(p_now timestamptz default clock_timestamp())
returns integer language plpgsql security definer set search_path to '' as $$
declare v_count integer; v_more integer;
begin
  perform set_config('vad.health_purge', 'on', true);
  delete from public.booking_health_checks h using public.bookings b
    where b.id = h.booking_id and not exists (select 1 from public.bookings x where x.client_id = b.client_id and x.date > ((p_now at time zone 'Europe/London')::date - case when jsonb_path_exists(h.people, '$[*].agreed[*]') then interval '26 years' else interval '7 years' end));
  get diagnostics v_count = row_count;
  delete from public.booking_health_deletions d using public.bookings b
    where b.id = d.booking_id and not exists (select 1 from public.bookings x where x.client_id = b.client_id and x.date > ((p_now at time zone 'Europe/London')::date - case when d.agreements <> '[]'::jsonb then interval '26 years' else interval '7 years' end));
  get diagnostics v_more = row_count;
  perform set_config('vad.health_purge', '', true);
  return v_count + v_more;
end; $$;

revoke all on function public.booking_still_to_come(public.bookings), public.delete_health_answers(uuid[], text), public.booking_health_for_client(uuid) from public, anon, authenticated;
revoke all on function public.delete_my_health_answers(uuid), public.admin_client_health(uuid), public.admin_delete_client_health(uuid), public.admin_booking_health(uuid) from public, anon;
grant execute on function public.delete_my_health_answers(uuid), public.admin_client_health(uuid), public.admin_delete_client_health(uuid), public.admin_booking_health(uuid) to authenticated;
revoke all on function public.delete_health_by_key(uuid, text) from public;
grant execute on function public.delete_health_by_key(uuid, text) to anon, authenticated;
revoke all on function public.purge_old_health_checks(timestamptz) from public, anon, authenticated;
grant execute on function public.purge_old_health_checks(timestamptz) to service_role;

commit;
