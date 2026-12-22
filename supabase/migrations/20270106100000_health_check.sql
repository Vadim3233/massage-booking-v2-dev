-- One-tap health check (ADR-126). On the last booking page, right above the Reserve button, the client is asked "Anything I should know?": seven buttons, one
-- short follow-up each, no form and no typing. Nothing tapped means "none of these apply".
--
--   green  (note)  books as usual, Vadim sees a note on the booking
--   orange (ask)   the time is kept as a request, and the client pays only after Vadim says it is fine
--   red    (stop)  not booked online, a later date is offered instead: a clot now, blood pressure out of control, a contagious skin infection and so on
--
-- What was answered is kept as a record that can only be added to, never changed. Only the Admin reads it (a signed-in client sees their own on their
-- own booking). No message, calendar entry or alert ever names a condition.

-- ---------------------------------------------------------------------------------------------
-- The flag on the booking: null = not asked, none, note or ask. Written only by the functions below.
-- ---------------------------------------------------------------------------------------------
alter table public.bookings add column if not exists health_check text;
alter table public.bookings drop constraint if exists bookings_health_check_valid;
alter table public.bookings add constraint bookings_health_check_valid check (health_check in ('none', 'note', 'ask'));

-- ---------------------------------------------------------------------------------------------
-- The wording, numbered. A change of words or of an outcome is a new version, so an old answer always shows what was asked at the time.
-- ---------------------------------------------------------------------------------------------
create table if not exists public.health_check_versions (
  version integer primary key,
  wording jsonb not null,
  created_at timestamptz not null default clock_timestamp()
);
alter table public.health_check_versions enable row level security;
revoke all on public.health_check_versions from public, anon, authenticated;
grant select on public.health_check_versions to authenticated;
grant select, insert, update, delete on public.health_check_versions to service_role;
drop policy if exists health_check_versions_admin_read on public.health_check_versions;
create policy health_check_versions_admin_read on public.health_check_versions for select to authenticated using (public.is_booking_admin());

-- ---------------------------------------------------------------------------------------------
-- The answers: one line each time something is answered or cleared.
-- ---------------------------------------------------------------------------------------------
create table if not exists public.booking_health_checks (
  id uuid primary key default gen_random_uuid(),
  booking_id uuid not null references public.bookings(id) on delete cascade,
  -- answer: what was tapped. no_change: a regular said nothing changed, so the earlier answer is copied. cleared: Vadim said it is fine.
  kind text not null check (kind in ('answer', 'no_change', 'cleared')),
  version integer references public.health_check_versions(version),
  -- [{position, name, codes: [...], labels: [...], agreed: [...]}], one for each person. agreed: the exact words an adult ticked for someone under 18.
  people jsonb not null default '[]'::jsonb check (jsonb_typeof(people) = 'array'),
  outcome text not null check (outcome in ('none', 'note', 'ask')),
  button text,
  consent boolean not null default false,
  answered_by text not null check (answered_by in ('client', 'guest', 'link', 'admin')),
  actor_id text,
  note text check (note is null or length(note) <= 500),
  created_at timestamptz not null default clock_timestamp()
);
create index if not exists booking_health_checks_booking on public.booking_health_checks(booking_id, created_at);
alter table public.booking_health_checks enable row level security;
revoke all on public.booking_health_checks from public, anon, authenticated;
grant select on public.booking_health_checks to authenticated;
grant select, insert, update, delete on public.booking_health_checks to service_role;
drop policy if exists booking_health_checks_admin_read on public.booking_health_checks;
create policy booking_health_checks_admin_read on public.booking_health_checks for select to authenticated using (public.is_booking_admin());

-- Never changed, and removed only together with its booking or by the seven-year clear-out below.
create or replace function public.health_record_is_locked()
returns trigger language plpgsql set search_path to '' as $$
begin
  if tg_op = 'DELETE' and (pg_trigger_depth() > 1 or coalesce(current_setting('vad.health_purge', true), '') = 'on') then return old; end if;
  raise exception 'Health check records cannot be changed.' using errcode = '42501';
end; $$;
drop trigger if exists booking_health_checks_locked on public.booking_health_checks;
create trigger booking_health_checks_locked before update or delete on public.booking_health_checks for each row execute function public.health_record_is_locked();
drop trigger if exists booking_health_checks_no_truncate on public.booking_health_checks;
create trigger booking_health_checks_no_truncate before truncate on public.booking_health_checks for each statement execute function public.health_record_is_locked();
drop trigger if exists health_check_versions_locked on public.health_check_versions;
create trigger health_check_versions_locked before update or delete on public.health_check_versions for each row execute function public.health_record_is_locked();

insert into public.health_check_versions(version, wording) values (1, $json${
  "title": "Anything I should know?",
  "title_many": "Anything I should know about any of you?",
  "hint": "Tap only if one applies. If not, just book.",
  "changed": "Anything changed since last time?",
  "changed_hint": "Health, medication or skin, or someone under 18 this time.",
  "consent": "I'm happy for Vadim to keep this health note so my massage is safe.",
  "button_none": "None of these apply, reserve",
  "button": "Reserve",
  "button_ask": "Send my request",
  "ask": "I'd like to check this with you first. Send the request, your time is kept, and you pay only after I say yes.",
  "stop": {
    "doctor": {"title": "Thanks for telling me. Please check with your doctor first.", "body": "It's best to wait after a heart attack or stroke. Once your doctor says massage is fine, pick a date and I'll be glad to see you. Nothing to pay now."},
    "clot": {"title": "Thanks for telling me. Please check with your GP first.", "body": "Massage isn't safe with a clot now or recently. Once your GP says it's fine, pick a date and I'll be glad to see you. Nothing to pay now."},
    "skin": {"title": "Thanks for telling me.", "body": "Skin infections can pass on through oil, hands and towels, so it's best to wait until it has cleared, usually 1–2 weeks. Pick a date after that. Nothing to pay now."},
    "bp": {"title": "Thanks for telling me. Please check your blood pressure first.", "body": "It's best to wait until it's under control. Once your GP or pharmacist says massage is fine, pick a date and I'll be glad to see you. Nothing to pay now."},
    "pregnant": {"title": "Thanks for telling me. I offer pregnancy massage from 15 weeks.", "body": "Pick a date when you'll be 15 weeks or more and I'll be glad to see you. Nothing to pay now."}
  },
  "items": [
    {"key": "pregnant", "label": "Pregnant", "question": "Which one, on the day of your visit?", "choices": [
      {"code": "pregnant_early", "label": "Under 15 weeks", "outcome": "stop", "stop": "pregnant"},
      {"code": "pregnant_later", "label": "15 weeks or more", "outcome": "ask"},
      {"code": "breastfeeding", "label": "Breastfeeding", "outcome": "note"}]},
    {"key": "heart", "label": "Heart or blood pressure", "question": "Which one?", "choices": [
      {"code": "bp_high", "label": "High blood pressure, under control", "outcome": "ask"},
      {"code": "bp_high_unsure", "label": "High blood pressure, not controlled or not sure", "outcome": "stop", "stop": "bp"},
      {"code": "bp_low", "label": "Low blood pressure", "outcome": "note"},
      {"code": "heart", "label": "Heart condition or pacemaker", "outcome": "ask"},
      {"code": "heart_recent", "label": "Heart attack or stroke in the last 6 months", "outcome": "stop", "stop": "doctor"}]},
    {"key": "clot", "label": "Blood clots or thinners", "question": "Which one?", "choices": [
      {"code": "clot_now", "label": "Clot now or recently", "outcome": "stop", "stop": "clot"},
      {"code": "clot_past", "label": "Clot in the past", "outcome": "note"},
      {"code": "thinners", "label": "I take blood thinners", "outcome": "note"}]},
    {"key": "injury", "label": "Injury, surgery or implant", "question": "Which one, on the day of your visit?", "choices": [
      {"code": "injury_recent", "label": "In the last 6 weeks", "outcome": "ask"},
      {"code": "injury_old", "label": "Older, still sore", "outcome": "note"},
      {"code": "implant_new", "label": "Implant or new joint, under 3 months", "outcome": "ask"},
      {"code": "implant", "label": "Implant or new joint, over 3 months", "outcome": "note"}]},
    {"key": "skin", "label": "Skin infection or rash", "question": "Which one?", "choices": [
      {"code": "skin_catching", "label": "Contagious, can spread by touch (ringworm, scabies, impetigo, cold sore)", "outcome": "stop", "stop": "skin"},
      {"code": "skin_other", "label": "Not contagious (eczema, psoriasis)", "outcome": "note"}]},
    {"key": "other", "label": "Something else", "question": "Which one?", "choices": [
      {"code": "diabetes", "label": "Diabetes", "outcome": "note"},
      {"code": "epilepsy", "label": "Epilepsy", "outcome": "note"},
      {"code": "allergy", "label": "Allergy (nuts, oils)", "outcome": "note"},
      {"code": "cancer", "label": "Cancer, now or being treated", "outcome": "ask"},
      {"code": "medication", "label": "Other medication", "outcome": "note"},
      {"code": "other", "label": "Something else, I'll tell you", "outcome": "note"}]},
    {"key": "minor", "label": "Someone is under 18", "question": "How old, on the day of your visit?", "choices": [
      {"code": "under_16", "label": "Under 16", "outcome": "ask", "agree": "I'm their parent or guardian. I agree to this massage and I'll stay in the room the whole time."},
      {"code": "age_16_17", "label": "16 or 17", "outcome": "ask", "agree": "They agree to this massage, and an adult will be there with them the whole time."}]}
  ]
}$json$::jsonb) on conflict (version) do nothing;

-- ---------------------------------------------------------------------------------------------
-- Helpers (not callable from outside)
-- ---------------------------------------------------------------------------------------------
-- The latest answer of a client for the same people, within a year. For anyone else, or a different group, the icons are shown afresh.
-- The latest answer about the same people, whatever it was.
create or replace function public.latest_health_check(p_client uuid, p_names text[], p_not_booking uuid default null)
returns public.booking_health_checks language sql stable security definer set search_path to '' as $$
  select h.* from public.booking_health_checks h
  join public.bookings b on b.id = h.booking_id
  where b.client_id = p_client and h.kind in ('answer', 'no_change') and h.booking_id is distinct from p_not_booking
    -- Several people count as the same people only when each has a real name: "Guest 2" may be somebody else next time.
    and (cardinality(p_names) = 1 or not exists (select 1 from unnest(p_names) x(name) where coalesce(btrim(x.name), '') = '' or btrim(x.name) ~* '^guest [0-9]+$'))
    and (select array_agg(lower(btrim(coalesce(x.v->>'name', ''))) order by (x.v->>'position')::integer) from jsonb_array_elements(h.people) x(v))
      = (select array_agg(lower(btrim(coalesce(n.name, ''))) order by n.i) from unnest(p_names) with ordinality n(name, i))
  order by h.created_at desc, h.id limit 1;
$$;

-- The answer a regular may keep with one tap ("Nothing has changed"). Only the latest counts, never an older one behind it. The question is asked in
-- full again for someone under 18 (an adult agrees for every visit), after a red answer, and once a year (counted from the last time the buttons
-- were used, not from the last "nothing changed").
create or replace function public.last_health_check(p_client uuid, p_names text[], p_not_booking uuid default null)
returns public.booking_health_checks language sql stable security definer set search_path to '' as $$
  select l.* from public.latest_health_check(p_client, p_names, p_not_booking) l
  where l.id is not null and not jsonb_path_exists(l.people, '$[*].agreed[*]')
    and not exists (select 1 from (select v.wording from public.health_check_versions v order by v.version desc limit 1) w,
      jsonb_array_elements(w.wording->'items') i, jsonb_array_elements(i.value->'choices') c, jsonb_array_elements(l.people) x(v)
      where c.value->>'outcome' = 'stop' and x.v->'codes' ? (c.value->>'code'))
    and exists (select 1 from public.booking_health_checks a join public.bookings b on b.id = a.booking_id
      where b.client_id = p_client and a.kind = 'answer' and a.people = l.people and a.created_at > clock_timestamp() - interval '12 months');
$$;

-- Whether Vadim still has to look at an answer: orange, and he has not said yes since.
create or replace function public.health_not_cleared(p_record public.booking_health_checks)
returns boolean language sql stable security definer set search_path to '' as $$
  select p_record.outcome is not distinct from 'ask' and not exists (select 1 from public.booking_health_checks c
    where c.booking_id = p_record.booking_id and c.kind = 'cleared' and c.created_at >= p_record.created_at);
$$;

create or replace function public.health_names(p_booking_id uuid)
returns text[] language sql stable security definer set search_path to '' as $$
  select array_agg(s.recipient_name order by s.position) from public.booking_sessions s where s.booking_id = p_booking_id;
$$;

-- Reads what the page sent and works out the outcome itself: the page is never trusted with it. stop is returned as it is.
create or replace function public.read_health_answer(p_health jsonb, p_client uuid, p_names text[], p_not_booking uuid default null)
returns table(kind text, version integer, people jsonb, outcome text, button text, consent boolean)
language plpgsql stable security definer set search_path to '' as $$
declare v public.health_check_versions%rowtype; v_last public.booking_health_checks%rowtype; v_person jsonb; v_code text; v_choice jsonb; v_item text; v_labels jsonb; v_codes jsonb; v_agreed jsonb;
  v_out jsonb := '[]'::jsonb; v_rank integer := 0; v_seen integer[] := '{}'; v_position integer;
begin
  if p_health is null or jsonb_typeof(p_health) <> 'object' then
    raise exception 'Please answer the health question.' using errcode = '22023';
  end if;
  select * into v from public.health_check_versions x order by x.version desc limit 1;
  if p_health->>'version' is distinct from v.version::text then
    raise exception 'The health question has changed. Please refresh the page and answer it again.' using errcode = '22023';
  end if;
  if p_health->>'kind' = 'no_change' then
    v_last := public.last_health_check(p_client, p_names, p_not_booking);
    if v_last.id is null then
      raise exception 'Please answer the health question.' using errcode = '22023';
    end if;
    return query select 'no_change'::text, v_last.version, v_last.people,
      case when v_last.outcome = 'ask' and not public.health_not_cleared(v_last) then 'note' else v_last.outcome end,
      v.wording->>'changed' || ' No', v_last.consent;
    return;
  end if;
  if p_health->>'kind' is distinct from 'answer' or jsonb_typeof(p_health->'people') is distinct from 'array' then
    raise exception 'Please answer the health question.' using errcode = '22023';
  end if;
  for v_person in select e.value from jsonb_array_elements(p_health->'people') e(value) loop
    if jsonb_typeof(v_person->'position') is distinct from 'number' or jsonb_typeof(v_person->'codes') is distinct from 'array' then
      raise exception 'Please answer the health question.' using errcode = '22023';
    end if;
    v_position := (v_person->>'position')::numeric::integer;
    if v_position < 1 or v_position > coalesce(cardinality(p_names), 0) or v_position = any(v_seen) then
      raise exception 'Please answer the health question for each person.' using errcode = '22023';
    end if;
    v_seen := v_seen || v_position; v_labels := '[]'::jsonb; v_codes := '[]'::jsonb; v_agreed := '[]'::jsonb;
    for v_code in select distinct e.value from jsonb_array_elements_text(v_person->'codes') e(value) loop
      select c.value, i.value->>'label' into v_choice, v_item
        from jsonb_array_elements(v.wording->'items') i, jsonb_array_elements(i.value->'choices') c where c.value->>'code' = v_code;
      if v_choice is null then raise exception 'Please answer the health question again.' using errcode = '22023'; end if;
      if v_choice ? 'agree' then
        if not coalesce(p_health->'agreed' ? v_code, false) then
          raise exception 'Please tick the box about the adult who will be there.' using errcode = '22023';
        end if;
        v_agreed := v_agreed || (v_choice->'agree');
      end if;
      v_codes := v_codes || to_jsonb(v_code);
      v_labels := v_labels || to_jsonb(v_item || ': ' || (v_choice->>'label'));
      v_rank := greatest(v_rank, case v_choice->>'outcome' when 'stop' then 3 when 'ask' then 2 else 1 end);
    end loop;
    v_out := v_out || (jsonb_build_object('position', v_position, 'name', nullif(btrim(p_names[v_position]), ''), 'codes', v_codes, 'labels', v_labels)
      || case when v_agreed = '[]'::jsonb then '{}'::jsonb else jsonb_build_object('agreed', v_agreed) end);
  end loop;
  if cardinality(v_seen) <> coalesce(cardinality(p_names), 0) then
    raise exception 'Please answer the health question for each person.' using errcode = '22023';
  end if;
  if v_rank > 0 and (p_health->'consent') is distinct from 'true'::jsonb then
    raise exception 'Please tick the box so I can keep your health note.' using errcode = '22023';
  end if;
  return query select 'answer'::text, v.version, v_out, (array['none', 'note', 'ask', 'stop'])[v_rank + 1],
    v.wording->>(case v_rank when 0 then 'button_none' when 1 then 'button' else 'button_ask' end), v_rank > 0;
end; $$;

create or replace function public.health_answered_by()
returns text language sql stable set search_path to '' as $$
  select case when coalesce(auth.jwt()->>'link_client', '') <> '' then 'link'
    when coalesce((auth.jwt()->>'is_anonymous')::boolean, false) then 'guest' else 'client' end;
$$;

-- What a client's own booking page may know. The answers themselves only for the client signed in to their account: not a guest, not the email link.
create or replace function public.booking_health_for_client(p_booking_id uuid)
returns jsonb language plpgsql stable security definer set search_path to '' as $$
declare b public.bookings%rowtype; h public.booking_health_checks%rowtype; v_last public.booking_health_checks%rowtype; v_names text[]; v_needed boolean;
begin
  select * into b from public.bookings where id = p_booking_id;
  select * into h from public.booking_health_checks x where x.booking_id = b.id and x.kind in ('answer', 'no_change') order by x.created_at desc, x.id limit 1;
  v_names := public.health_names(b.id);
  if h.id is null then v_last := public.last_health_check(b.client_id, v_names); end if;
  -- Still to answer: never asked (a booking Vadim or an AI app made) and no answer in the last year, or one Vadim has not said yes to; or someone was
  -- added or replaced since.
  v_needed := b.booking_status in ('awaiting_transfer', 'awaiting_payment_verification', 'awaiting_cash_approval', 'confirmed')
    and ((b.date + make_interval(mins => b.start_minutes)) at time zone 'Europe/London') > clock_timestamp()
    and case when h.id is null then v_last.id is null or public.health_not_cleared(v_last)
      else jsonb_array_length(h.people) < coalesce(cardinality(v_names), 0) or exists (select 1 from unnest(v_names) n(name)
        where not exists (select 1 from jsonb_array_elements(h.people) x(v) where lower(btrim(coalesce(x.v->>'name', ''))) = lower(btrim(coalesce(n.name, ''))))) end;
  return jsonb_build_object('state', b.health_check, 'needed', v_needed, 'saved_at', h.created_at,
    'answers', case when h.id is not null and public.health_answered_by() = 'client' then
      (select coalesce(jsonb_agg(jsonb_build_object('name', x.v->>'name', 'labels', x.v->'labels')), '[]'::jsonb) from jsonb_array_elements(h.people) x(v)) end);
end; $$;

-- ---------------------------------------------------------------------------------------------
-- What the page asks for: the wording, and for a signed-in regular that there is an earlier answer (its date, never what it said).
-- ---------------------------------------------------------------------------------------------
create or replace function public.health_check_form(p_names text[] default null)
returns jsonb language plpgsql stable security definer set search_path to '' as $$
declare v_client uuid; v_last public.booking_health_checks%rowtype; v jsonb;
begin
  select jsonb_build_object('version', x.version, 'wording', x.wording) into v from public.health_check_versions x order by x.version desc limit 1;
  if auth.uid() is not null and public.health_answered_by() = 'client' and p_names is not null then
    select c.id into v_client from public.clients c where c.auth_user_id = auth.uid();
    if v_client is not null then v_last := public.last_health_check(v_client, p_names); end if;
  end if;
  return v || jsonb_build_object('last', case when v_last.id is not null then jsonb_build_object('at', v_last.created_at,
    'ask', public.health_not_cleared(v_last)) end);
end; $$;

-- ---------------------------------------------------------------------------------------------
-- Booking with an answer: the usual booking, unchanged, with the answer saved in the same step. Both happen or neither does.
-- ---------------------------------------------------------------------------------------------
create or replace function public.book_with_health_check(
  p_hold_id uuid, p_hold_token uuid, p_hold_client_key text, p_service_area_id uuid, p_sessions jsonb, p_enhancement_ids uuid[], p_saved_address_id uuid,
  p_address_line_1 text, p_address_line_2 text, p_city text, p_postcode text, p_entry_instructions text, p_client_note text, p_payment_method text,
  p_idempotency_key text, p_address text default null, p_offer_code text default null, p_gift_code text default null, p_health jsonb default null)
returns table(booking_id uuid, booking_reference text, booking_status text, payment_status text, total_gbp numeric, payment_reference text, saved_address_id uuid, health_check text)
language plpgsql security definer set search_path to '' as $$
declare v_client uuid; v_names text[]; a record; r record;
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  if public.health_answered_by() = 'link' then raise exception 'Authentication required' using errcode = '42501'; end if;
  select c.id into v_client from public.clients c where c.auth_user_id = auth.uid();
  if jsonb_typeof(p_sessions) is distinct from 'array' then raise exception 'Choose at least one treatment' using errcode = '22023'; end if;
  select array_agg(e.value->>'recipient_name' order by e.i) into v_names from jsonb_array_elements(p_sessions) with ordinality e(value, i);
  -- The same press arriving twice is answered with the booking already made, whatever has happened to the answer since.
  if not exists (select 1 from public.command_requests q where q.scope = 'client-finalize:' || v_client::text
      and q.idempotency_key = btrim(coalesce(p_idempotency_key, '')) and q.status = 'succeeded') then
    select * into a from public.read_health_answer(p_health, v_client, v_names);
    if a.outcome = 'stop' then
      raise exception 'Please choose a later date, once it is fine to have a massage.' using errcode = '22023';
    end if;
    perform set_config('vad.health', a.outcome, true);
  end if;
  select * into r from public.finalize_client_booking(p_hold_id, p_hold_token, p_hold_client_key, p_service_area_id, p_sessions, p_enhancement_ids, p_saved_address_id,
    p_address_line_1, p_address_line_2, p_city, p_postcode, p_entry_instructions, p_client_note, p_payment_method, p_idempotency_key, p_address, p_offer_code, p_gift_code);
  perform set_config('vad.health', '', true);
  if a is not null and not exists (select 1 from public.booking_health_checks h where h.booking_id = r.booking_id) then
    insert into public.booking_health_checks(booking_id, kind, version, people, outcome, button, consent, answered_by, actor_id)
    values (r.booking_id, a.kind, a.version, a.people, a.outcome, a.button, a.consent, public.health_answered_by(), auth.uid()::text);
  end if;
  return query select b.id, b.booking_reference, b.booking_status, p.status, p.amount_gbp, p.payment_reference, b.saved_address_id, b.health_check
    from public.bookings b join public.booking_payments p on p.booking_id = b.id where b.id = r.booking_id;
end; $$;

-- The flag is put on the booking as it is made. A booking a voucher pays in full is confirmed at once, except when Vadim has to look first.
create or replace function public.booking_health_on_insert()
returns trigger language plpgsql set search_path to '' as $$
begin
  new.health_check := nullif(current_setting('vad.health', true), '');
  if new.health_check = 'ask' and new.booking_status = 'confirmed' then new.booking_status := 'awaiting_payment_verification'; end if;
  return new;
end; $$;
drop trigger if exists bookings_health_on_insert on public.bookings;
create trigger bookings_health_on_insert before insert on public.bookings for each row execute function public.booking_health_on_insert();

create or replace function public.payment_health_guard()
returns trigger language plpgsql security definer set search_path to '' as $$
begin
  if (select b.health_check from public.bookings b where b.id = new.booking_id) is distinct from 'ask' then return new; end if;
  if tg_op = 'INSERT' then
    if new.status = 'paid' and coalesce(current_setting('vad.health', true), '') = 'ask' then new.status := 'awaiting_verification'; new.paid_at := null; end if;
  elsif new.status = 'awaiting_verification' and old.status = 'awaiting_transfer' then
    raise exception 'Please don''t make a transfer yet. I''ll reply to your request first.' using errcode = '22023';
  end if;
  return new;
end; $$;
drop trigger if exists booking_payments_health_guard on public.booking_payments;
create trigger booking_payments_health_guard before insert or update of status on public.booking_payments for each row execute function public.payment_health_guard();

-- Vadim confirming a booking any other way (payment received, confirm and pay later) also means it is fine, and that is written down.
create or replace function public.booking_health_on_update()
returns trigger language plpgsql security definer set search_path to '' as $$
begin
  if new.health_check is distinct from 'ask' then return new; end if;
  if new.balance_reported_at is not null and old.balance_reported_at is null then
    raise exception 'Please don''t make a transfer yet. I''ll reply to your request first.' using errcode = '22023';
  end if;
  if new.pay_after_booking_id is not null and new.pay_after_booking_id is distinct from old.pay_after_booking_id then
    raise exception 'Please wait for my reply to your request first.' using errcode = '22023';
  end if;
  if new.booking_status = 'confirmed' and old.booking_status is distinct from 'confirmed' then
    new.health_check := 'note';
    insert into public.booking_health_checks(booking_id, kind, outcome, answered_by, actor_id, note)
    values (new.id, 'cleared', 'note', 'admin', auth.uid()::text, 'Booking confirmed');
  end if;
  return new;
end; $$;
drop trigger if exists bookings_health_on_update on public.bookings;
create trigger bookings_health_on_update before update of booking_status, pay_after_booking_id, balance_reported_at on public.bookings for each row execute function public.booking_health_on_update();

-- ---------------------------------------------------------------------------------------------
-- Answering for a booking that was not asked: one Vadim made, one made by an AI app, or when a person was added.
-- ---------------------------------------------------------------------------------------------
create or replace function public.answer_my_health_check(p_booking_id uuid, p_health jsonb)
returns jsonb language plpgsql security definer set search_path to '' as $$
declare b public.bookings%rowtype; a record; v_outcome text; v_event uuid; v_name text; v_title text; v_body text;
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  select bk.* into b from public.bookings bk join public.clients c on c.id = bk.client_id
    where bk.id = p_booking_id and (c.auth_user_id = auth.uid()
      or (c.id::text = coalesce(auth.jwt()->>'link_client', '') and bk.id::text = coalesce(auth.jwt()->>'link_booking', ''))) for update of bk;
  if b.id is null then raise exception 'Booking is not available to this client' using errcode = '42501'; end if;
  if not coalesce((public.booking_health_for_client(b.id)->>'needed')::boolean, false) then return public.get_my_booking(b.id); end if;
  if p_health->>'kind' is distinct from 'answer' then raise exception 'Please answer the health question.' using errcode = '22023'; end if;
  select * into a from public.read_health_answer(p_health, b.client_id, public.health_names(b.id));
  -- The booking exists already, so red is for Vadim to sort out with the client: it is his to look at, like orange.
  -- And what he has still to look at stays that way, whatever is answered now: only he can say it is fine.
  v_outcome := case when a.outcome = 'stop' or b.health_check = 'ask' then 'ask' else a.outcome end;
  insert into public.booking_health_checks(booking_id, kind, version, people, outcome, button, consent, answered_by, actor_id)
  values (b.id, a.kind, a.version, a.people, v_outcome, a.button, a.consent, public.health_answered_by(), auth.uid()::text);
  update public.bookings set health_check = v_outcome where id = b.id;
  if v_outcome <> 'none' then
    select coalesce(nullif(btrim(coalesce(c.first_name, '') || ' ' || coalesce(c.last_name, '')), ''), 'A client') into v_name from public.clients c where c.id = b.client_id;
    insert into public.event_outbox(event_type, aggregate_type, aggregate_id, deduplication_key, payload)
    values ('booking.health_answered', 'booking', b.id, 'booking.health_answered:' || b.id::text || ':' || extract(epoch from clock_timestamp())::text,
      jsonb_build_object('actor_type', 'client', 'needs_ok', v_outcome = 'ask')) returning id into v_event;
    v_title := v_name || case when v_outcome = 'ask' then ' left a health note to check' else ' left a health note' end;
    v_body := public.notification_when(b.date, b.start_minutes) || case when v_outcome = 'ask'
      then '. Open the booking and say if it is fine to go ahead.' else '. Open the booking to read it.' end;
    insert into public.notification_deliveries(event_id, channel, audience, recipient, title, body, link_path, status, sent_at)
    values (v_event, 'in_app', 'admin', 'admin', v_title, v_body, '/admin/bookings/' || b.id::text, 'sent', clock_timestamp());
    if v_outcome = 'ask' then
      insert into public.notification_deliveries(event_id, channel, audience, recipient, title, body, link_path)
      select v_event, x.ch, 'admin', 'admin', v_title, v_body, '/admin/bookings/' || b.id::text from (values ('telegram'), ('email')) x(ch);
    end if;
  end if;
  return public.get_my_booking(b.id);
end; $$;

create or replace function public.answer_health_by_key(p_booking_id uuid, p_key text, p_health jsonb)
returns jsonb language plpgsql security definer set search_path to '' as $$
declare v_claims text := current_setting('request.jwt.claims', true); v_sub text := current_setting('request.jwt.claim.sub', true); v_result jsonb;
begin
  perform public.booking_link_client(p_booking_id, p_key);
  v_result := public.answer_my_health_check(p_booking_id, p_health);
  perform public.booking_link_end(v_claims, v_sub);
  return v_result;
end; $$;

-- ---------------------------------------------------------------------------------------------
-- Vadim's side
-- ---------------------------------------------------------------------------------------------
-- Everything on record for one booking, and the client's latest earlier answer when this booking was not asked.
create or replace function public.admin_booking_health(p_booking_id uuid)
returns jsonb language plpgsql stable security definer set search_path to '' as $$
declare b public.bookings%rowtype; v_last public.booking_health_checks%rowtype;
begin
  if auth.uid() is null or not public.is_booking_admin() then raise exception 'Admin authorization required' using errcode = '42501'; end if;
  select * into b from public.bookings where id = p_booking_id;
  if b.id is null then raise exception 'Booking unavailable' using errcode = 'P0002'; end if;
  if b.health_check is null then v_last := public.latest_health_check(b.client_id, public.health_names(b.id), b.id); end if;
  return jsonb_build_object('state', b.health_check,
    'records', (select coalesce(jsonb_agg(jsonb_build_object('id', h.id, 'kind', h.kind, 'version', h.version, 'people', h.people, 'outcome', h.outcome, 'button', h.button,
      'consent', h.consent, 'answered_by', h.answered_by, 'note', h.note, 'created_at', h.created_at) order by h.created_at, h.id), '[]'::jsonb)
      from public.booking_health_checks h where h.booking_id = b.id),
    'last', case when v_last.id is not null then jsonb_build_object('booking_id', v_last.booking_id, 'people', v_last.people, 'outcome', v_last.outcome, 'created_at', v_last.created_at) end);
end; $$;

-- "Fine to go ahead": writes it down, and turns a waiting request into a booking the way it would be confirmed anyway.
create or replace function public.admin_health_ok(p_booking_id uuid, p_booking_updated_at timestamptz, p_note text default null)
returns uuid language plpgsql security definer set search_path to '' as $$
declare v_date date; b public.bookings%rowtype; p public.booking_payments%rowtype; v_earlier uuid; v_event uuid; v_email text; v_first text;
begin
  if auth.uid() is null or coalesce((auth.jwt()->>'is_anonymous')::boolean, false) or not public.is_booking_admin() then
    raise exception 'Admin authorization required' using errcode = '42501';
  end if;
  if length(coalesce(p_note, '')) > 500 then raise exception 'Please keep the note under 500 characters' using errcode = '22023'; end if;
  select bk.date into v_date from public.bookings bk where bk.id = p_booking_id;
  if not found then raise exception 'Booking unavailable' using errcode = 'P0002'; end if;
  -- Same date-before-booking-before-payment lock order as the payment commands.
  perform pg_advisory_xact_lock(42420, hashtext(v_date::text));
  select * into b from public.bookings where id = p_booking_id for update;
  select * into p from public.booking_payments where booking_id = p_booking_id for update;
  if b.health_check = 'note' and b.booking_status = 'confirmed' then return b.id; end if;
  if b.date is distinct from v_date or b.updated_at is distinct from p_booking_updated_at or b.health_check is distinct from 'ask'
    or b.booking_status not in ('awaiting_transfer', 'awaiting_payment_verification', 'awaiting_cash_approval', 'confirmed') then
    raise exception 'Booking state changed' using errcode = 'PT409';
  end if;
  insert into public.booking_health_checks(booking_id, kind, outcome, answered_by, actor_id, note)
  values (b.id, 'cleared', 'note', 'admin', auth.uid()::text, coalesce(nullif(btrim(p_note), ''), 'Fine to go ahead'));
  update public.bookings set health_check = 'note' where id = b.id;
  if b.booking_status = 'awaiting_transfer' then
    -- A later session of a client with one still to come is paid after that one, as it would have been without the check.
    if b.pay_after_booking_id is null and b.area_check is null and p.method = 'bank_transfer' then
      v_earlier := public.earlier_session_to_pay_first(b.id);
      if v_earlier is not null then update public.bookings set pay_after_booking_id = v_earlier where id = b.id; end if;
    end if;
    select * into b from public.bookings where id = b.id;
    perform public.admin_confirm_pay_later(b.id, gen_random_uuid(), b.updated_at, p.updated_at);
  elsif b.booking_status = 'awaiting_cash_approval' then
    select * into b from public.bookings where id = b.id;
    perform public.admin_approve_cash_request(b.id, gen_random_uuid(), b.updated_at, p.updated_at);
  elsif b.booking_status = 'awaiting_payment_verification' and p.amount_gbp = 0 and b.total_gbp > coalesce(b.gift_covered_gbp, 0) then
    -- A voucher paid it all, and then it was changed to cost more: confirmed, with the extra still to pay.
    update public.bookings set booking_status = 'confirmed', payment_reservation_expires_at = null where id = b.id;
    update public.booking_payments set status = 'paid', paid_at = clock_timestamp() where booking_id = b.id;
    insert into public.event_outbox(event_type, aggregate_type, aggregate_id, deduplication_key, payload)
    values ('booking.health_ok', 'booking', b.id, 'booking.health_ok:' || b.id::text || ':' || extract(epoch from clock_timestamp())::text,
      jsonb_build_object('actor_type', 'admin', 'actor_id', auth.uid()::text)) returning id into v_event;
    insert into public.notification_deliveries(event_id, channel, audience, recipient, title, body, link_path)
    select v_event, 'email', 'client', btrim(b.booking_email_snapshot), 'Your appointment is confirmed',
      format('Your appointment is confirmed for %s.', public.notification_when(b.date, b.start_minutes))
        || format(E'\n\nYour gift voucher pays for most of it, and %s is left to pay by bank transfer. The details are on your booking.', public.notification_money(b.total_gbp - coalesce(b.gift_covered_gbp, 0)))
        || E'\n\nSee or change your booking: {link}\n\nWarm wishes,\nVadim', '/account?booking=' || b.id::text
     where nullif(btrim(b.booking_email_snapshot), '') is not null;
  elsif b.booking_status = 'awaiting_payment_verification' and p.amount_gbp = 0 then
    select * into b from public.bookings where id = b.id;
    perform public.admin_verify_bank_transfer(b.id, gen_random_uuid(), b.updated_at, p.updated_at);
  elsif b.booking_status = 'confirmed' then
    -- Already confirmed, so no confirmation goes out by itself: tell the client it is fine.
    insert into public.event_outbox(event_type, aggregate_type, aggregate_id, deduplication_key, payload)
    values ('booking.health_ok', 'booking', b.id, 'booking.health_ok:' || b.id::text || ':' || extract(epoch from clock_timestamp())::text,
      jsonb_build_object('actor_type', 'admin', 'actor_id', auth.uid()::text)) returning id into v_event;
    v_email := nullif(btrim(b.booking_email_snapshot), '');
    select nullif(btrim(c.first_name), '') into v_first from public.clients c where c.id = b.client_id;
    if v_email is not null then
      insert into public.notification_deliveries(event_id, channel, audience, recipient, title, body, link_path)
      values (v_event, 'email', 'client', v_email, 'Your appointment is going ahead',
        format('Hi %s, thank you for your message. Everything is fine for your appointment on %s.', coalesce(v_first, 'there'), public.notification_when(b.date, b.start_minutes))
          || E'\n\nSee or change your booking: {link}' || E'\n\nWarm wishes,\nVadim', '/account?booking=' || b.id::text);
    end if;
  end if;
  return b.id;
end; $$;

-- ---------------------------------------------------------------------------------------------
-- The usual messages say that there is a health note, never what it is.
-- ---------------------------------------------------------------------------------------------
create or replace function public.notification_health_wording()
returns trigger language plpgsql security definer set search_path to '' as $$
declare v_event text; b public.bookings%rowtype; v_amount numeric;
begin
  select o.event_type into v_event from public.event_outbox o where o.id = new.event_id and o.aggregate_type = 'booking';
  if v_event is null or (tg_op = 'UPDATE' and new.body is not distinct from old.body) then return new; end if;
  select bk.* into b from public.bookings bk join public.event_outbox o on o.aggregate_id = bk.id where o.id = new.event_id;
  if b.health_check is null or b.health_check = 'none' then return new; end if;
  -- A change that costs more, while Vadim has still to say yes: the extra is not asked for yet.
  if new.audience = 'client' and b.health_check = 'ask' and new.body like '%Please pay the extra %' then
    new.body := split_part(new.body, 'Please pay the extra ', 1)
      || format('The extra %s is to pay once I have replied to your request.', split_part(split_part(new.body, 'Please pay the extra ', 2), ' ', 1))
      || case when new.body like '%If this is not right%' then E'\n\nIf this is not right' || split_part(new.body, 'If this is not right', 2) else '' end;
  end if;
  if v_event not in ('booking.created', 'booking.cash_requested', 'booking.bank_transfer_verified') then return new; end if;
  if new.audience = 'admin' then
    if b.health_check = 'ask' then
      new.title := new.title || ', health note to check';
      new.body := replace(replace(replace(new.body, ' Waiting for payment.', ''), ' Approve the request when you are happy to.', ''), ' Nothing to pay, it is confirmed.', ' Nothing to pay.')
        || E'\nHealth note: open the booking and say if it is fine to go ahead. The client is waiting for your reply.';
    elsif v_event = 'booking.created' then
      new.body := new.body || E'\nThere is a health note on the booking.';
    end if;
  elsif new.audience = 'client' and v_event = 'booking.created' and b.health_check = 'ask' and b.booking_status = 'awaiting_payment_verification' then
    -- A voucher pays it all, so the usual message would say it is confirmed.
    new.title := 'I have your request';
    new.body := format('Thank you. I have your request for %s at %s, and your time is kept.' || E'\nReference: %s\n\nI just want to check something with you first, and then I''ll confirm it. There is nothing to pay.',
      public.notification_when(b.date, b.start_minutes), b.address_snapshot, b.booking_reference) || E'\n\nSee or change your booking: {link}\n\nWarm wishes,\nVadim';
  elsif new.audience = 'client' and v_event = 'booking.bank_transfer_verified' then
    select p.amount_gbp into v_amount from public.booking_payments p where p.booking_id = b.id;
    if v_amount = 0 then new.body := replace(new.body, 'I have received your payment.', 'Your gift voucher covers it, so there is nothing to pay.'); end if;
  end if;
  return new;
end; $$;
drop trigger if exists notification_deliveries_health_wording on public.notification_deliveries;
create trigger notification_deliveries_health_wording before insert or update of body on public.notification_deliveries for each row execute function public.notification_health_wording();

-- ---------------------------------------------------------------------------------------------
-- While Vadim has still to say yes, nothing else goes out about that booking: not the payment details for a next session, not the morning reminder.
-- The client's list says that he replies first. The three functions are as they were, with that one line more.
-- ---------------------------------------------------------------------------------------------
create or replace function public.plan_next_session_payments(p_now timestamp with time zone DEFAULT clock_timestamp())
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
as $$
declare r record; v_event uuid; v_made integer := 0; v_bank jsonb; v_sign text := E'\n\nWarm wishes,\nVadim';
begin
  v_bank := (select s.value from public.business_settings s where s.key = 'bank_details');
  for r in
    select l.id, l.date, l.start_minutes, l.total_gbp, l.booking_reference, l.booking_email_snapshot, p.amount_gbp, p.payment_reference,
           nullif(btrim(c.first_name), '') as first_name, e.booking_status as earlier_status,
           ((e.date + make_interval(mins => e.start_minutes + e.treatment_duration_minutes)) at time zone 'Europe/London') <= p_now as earlier_over
      from public.bookings l
      join public.booking_payments p on p.booking_id = l.id
      join public.bookings e on e.id = l.pay_after_booking_id
      join public.clients c on c.id = l.client_id
     where l.booking_status = 'confirmed'
       and l.health_check is distinct from 'ask'
       and p.method = 'bank_transfer' and p.status = 'awaiting_transfer'
       and nullif(btrim(l.booking_email_snapshot), '') is not null
       and ((l.date + make_interval(mins => l.start_minutes)) at time zone 'Europe/London') > p_now
       and (e.booking_status in ('cancelled', 'no_show')
         or ((e.date + make_interval(mins => e.start_minutes + e.treatment_duration_minutes)) at time zone 'Europe/London') <= p_now
         or (e.date, e.start_minutes) >= (l.date, l.start_minutes))
     order by l.date, l.start_minutes, l.id
  loop
    v_event := null;
    insert into public.event_outbox(event_type, aggregate_type, aggregate_id, deduplication_key, payload)
    values ('booking.next_payment_due', 'booking', r.id, 'booking.next_payment_due:' || r.id::text, jsonb_build_object('booking_id', r.id))
    on conflict (deduplication_key) do nothing
    returning id into v_event;
    if v_event is null then continue; end if;
    insert into public.notification_deliveries(event_id, channel, audience, recipient, title, body, link_path)
    values (v_event, 'email', 'client', btrim(r.booking_email_snapshot), 'Payment for your next appointment',
      format(E'Hi %s,\n\n', coalesce(r.first_name, 'there'))
      || case when r.earlier_over and r.earlier_status in ('confirmed', 'completed') then 'Thank you for your appointment. ' else '' end
      || format('Your next appointment is on %s, and you can pay for it now: %s by bank transfer, using the reference %s.',
           public.notification_when(r.date, r.start_minutes), public.notification_money(coalesce(r.amount_gbp, r.total_gbp)),
           coalesce(r.payment_reference, r.booking_reference))
      || case when v_bank ? 'sort_code' and v_bank ? 'account_number' then
           format(E'\n\nAccount name: %s\nSort code: %s\nAccount number: %s', v_bank->>'account_name', v_bank->>'sort_code', v_bank->>'account_number')
             || case when v_bank ? 'bank_name' then format(E'\nBank: %s', v_bank->>'bank_name') else '' end
         else E'\n\nIf you need the bank details, just ask me.' end
      || E'\n\nSee or change your booking: {link}' || v_sign,
      '/account?booking=' || r.id::text);
    v_made := v_made + 1;
  end loop;
  return v_made;
end; $$;

create or replace function public.plan_day_of_reminders(p_now timestamp with time zone DEFAULT clock_timestamp())
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
as $$
declare
  v_local timestamp := p_now at time zone 'Europe/London';
  v_today date := v_local::date;
  v_minutes integer := extract(hour from v_local)::integer * 60 + extract(minute from v_local)::integer;
  v_from integer := public.business_setting_int('client_reminder_minutes', 480);
  v_day_start timestamptz := v_today::timestamp at time zone 'Europe/London';
  v_sign text := E'\n\nWarm wishes,\nVad';
  b record;
  v_event uuid;
  v_where text;
  v_made integer := 0;
begin
  if v_minutes < v_from then return 0; end if;
  for b in
    select bk.id, bk.start_minutes, bk.booking_email_snapshot, bk.address_snapshot,
           nullif(btrim(c.first_name), '') as first_name
      from public.bookings bk
      join public.clients c on c.id = bk.client_id
     where bk.date = v_today
       and bk.booking_status = 'confirmed'
       and bk.health_check is distinct from 'ask'
       and nullif(btrim(bk.booking_email_snapshot), '') is not null
       and bk.start_minutes >= v_minutes + 60
       and not exists (
         select 1
           from public.notification_deliveries d
           join public.event_outbox e on e.id = d.event_id
          where e.aggregate_type = 'booking' and e.aggregate_id = bk.id
            and d.audience = 'client' and d.channel = 'email' and d.created_at >= v_day_start)
     order by bk.start_minutes, bk.id
  loop
    v_event := null;
    insert into public.event_outbox(event_type, aggregate_type, aggregate_id, deduplication_key, payload)
    values ('booking.reminder', 'booking', b.id, 'booking.reminder:' || b.id::text || ':' || v_today::text, jsonb_build_object('date', v_today))
    on conflict (deduplication_key) do nothing
    returning id into v_event;
    if v_event is null then continue; end if;
    v_where := b.address_snapshot;
    insert into public.notification_deliveries(event_id, channel, audience, recipient, title, body, link_path)
    values (v_event, 'email', 'client', btrim(b.booking_email_snapshot), 'Your appointment is today',
      format('Hi %s, a quick reminder: your appointment is today at %s%s. I''m looking forward to seeing you!',
        coalesce(b.first_name, 'there'),
        lpad((b.start_minutes / 60)::text, 2, '0') || ':' || lpad((b.start_minutes % 60)::text, 2, '0'),
        case when v_where = '' then '' else ', at ' || v_where end)
        || E'\n\nYou can see or change your booking here: {link}' || v_sign,
      '/account?booking=' || b.id::text);
    v_made := v_made + 1;
  end loop;
  return v_made;
end;
$$;

create or replace function public.list_my_bookings()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
as $$
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(row order by (row->>'date') desc, (row->>'start_minutes')::integer desc) from (
    select jsonb_build_object('id', b.id, 'booking_reference', b.booking_reference, 'booking_status', b.booking_status,
      'date', b.date, 'start_minutes', b.start_minutes, 'treatment_duration_minutes', b.treatment_duration_minutes,
      'total_gbp', b.total_gbp, 'amount_gbp', p.amount_gbp, 'gift_covered_gbp', b.gift_covered_gbp, 'payment_method', p.method, 'payment_status', p.status,
      'late_fee_status', b.late_fee_status, 'late_fee_due_gbp', b.late_fee_due_gbp, 'refund_due_gbp', b.refund_due_gbp,
      'balance_due_gbp', b.balance_due_gbp,
      -- Vadim replies first: nothing is to be paid yet. Never why.
      'waiting_for_reply', b.health_check is not distinct from 'ask',
      'pay_after_date', e.date, 'pay_after_start_minutes', e.start_minutes,
      'services', (select string_agg(s.service_name_snapshot, ', ' order by s.position) from public.booking_sessions s where s.booking_id = b.id)) as row
    from public.bookings b
    join public.clients c on c.id = b.client_id
    join public.booking_payments p on p.booking_id = b.id
    left join public.bookings e on e.id = b.pay_after_booking_id
    where c.auth_user_id = auth.uid()
    order by b.date desc, b.start_minutes desc limit 50) q), '[]'::jsonb);
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- To check: a health note waiting for Vadim is listed too, also on a booking that is already confirmed or paid.
-- ---------------------------------------------------------------------------------------------
create or replace function public.admin_payment_review_queue(p_offset integer DEFAULT 0)
 RETURNS SETOF bookings
 LANGUAGE plpgsql
 SET search_path TO ''
as $$
begin
  if auth.uid() is null or coalesce((auth.jwt()->>'is_anonymous')::boolean,false)
     or not public.is_booking_admin() then
    raise exception 'Admin authorization required' using errcode='42501';
  end if;
  if p_offset is null or p_offset < 0 or p_offset > 10000 then
    raise exception 'Invalid page' using errcode='22023';
  end if;
  return query select b.* from public.bookings b
  join public.booking_payments p on p.booking_id=b.id
  cross join lateral (select
    b.date + make_interval(mins => b.start_minutes + b.treatment_duration_minutes) <= (now() at time zone 'Europe/London') as ended,
    b.date <= ((now() at time zone 'Europe/London')::date + 56) as within_8_weeks) t
  cross join lateral (select b.health_check is not distinct from 'ask' and not t.ended
    and b.booking_status in ('awaiting_transfer','awaiting_payment_verification','awaiting_cash_approval','confirmed') as ask) h
  cross join lateral (select (not h.ask and b.booking_status in ('confirmed','completed') and not t.ended
    and ((p.method='bank_transfer' and p.status='awaiting_transfer')
      or (p.status='paid' and coalesce(b.balance_due_gbp, 0) > 0 and b.balance_reported_at is null))) is true as coming) c
  where (not c.coming or t.within_8_weeks) and ( h.ask
     -- A health note Vadim has not looked at yet (above), or money.
     or (b.booking_status='awaiting_transfer' and p.method='bank_transfer' and p.status='awaiting_transfer')
     or (b.booking_status='awaiting_payment_verification' and p.method='bank_transfer' and p.status='awaiting_verification')
     or (b.booking_status='awaiting_cash_approval' and p.method='cash' and p.status='awaiting_approval')
     -- Confirmed, bank transfer not received: from the moment it is confirmed.
     or (b.booking_status in ('confirmed','completed') and p.method='bank_transfer' and p.status in ('awaiting_transfer','awaiting_verification'))
     -- Confirmed, cash not marked received: once the session is over.
     or (b.booking_status in ('confirmed','completed') and p.method='cash' and p.status='approved' and t.ended)
     -- An extra still to pay on a paid booking (extra time, or a change that cost more): from the moment it is owed.
     or (b.booking_status in ('confirmed','completed') and p.status='paid' and b.balance_due_gbp > 0))
  order by c.coming, b.date, b.start_minutes, b.id offset p_offset limit 51;
end; $$;

-- ---------------------------------------------------------------------------------------------
-- The day before: towels, and an easy way to say "I'm unwell". Once for each booking and date, by email, from 17:00 until 21:00.
-- ---------------------------------------------------------------------------------------------
create or replace function public.plan_day_before_reminders(p_now timestamptz default clock_timestamp())
returns integer language plpgsql security definer set search_path to '' as $$
declare v_local timestamp := p_now at time zone 'Europe/London'; v_day date := v_local::date + 1; v_event uuid; v_made integer := 0; b record;
  v_minutes integer := extract(hour from v_local)::integer * 60 + extract(minute from v_local)::integer;
begin
  if v_minutes < public.business_setting_int('client_day_before_minutes', 1020) or v_minutes >= 1260 then return 0; end if;
  for b in
    select bk.id, bk.date, bk.start_minutes, bk.booking_email_snapshot, bk.address_snapshot, nullif(btrim(c.first_name), '') as first_name
      from public.bookings bk join public.clients c on c.id = bk.client_id
     where bk.date = v_day and bk.booking_status = 'confirmed' and bk.health_check is distinct from 'ask' and nullif(btrim(bk.booking_email_snapshot), '') is not null
       -- Not right on top of another email about the same booking: it waits for a later round.
       and not exists (select 1 from public.notification_deliveries d join public.event_outbox e on e.id = d.event_id
         where e.aggregate_type = 'booking' and e.aggregate_id = bk.id and d.audience = 'client' and d.channel = 'email' and d.created_at > p_now - interval '2 hours')
     order by bk.start_minutes, bk.id
  loop
    v_event := null;
    insert into public.event_outbox(event_type, aggregate_type, aggregate_id, deduplication_key, payload)
    values ('booking.reminder_day_before', 'booking', b.id, 'booking.reminder_day_before:' || b.id::text || ':' || b.date::text, jsonb_build_object('date', b.date))
    on conflict (deduplication_key) do nothing returning id into v_event;
    if v_event is null then continue; end if;
    insert into public.notification_deliveries(event_id, channel, audience, recipient, title, body, link_path)
    values (v_event, 'email', 'client', btrim(b.booking_email_snapshot), 'Your massage is tomorrow',
      format('Hi %s, your massage is tomorrow, %s, at %s.', coalesce(b.first_name, 'there'), public.notification_when(b.date, b.start_minutes), b.address_snapshot)
        || E'\n\nPlease have 2 large towels ready.\n\nFeeling unwell or a new rash? Just reply and we''ll move it, no fee.\n\nSee or change your booking: {link}\n\nWarm wishes,\nVadim',
      '/account?booking=' || b.id::text);
    v_made := v_made + 1;
  end loop;
  return v_made;
end; $$;

-- Health records are kept for seven years after the client's last visit, then removed (ISRM's rule). One about somebody under 18 is kept until they are
-- well past 21: the app does not know a birthday, so 26 years covers any age.
create or replace function public.purge_old_health_checks(p_now timestamptz default clock_timestamp())
returns integer language plpgsql security definer set search_path to '' as $$
declare v_count integer;
begin
  perform set_config('vad.health_purge', 'on', true);
  delete from public.booking_health_checks h using public.bookings b
    where b.id = h.booking_id and not exists (select 1 from public.bookings x where x.client_id = b.client_id and x.date > ((p_now at time zone 'Europe/London')::date - case when jsonb_path_exists(h.people, '$[*].agreed[*]') then interval '26 years' else interval '7 years' end));
  get diagnostics v_count = row_count;
  perform set_config('vad.health_purge', '', true);
  return v_count;
end; $$;

-- The client's booking, as before, with whether the health question is answered. While Vadim has still to say yes, paying later is not offered either.
CREATE OR REPLACE FUNCTION public.get_my_booking(p_booking_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare v_result jsonb;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 select jsonb_build_object(
  'id',b.id,'booking_reference',b.booking_reference,'booking_status',b.booking_status,
  'booking_email_snapshot',b.booking_email_snapshot,'date',b.date,'start_minutes',b.start_minutes,
  'treatment_duration_minutes',b.treatment_duration_minutes,'total_gbp',b.total_gbp,
  'service_area_name_snapshot',b.service_area_name_snapshot,
  'address_line_1_snapshot',b.address_line_1_snapshot,'address_line_2_snapshot',b.address_line_2_snapshot,
  'city_snapshot',b.city_snapshot,'postcode_snapshot',b.postcode_snapshot,'address_snapshot',b.address_snapshot,'area_check',b.area_check,
  'late_fee_status',b.late_fee_status,'late_fee_due_gbp',b.late_fee_due_gbp,'refund_due_gbp',b.refund_due_gbp,'balance_due_gbp',b.balance_due_gbp,'balance_reported_at',b.balance_reported_at,
  'booking_extensions',(select coalesce(jsonb_agg(jsonb_build_object('id',x.id,'minutes',x.minutes,'price_gbp',x.price_gbp,'pay_by',x.pay_by,
    'service_name_snapshot',x.service_name_snapshot,'recipient_name',x.recipient_name,'created_at',x.created_at) order by x.created_at),'[]'::jsonb)
    from public.booking_extensions x where x.booking_id=b.id),
  'extra_bank',case when b.balance_due_gbp > 0 and p.status='paid' and b.health_check is distinct from 'ask' then (select jsonb_build_object('account_name',s.value->>'account_name',
    'bank_name',s.value->>'bank_name','sort_code',s.value->>'sort_code','account_number',s.value->>'account_number')
    from public.business_settings s where s.key='bank_details') end,
  'cancelled_at',b.cancelled_at,
  'gift_covered_gbp',b.gift_covered_gbp,'gift_from',(select g.from_name from public.gift_vouchers g where g.id=b.gift_voucher_id),
  'booking_sessions',(select coalesce(jsonb_agg(jsonb_build_object('id',s.id,'service_id',s.service_id,'position',s.position,'duration_minutes',s.duration_minutes,
    'recipient_name',s.recipient_name,'service_name_snapshot',s.service_name_snapshot,'unit_price_gbp',s.unit_price_gbp) order by s.position),'[]'::jsonb)
    from public.booking_sessions s where s.booking_id=b.id),
  'booking_payments',jsonb_build_object('method',p.method,'status',p.status,'payment_reference',p.payment_reference,
    'transfer_declared_at',p.transfer_declared_at,'amount_gbp',p.amount_gbp),
  'pay_after_session',(select jsonb_build_object('id',e.id,'date',e.date,'start_minutes',e.start_minutes,'booking_status',e.booking_status,
      'auto_confirm',public.auto_confirm_later_sessions())
    from public.bookings e where e.id=b.pay_after_booking_id),
  'earlier_session',case when b.pay_after_booking_id is null and b.booking_status='awaiting_transfer' and p.status='awaiting_transfer'
      and p.method='bank_transfer' and b.area_check is null and b.health_check is distinct from 'ask' then
    (select jsonb_build_object('id',e.id,'date',e.date,'start_minutes',e.start_minutes,'booking_status',e.booking_status,
      'auto_confirm',public.auto_confirm_later_sessions())
      from public.bookings e where e.id=public.earlier_session_to_pay_first(b.id)) end
 ,'health',public.booking_health_for_client(b.id)
 ) into v_result from public.bookings b join public.clients c on c.id=b.client_id
 join public.booking_payments p on p.booking_id=b.id
 where b.id=p_booking_id and (c.auth_user_id=auth.uid()
   or (c.id::text=coalesce(auth.jwt()->>'link_client','') and b.id::text=coalesce(auth.jwt()->>'link_booking','')));
 if v_result is null then raise exception 'Booking is not available to this client' using errcode='42501'; end if;
 return v_result;
end; $function$;

-- As before: a later session is confirmed by itself, but not while its health note waits for Vadim.
CREATE OR REPLACE FUNCTION public.confirm_pay_after_session(p_booking_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare b public.bookings%rowtype; p public.booking_payments%rowtype; e public.bookings%rowtype; v_event uuid; v_name text; v_first text;
  v_when text; v_earlier text; v_email text; v_sign text := E'\n\nWarm wishes,\nVadim';
begin
  select * into b from public.bookings where id = p_booking_id for update;
  select * into p from public.booking_payments where booking_id = p_booking_id for update;
  if b.id is null or p.id is null or b.pay_after_booking_id is null or b.booking_status <> 'awaiting_transfer'
    or p.method <> 'bank_transfer' or p.status <> 'awaiting_transfer' or b.health_check = 'ask' then
    return false;
  end if;
  select * into e from public.bookings where id = b.pay_after_booking_id;
  if e.booking_status is distinct from 'confirmed' then return false; end if;
  update public.bookings set booking_status = 'confirmed', payment_reservation_expires_at = null where id = b.id;
  insert into public.event_outbox(event_type, aggregate_type, aggregate_id, deduplication_key, payload)
  values ('booking.confirmed_pay_after', 'booking', b.id, 'booking.confirmed_pay_after:' || b.id::text,
    jsonb_build_object('booking_id', b.id, 'pay_after_booking_id', e.id, 'booking_status', 'confirmed', 'payment_status', p.status, 'amount_gbp', p.amount_gbp))
  on conflict (deduplication_key) do nothing
  returning id into v_event;
  if v_event is null then return true; end if;
  select btrim(coalesce(c.first_name, '') || ' ' || coalesce(c.last_name, '')), nullif(btrim(c.first_name), '') into v_name, v_first
    from public.clients c where c.id = b.client_id;
  v_name := coalesce(nullif(v_name, ''), 'A client');
  v_when := public.notification_when(b.date, b.start_minutes);
  v_earlier := public.notification_when(e.date, e.start_minutes);
  v_email := nullif(btrim(b.booking_email_snapshot), '');
  if v_email is not null then
    insert into public.notification_deliveries(event_id, channel, audience, recipient, title, body, link_path)
    values (v_event, 'email', 'client', v_email, 'Your appointment is confirmed',
      format('Your appointment is confirmed for %s at %s.' || E'\n%s.\nReference: %s', v_when, b.address_snapshot,
        coalesce(public.booking_people_sentence(b.id), b.treatment_duration_minutes || ' minutes'), b.booking_reference)
      || format(E'\n\nThere is nothing to pay yet. After your appointment on %s, I''ll send you the details to pay %s for this one.',
        v_earlier, public.notification_money(coalesce(p.amount_gbp, b.total_gbp)))
      || E'\n\nSee or change your booking: {link}' || v_sign,
      '/account?booking=' || b.id::text);
  end if;
  insert into public.notification_deliveries(event_id, channel, audience, recipient, title, body, link_path, status, sent_at)
  values (v_event, 'in_app', 'admin', 'admin', format('%s booked another session', v_name),
    format('%s, %s minutes, %s. Confirmed automatically, to be paid after their session on %s.', v_when, b.treatment_duration_minutes,
      public.notification_money(b.total_gbp), v_earlier), '/admin/bookings/' || b.id::text, 'sent', clock_timestamp());
  return true;
end; $function$;


-- ---------------------------------------------------------------------------------------------
-- Who may call what
-- ---------------------------------------------------------------------------------------------
revoke all on function public.health_record_is_locked(), public.booking_health_on_insert(), public.payment_health_guard(), public.booking_health_on_update(),
  public.notification_health_wording(), public.health_answered_by(), public.health_not_cleared(public.booking_health_checks), public.health_names(uuid), public.last_health_check(uuid, text[], uuid), public.latest_health_check(uuid, text[], uuid),
  public.read_health_answer(jsonb, uuid, text[], uuid), public.booking_health_for_client(uuid) from public, anon, authenticated;
revoke all on function public.health_check_form(text[]) from public;
grant execute on function public.health_check_form(text[]) to anon, authenticated;
revoke all on function public.answer_health_by_key(uuid, text, jsonb) from public;
grant execute on function public.answer_health_by_key(uuid, text, jsonb) to anon, authenticated;
revoke all on function public.book_with_health_check(uuid, uuid, text, uuid, jsonb, uuid[], uuid, text, text, text, text, text, text, text, text, text, text, text, jsonb),
  public.answer_my_health_check(uuid, jsonb), public.admin_booking_health(uuid), public.admin_health_ok(uuid, timestamptz, text) from public, anon;
grant execute on function public.book_with_health_check(uuid, uuid, text, uuid, jsonb, uuid[], uuid, text, text, text, text, text, text, text, text, text, text, text, jsonb),
  public.answer_my_health_check(uuid, jsonb), public.admin_booking_health(uuid), public.admin_health_ok(uuid, timestamptz, text) to authenticated;
revoke all on function public.plan_day_before_reminders(timestamptz), public.purge_old_health_checks(timestamptz) from public, anon, authenticated;
grant execute on function public.plan_day_before_reminders(timestamptz), public.purge_old_health_checks(timestamptz) to service_role;
