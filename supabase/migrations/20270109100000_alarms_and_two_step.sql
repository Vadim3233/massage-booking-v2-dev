-- Alarms for what used to fail in silence, and two-step sign-in for the Admin (ADR-131).
-- Safe to run while clients are booking. Run it before the website update: the health page answers "not well" until it is here. Until the Admin sets up two-step sign-in, signing in works as before.

-- ---------------------------------------------------------------------------------------------
-- 1. Alarms
-- ---------------------------------------------------------------------------------------------

-- When the every-minute sender last finished, and which of its jobs keep failing. One row.
create table public.sender_heartbeat (
  id boolean primary key default true constraint sender_heartbeat_single_row check (id),
  last_run_at timestamptz not null default clock_timestamp(),
  failing jsonb not null default '{}'::jsonb
);

-- Short messages about the app itself (not about a booking), sent to the Admin's Telegram, or by email when Telegram does not work.
create table public.system_alerts (
  id uuid primary key default gen_random_uuid(),
  kind text not null constraint system_alerts_kind_valid check (kind in ('page_crash', 'message_failed', 'calendar', 'sender_job')),
  alert_key text not null,
  title text not null,
  body text not null,
  link_path text,
  occurrences integer not null default 1,
  status text not null default 'pending' constraint system_alerts_status_valid check (status in ('pending', 'sending', 'sent', 'failed')),
  attempt_count integer not null default 0,
  last_error text,
  next_attempt_at timestamptz not null default clock_timestamp(),
  sent_at timestamptz,
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp()
);
create index system_alerts_queue_idx on public.system_alerts (next_attempt_at) where status <> 'sent';
create index system_alerts_recent_idx on public.system_alerts (kind, created_at desc);

alter table public.sender_heartbeat enable row level security;
alter table public.system_alerts enable row level security;
revoke all on table public.sender_heartbeat, public.system_alerts from public, anon, authenticated;
grant select, insert, update, delete on table public.sender_heartbeat, public.system_alerts to service_role;

-- Adds an alert. The same thing again within a day only adds to its count. One kind sends at most five new ones an hour, so a bad hour never
-- floods the Admin's phone; crashes, whose address is public, three an hour and ten a day. When messages to people go over the limit, one last
-- alert says there are more, so nobody thinks five was all of them. True when a new alert was made.
create function public.raise_system_alert(p_kind text, p_key text, p_title text, p_body text, p_link_path text default null)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  perform pg_advisory_xact_lock(42421, hashtext(p_kind));
  select a.id into v_id from public.system_alerts a
  where a.kind = p_kind and a.alert_key = p_key and p_key <> 'more' and a.created_at > clock_timestamp() - interval '24 hours'
  order by a.created_at desc limit 1;
  if v_id is not null then
    update public.system_alerts set occurrences = least(occurrences + 1, 1000000), updated_at = clock_timestamp() where id = v_id;
    return false;
  end if;
  if (select count(*) from public.system_alerts a where a.kind = p_kind and a.created_at > clock_timestamp() - interval '1 hour') >= (case when p_kind = 'page_crash' then 3 else 5 end)
    or (p_kind = 'page_crash' and (select count(*) from public.system_alerts a where a.kind = p_kind and a.created_at > clock_timestamp() - interval '24 hours') >= 10) then
    if p_kind = 'message_failed' and not exists (select 1 from public.system_alerts a where a.kind = p_kind and a.alert_key = 'more' and a.created_at > clock_timestamp() - interval '1 hour') then
      insert into public.system_alerts(kind, alert_key, title, body, link_path)
      values (p_kind, 'more', 'More messages could not be sent', 'Several messages have failed in the last hour, more than I can list here. Email or Telegram itself may be down. Open Alerts to see which messages were not sent, and tell Claude.', '/admin/alerts');
      return true;
    end if;
    return false;
  end if;
  insert into public.system_alerts(kind, alert_key, title, body, link_path)
  values (p_kind, left(p_key, 200), left(p_title, 200), left(p_body, 1500), left(p_link_path, 300));
  return true;
end;
$$;

-- A page that broke on somebody's phone, told by the page itself (api/client-error.js cleans it first).
create function public.record_page_crash(p_page text, p_message text, p_device text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_page text := left(coalesce(nullif(btrim(p_page), ''), '/'), 120);
  v_message text := left(coalesce(nullif(btrim(p_message), ''), 'No details'), 300);
  v_device text := left(coalesce(nullif(btrim(p_device), ''), 'Unknown device'), 60);
begin
  return public.raise_system_alert('page_crash', md5(v_page || '|' || v_message), 'A page broke for someone',
    'Page: ' || v_page || E'\nDevice: ' || v_device || E'\nWhat the browser said: ' || v_message
    || E'\n\nYou will hear about this one once a day at most, however many people see it.');
end;
$$;

-- An email or Telegram message that was tried five times and given up on. Only one that was really being sent counts: the app also stops
-- waiting messages on purpose (a client who left Telegram, a receipt taken back). A client's Telegram message is a copy, so it counts only
-- when there is no email of the same news.
create function public.alert_message_given_up()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.channel <> 'in_app' and new.status = 'failed' and new.attempt_count >= 5 and old.status = 'sending'
    and (new.channel <> 'telegram_client' or not exists (select 1 from public.notification_deliveries d where d.event_id = new.event_id and d.channel = 'email' and d.audience = 'client')) then
    -- A problem making the alert must never undo the record of the message itself.
    begin
      perform public.raise_system_alert('message_failed', new.id::text,
        case when new.channel = 'email' then 'An email could not be sent' else 'A Telegram message could not be sent' end,
        case when new.audience = 'client' then 'For a client: ' else 'For you: ' end || '"' || new.title || '"'
        || E'\nReason: ' || coalesce(new.last_error, 'Unknown')
        || E'\n\nThe app tried 5 times and stopped.' || case when new.audience = 'client' then ' Please contact the client yourself.' else '' end,
        new.link_path);
    exception when others then null;
    end;
  end if;
  return null;
end;
$$;
create trigger notification_deliveries_given_up after update of status on public.notification_deliveries
  for each row execute function public.alert_message_given_up();

-- Google Calendar stopped accepting the connection.
create function public.alert_calendar_disconnected()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status = 'needs_reconnect' and old.status is distinct from 'needs_reconnect' then
    begin
      perform public.raise_system_alert('calendar', 'needs_reconnect', 'Google Calendar has disconnected',
        'New bookings are safe in the app, but they are not being copied to your Google Calendar. Open More, Google Calendar, and press "Connect again".',
        '/admin/settings/google-calendar');
    exception when others then null;
    end;
  end if;
  return null;
end;
$$;
create trigger calendar_connection_disconnected after update of status on public.calendar_connection
  for each row execute function public.alert_calendar_disconnected();

-- Called by the sender at the end of every run, with the jobs that failed in it. A job that fails five runs in a row makes an alert; one
-- that works again starts from nothing. Old alerts are cleared out here too.
create function public.record_sender_run(p_failed text[] default '{}')
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_before jsonb;
  v_after jsonb := '{}'::jsonb;
  v_job text;
  v_count integer;
begin
  insert into public.sender_heartbeat(id) values (true) on conflict (id) do nothing;
  select h.failing into v_before from public.sender_heartbeat h where h.id for update;
  for v_job in select distinct left(j, 40) from unnest(coalesce(p_failed, '{}')) j where j is not null loop
    v_count := least(coalesce((v_before ->> v_job)::integer, 0) + 1, 1000000);
    v_after := v_after || jsonb_build_object(v_job, v_count);
    if v_count = 5 then
      perform public.raise_system_alert('sender_job', v_job, 'One of the automatic jobs is failing',
        'The job "' || v_job || '" has failed 5 times in a row. Other messages are still going out. Please tell Claude: "the sender job ' || v_job || ' is failing".');
    end if;
  end loop;
  update public.sender_heartbeat set last_run_at = clock_timestamp(), failing = v_after where id;
  -- A message whose fifth try was cut off half way would wait for ever: it is written down as failed, which makes its alert.
  update public.notification_deliveries set status = 'failed', last_error = coalesce(last_error, 'The last try was cut off')
  where status = 'sending' and attempt_count >= 5 and updated_at < clock_timestamp() - interval '10 minutes';
  delete from public.system_alerts where created_at < clock_timestamp() - interval '90 days';
end;
$$;

create function public.claim_system_alerts(p_limit integer default 5)
returns setof public.system_alerts
language sql
security definer
set search_path = ''
as $$
  with picked as (
    select a.id from public.system_alerts a
    where a.attempt_count < 5
      and ((a.status in ('pending', 'failed') and a.next_attempt_at <= clock_timestamp())
        or (a.status = 'sending' and a.updated_at < clock_timestamp() - interval '10 minutes'))
    order by a.created_at
    limit least(greatest(coalesce(p_limit, 5), 1), 20)
    for update skip locked
  )
  update public.system_alerts a set status = 'sending', attempt_count = a.attempt_count + 1, updated_at = clock_timestamp()
  from picked where a.id = picked.id
  returning a.*;
$$;

create function public.complete_system_alert(p_id uuid, p_ok boolean, p_error text default null)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.system_alerts set
    status = case when p_ok then 'sent' else 'failed' end,
    sent_at = case when p_ok then clock_timestamp() end,
    last_error = case when p_ok then null else left(coalesce(p_error, 'Unknown error'), 500) end,
    next_attempt_at = case when p_ok then next_attempt_at else clock_timestamp() + make_interval(mins => 2 * attempt_count * attempt_count) end,
    updated_at = clock_timestamp()
  where id = p_id and status = 'sending';
$$;

-- What the public health page (api/health.js) says: only yes or no for each part, never a number, a name or a reason.
create function public.app_health()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_sender boolean;
  v_messages boolean;
  v_booking boolean := true;
begin
  v_sender := exists (select 1 from public.sender_heartbeat h where h.last_run_at > clock_timestamp() - interval '6 minutes');
  -- Something should have gone out more than fifteen minutes ago and nobody has tried.
  v_messages := not exists (
    select 1 from public.notification_deliveries d
    where d.channel in ('email', 'telegram') and d.attempt_count < 5 and d.status in ('pending', 'failed', 'sending')
      and d.next_attempt_at < clock_timestamp() - interval '15 minutes'
      and (d.status <> 'sending' or d.updated_at < clock_timestamp() - interval '15 minutes'));
  -- The same question the booking page asks. No free time is a fine answer; an error is not.
  begin
    perform public.get_booking_availability((clock_timestamp() at time zone 'Europe/London')::date + 7, 60);
  exception when others then v_booking := false;
  end;
  return jsonb_build_object('sender', v_sender, 'messages', v_messages, 'booking', v_booking);
end;
$$;

revoke all on function public.raise_system_alert(text, text, text, text, text) from public, anon, authenticated;
revoke all on function public.record_page_crash(text, text, text) from public, anon, authenticated;
revoke all on function public.alert_message_given_up() from public, anon, authenticated;
revoke all on function public.alert_calendar_disconnected() from public, anon, authenticated;
revoke all on function public.record_sender_run(text[]) from public, anon, authenticated;
revoke all on function public.claim_system_alerts(integer) from public, anon, authenticated;
revoke all on function public.complete_system_alert(uuid, boolean, text) from public, anon, authenticated;
revoke all on function public.app_health() from public, anon, authenticated;
grant execute on function public.record_page_crash(text, text, text) to service_role;
grant execute on function public.record_sender_run(text[]) to service_role;
grant execute on function public.claim_system_alerts(integer) to service_role;
grant execute on function public.complete_system_alert(uuid, boolean, text) to service_role;
grant execute on function public.app_health() to service_role;

-- ---------------------------------------------------------------------------------------------
-- 2. Two-step sign-in for the Admin
-- ---------------------------------------------------------------------------------------------

-- Every Admin action and every Admin-only row asks this function. Once the Admin has an authenticator app set up, a password alone is no
-- longer enough: the sign-in must also have passed the code (Supabase calls that "aal2"). Without one it answers as before.
create or replace function public.is_booking_admin()
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (select 1 from public.admin_users where user_id = auth.uid())
    and (coalesce(auth.jwt() ->> 'aal', '') = 'aal2'
      or not exists (select 1 from auth.mfa_factors f where f.user_id = auth.uid() and f.status = 'verified'));
$$;

-- Whether this account is the Admin's, whatever step the sign-in has reached. It opens nothing. The page where a client allows an AI
-- assistant uses it, so that the Admin's account is still refused there before the code is typed.
create function public.is_admin_account()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.admin_users where user_id = auth.uid());
$$;
revoke all on function public.is_admin_account() from public, anon;
grant execute on function public.is_admin_account() to authenticated;

-- Before the code is typed the Admin's account is not the Admin yet, and must not be taken for a client either: signed in as
-- the Admin, no client profile can be joined to that account.
create function public.keep_admin_account_off_clients()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.auth_user_id = auth.uid() and exists (select 1 from public.admin_users where user_id = new.auth_user_id) then
    raise exception 'Admin accounts cannot be activated as client accounts' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke all on function public.keep_admin_account_off_clients() from public, anon, authenticated;
create trigger clients_not_the_admin_insert before insert on public.clients
  for each row when (new.auth_user_id is not null) execute function public.keep_admin_account_off_clients();
create trigger clients_not_the_admin_update before update of auth_user_id on public.clients
  for each row when (new.auth_user_id is not null and new.auth_user_id is distinct from old.auth_user_id) execute function public.keep_admin_account_off_clients();
