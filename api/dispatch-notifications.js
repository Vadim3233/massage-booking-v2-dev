import { timingSafeEqual } from 'node:crypto'
import { createClient } from '@supabase/supabase-js'
import { createDispatcher, readConfig } from '../server/notifications.js'
import { createFamilySender } from '../server/familyAlerts.js'
import { createSystemAlertSender } from '../server/systemAlerts.js'
import { planWeeklySummary } from '../server/weeklySummary.js'
import { calendarConfigured, createCalendarSync, readCalendarConfig } from '../server/calendarSync.js'

function authorised(header, secret) {
  if (!secret || !header) return false
  const expected = Buffer.from(`Bearer ${secret}`)
  const given = Buffer.from(String(header))
  return given.length === expected.length && timingSafeEqual(given, expected)
}

// What is waiting is sent ten at a time, for a few rounds. With the sender called only once a day, a morning's reminders must not wait for tomorrow.
async function sendAll(dispatcher, { rounds = 5, limit = 10, budgetMs = 6000, now = Date.now } = {}) {
  const started = now()
  let total = null
  for (let round = 0; round < rounds; round += 1) {
    const result = await dispatcher.dispatch({ limit })
    total = total ? { ...total, claimed: total.claimed + result.claimed, sent: total.sent + result.sent, failed: total.failed + result.failed } : result
    if (result.claimed < limit || now() - started > budgetMs) break
  }
  return total
}

// Exported separately so it can be tested without a server.
export async function handle(request, response, { env = process.env, createServiceClient, fetchImpl } = {}) {
  response.setHeader('cache-control', 'no-store')
  if (!['GET', 'POST'].includes(request.method)) { response.statusCode = 405; response.end(JSON.stringify({ error: 'Method not allowed' })); return }
  if (!authorised(request.headers.authorization, env.CRON_SECRET)) { response.statusCode = 401; response.end(JSON.stringify({ error: 'Unauthorised' })); return }
  const url = env.SUPABASE_URL || env.VITE_SUPABASE_URL
  const key = env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) { response.statusCode = 500; response.end(JSON.stringify({ error: 'The sender is not configured' })); return }
  try {
    const client = createServiceClient ? createServiceClient(url, key) : createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } })
    // Repeating bookings first, so the messages they create go out in the same run. A problem here never stops the sender.
    const repeats = await client.rpc('run_series_maintenance').then(({ data, error }) => (error ? { failed: true } : data), () => ({ failed: true }))
    // Then the morning reminders that are due, for the same reason. It does nothing until it is time, and never reminds twice.
    const reminders = await client.rpc('plan_day_of_reminders').then(({ data, error }) => (error ? { failed: true } : { made: data }), () => ({ failed: true }))
    // Then the day-before reminders (towels, and "feeling unwell? just reply"), early in the evening. Once for each booking, never twice.
    const dayBefore = await client.rpc('plan_day_before_reminders').then(({ data, error }) => (error ? { failed: true } : { made: data }), () => ({ failed: true }))
    // Then the health answers kept for long enough (seven years after the last visit) are cleared out.
    const healthCleared = await client.rpc('purge_old_health_checks').then(({ data, error }) => (error ? { failed: true } : { made: data }), () => ({ failed: true }))
    // Then the payment details for a client's next session, once the session before it is over (a client pays for one session at a time).
    const nextPayments = await client.rpc('plan_next_session_payments').then(({ data, error }) => (error ? { failed: true } : { made: data }), () => ({ failed: true }))
    // Then the Google review requests, two days after a paid session, when the Admin has switched them on (More › Google reviews). Never twice.
    const reviews = await client.rpc('plan_review_requests').then(({ data, error }) => (error ? { failed: true } : { made: data }), () => ({ failed: true }))
    // Then the Monday "Your week" message for the Admin, when switched on (Income › Busiest times). Once a week, never twice.
    const weekly = await planWeeklySummary({ client }).catch(() => ({ failed: true }))
    // Then the gift vouchers' emails that wait for a day: a voucher sent to its person on the day the buyer chose, and a reminder a month before one ends.
    const gifts = await client.rpc('plan_gift_messages').then(({ data, error }) => (error ? { failed: true } : { made: data }), () => ({ failed: true }))
    // The Google Calendar copy runs beside the messages, once its Google codes are set, with its own time limit. A problem with Google never stops them.
    const calendarConfig = readCalendarConfig(env)
    const calendar = calendarConfigured(calendarConfig)
      ? createCalendarSync({ client, config: calendarConfig, fetchImpl }).run().catch(() => ({ failed: true }))
      : null
    const config = readConfig(env)
    const summary = { ...(await sendAll(createDispatcher({ client, config, fetchImpl }))), repeats, reminders, dayBefore, healthCleared, nextPayments, reviews, weekly, gifts, ...(calendar ? { calendar: await calendar } : {}) }
    // The family alerts go out with the clients' bot, once it is set up. A problem with them never stops the rest.
    if (config.telegramClient.token) summary.family = await createFamilySender({ client, token: config.telegramClient.token, fetchImpl }).run().catch(() => ({ failed: true }))
    // The alarms about the app itself, then the heartbeat: this run finished, and these jobs did not work. The health page goes red when the
    // heartbeat stops (ADR-131). Until the database update is applied both do nothing.
    const failing = ['repeats', 'reminders', 'dayBefore', 'healthCleared', 'nextPayments', 'reviews', 'weekly', 'gifts', 'calendar', 'family'].filter(job => summary[job]?.failed === true)
    await createSystemAlertSender({ client, config, fetchImpl }).run().catch(() => {})
    await Promise.resolve(client.rpc('record_sender_run', { p_failed: failing })).catch(() => {})
    response.statusCode = 200
    response.setHeader('content-type', 'application/json')
    response.end(JSON.stringify(summary))
  } catch {
    response.statusCode = 500
    response.end(JSON.stringify({ error: 'The sender could not run' }))
  }
}

export default function handler(request, response) { return handle(request, response) }
