# The test copy

A second, separate copy of the app's database with made-up clients. Set up on 27 December 2026 (ADR-131). It costs nothing.

## Why

Every update gets its own preview link from Vercel. Until this was set up, those links used the **live** database: a test booking on a preview was a real booking. Now they use the test copy.

| | Live app | Test copy |
| --- | --- | --- |
| Address | booking.vadmassage.com | the preview link in each pull request |
| Supabase project | `massage-booking-v2-dev` (the name is old; it is the live one) | `massage-booking-test-copy` |
| Clients | real | made up, all with `@example.test` addresses |
| Emails, Telegram, Google Calendar | on | off: the test copy has none of those keys |
| How to tell | no banner | a yellow **TEST COPY** strip at the top of every page |

If a preview's settings point at the live database again, or the TEST COPY strip is switched off, `vite.config.js` stops it being built.

## Trying an update

1. Open the preview link in the pull request. Vercel asks you to sign in first.
2. Check the yellow strip is there.
3. Make a booking, move it, cancel it. Open `/admin` and look at it from your side.

## For Claude: keeping it in step

- **Before asking Vadim to test a pull request that has SQL:** run its migration on `massage-booking-test-copy` (Supabase connector), so the preview matches. Never on the live project: Vadim runs that himself.
- **Fresh bookings:** run `supabase/test-copy/seed.sql` there again. It adds made-up bookings around today, and refuses to run on a database with real clients.
- **Never copy live data into it.** Previews are for pretend people only.
- **Settings outside the database:** Authentication, "Allow anonymous sign-ins" on (guests book without an account).
- A free Supabase project pauses after a quiet week. "Resume project" in the dashboard wakes it; nothing is lost. The free plan allows two running projects.
- A load test (10 to 100 pretend users) belongs here and never on the live app.
