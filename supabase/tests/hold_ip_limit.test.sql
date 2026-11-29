begin;

create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions, pg_temp;

select plan(7);

-- ADR-118: at most 4 times held at once from one internet connection (or one AI assistant's account). The day is in chain mode, so
-- each new time is the free edge of the chain: after key 1's 480 is let go the chain is 600-900, and its next edge is 960, then 1080.
select set_config('test.horizon_date', ((now() at time zone 'Europe/London')::date + 32)::text, true);
delete from public.booking_holds where client_key like 'ip-limit-key-%';
delete from public.calendar_blocks where date = current_setting('test.horizon_date')::date;
delete from public.working_hours_overrides where date = current_setting('test.horizon_date')::date;
insert into public.working_hours_overrides (date, available, start_minutes, end_minutes, start_mode, fixed_start_minutes)
values (current_setting('test.horizon_date')::date, true, 480, 1320, 'flexible', null);

create function pg_temp.hold_from(p_key text, p_ip text, p_start integer) returns void language plpgsql as $$
begin
  perform set_config('request.headers', json_build_object('cf-connecting-ip', p_ip, 'x-forwarded-for', '6.6.6.6')::text, true);
  perform * from public.create_booking_hold(current_setting('test.horizon_date')::date, p_start, 60, p_key);
end $$;

select lives_ok($$select pg_temp.hold_from('ip-limit-key-0000000000001', '203.0.113.7', 480)$$, 'first hold from a connection');
select lives_ok($$select pg_temp.hold_from('ip-limit-key-0000000000002', '203.0.113.7', 600)$$, 'second hold');
select lives_ok($$select pg_temp.hold_from('ip-limit-key-0000000000003', '203.0.113.7', 720)$$, 'third hold');
select lives_ok($$select pg_temp.hold_from('ip-limit-key-0000000000004', '203.0.113.7', 840)$$, 'fourth hold');
select throws_ok($$select pg_temp.hold_from('ip-limit-key-0000000000005', '203.0.113.7', 960)$$, '22023', null,
  'a fifth browser key on the same connection is refused');
select lives_ok($$select pg_temp.hold_from('ip-limit-key-0000000000001', '203.0.113.7', 960)$$,
  'at the limit, a browser can still move its own held time');
select lives_ok($$select pg_temp.hold_from('ip-limit-key-0000000000006', '198.51.100.9', 1080)$$,
  'another connection is not affected (a made-up x-forwarded-for is ignored when Cloudflare names the address)');

select * from finish();
rollback;
