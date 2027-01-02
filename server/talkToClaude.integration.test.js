import { createHash, randomBytes } from 'node:crypto'
import { Buffer } from 'node:buffer'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createClient } from '@supabase/supabase-js'
import { localFixture } from '../tests/localSupabase.js'
import { totp } from '../tests/totp.js'
import { unwrap } from '../src/client/booking/bookingApi.js'
import { shiftDate } from '../src/admin/calendarPresentation.js'
import { endAssistants } from '../src/client/ai/talkToClaude.js'
import { handleMcp } from './aiConnector/mcp.js'

// Vadim's own Claude, end to end against local Supabase (ADR-137): it signs in the way Claude does, he allows it with his code, and it runs the
// diary through /mcp. Then everything it must never be able to do with the same sign-in.
const CLAUDE = 'https://claude.ai/api/mcp/auth_callback'
const base64url = buffer => buffer.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
const claims = token => JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString())
let f, auth, userId, token, oauthId, day, address, secret

async function register(redirect = CLAUDE) {
  return (await (await fetch(`${auth}/oauth/clients/register`, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ client_name: 'Claude', redirect_uris: [redirect], token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'] }) })).json()).client_id
}
async function signIn(clientId, beforeAllow = async () => {}) {
  const verifier = base64url(randomBytes(32))
  const query = new URLSearchParams({ response_type: 'code', client_id: clientId, redirect_uri: CLAUDE, code_challenge: base64url(createHash('sha256').update(verifier).digest()), code_challenge_method: 'S256', state: 'x', scope: 'openid email' })
  const consent = new URL((await fetch(`${auth}/oauth/authorize?${query}`, { redirect: 'manual' })).headers.get('location'))
  const id = consent.searchParams.get('authorization_id')
  const details = await unwrap(f.client.auth.oauth.getAuthorizationDetails(id))
  await beforeAllow(details)
  const approved = details.authorization_id ? await unwrap(f.client.auth.oauth.approveAuthorization(id, { skipBrowserRedirect: true })) : details
  return (await (await fetch(`${auth}/oauth/token`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'authorization_code', code: new URL(approved.redirect_url).searchParams.get('code'), redirect_uri: CLAUDE, client_id: clientId, code_verifier: verifier }) })).json()).access_token
}
const as = bearer => createClient(f.config.API_URL, f.config.ANON_KEY, { auth: { persistSession: false, autoRefreshToken: false }, global: { headers: { Authorization: `Bearer ${bearer}` } } })

let id = 0
async function mcp(method, params, bearer = token) {
  const response = { statusCode: 0, headers: {}, body: '', setHeader(name, value) { this.headers[name] = value }, end(body = '') { this.body = body } }
  const env = { SUPABASE_URL: f.config.API_URL, SUPABASE_ANON_KEY: f.config.ANON_KEY, MCP_CONFIRM_SECRET: 'integration-secret' }
  await handleMcp({ method: 'POST', headers: { host: 'book.example.test', authorization: `Bearer ${bearer}` }, body: { jsonrpc: '2.0', id: ++id, method, params } }, response, { env })
  return response.body ? JSON.parse(response.body) : null
}
async function call(name, args = {}, bearer) {
  const { result } = await mcp('tools/call', { name, arguments: args }, bearer)
  if (result.isError) throw new Error(result.content[0].text)
  return result.structuredContent
}
// Says yes to the preview. Gives both back.
async function agreed(name, args) {
  const first = await call(name, args)
  expect(first).toMatchObject({ needs_confirmation: true, done: false })
  return { preview: first.preview, code: first.confirmation_code, done: await call(name, { ...args, confirmation_code: first.confirmation_code }) }
}
const stored = reference => unwrap(f.admin.from('bookings').select('*,booking_payments(*),booking_sessions(*),clients(*)').eq('booking_reference', reference).single())

beforeAll(async () => {
  f = await localFixture(60)
  auth = `${f.config.API_URL}/auth/v1`; day = f.date; address = '10 Test Street, London, SW1A 1AA'
  userId = (await f.client.auth.getUser()).data.user.id
  await unwrap(f.admin.from('admin_users').insert({ user_id: userId }))
  await unwrap(f.admin.from('system_alerts').delete().eq('kind', 'assistant'))
  for (const date of [day, shiftDate(day, 1), shiftDate(day, 2), shiftDate(day, 3)]) await unwrap(f.admin.from('working_hours_overrides').upsert({ date, available: true, start_minutes: 600, end_minutes: 1320, start_mode: 'flexible', fixed_start_minutes: null }))
  oauthId = await register()
}, 60000)
afterAll(async () => {
  if (!f) return
  await f.admin.from('calendar_blocks').delete().gte('date', day).lte('date', shiftDate(day, 3))
  await f.admin.from('slot_offers').delete().eq('date', shiftDate(day, 1))
  const made = (await f.admin.from('clients').select('id').eq('last_name', 'Talktest')).data
  for (const { id: clientId } of made) { await f.admin.from('bookings').delete().eq('client_id', clientId); await f.admin.from('clients').delete().eq('id', clientId) }
  await f.admin.from('working_hours_overrides').delete().in('date', [1, 2, 3].map(n => shiftDate(day, n)))
  await f.admin.from('ai_request_counts').delete().eq('user_id', userId)
  await f.admin.from('command_requests').delete().in('scope', ['admin-booking', 'admin-client', 'admin-lifecycle'].map(name => `${name}:${userId}`))
  await f.cleanup()
}, 60000)

describe('connecting', () => {
  it('is refused without two-step sign-in, without the code, and for anything that is not Claude', async () => {
    const allow = clientId => f.client.rpc('admin_allow_assistant', { p_client_id: clientId })
    expect((await allow(oauthId)).error.message).toBe('Turn on two-step sign-in first')
    const enrolled = await unwrap(f.client.auth.mfa.enroll({ factorType: 'totp', friendlyName: 'Test' }))
    secret = enrolled.totp.secret
    await unwrap(f.client.auth.mfa.challengeAndVerify({ factorId: enrolled.id, code: totp(secret) }))
    for (const address of ['http://127.0.0.1:9/callback', 'https://claude.ai.evil.test/x', 'https://chatgpt.com/callback']) {
      expect((await allow(await register(address))).error.message).toBe('Only Claude can be connected to the Admin')
    }
    // The password alone.
    const other = createClient(f.config.API_URL, f.config.ANON_KEY, { auth: { persistSession: false, autoRefreshToken: false } })
    await unwrap(other.auth.signInWithPassword({ email: f.email, password: f.password }))
    expect((await other.rpc('admin_allow_assistant', { p_client_id: oauthId })).error).toBeTruthy()
  }, 30000)
  it('a sign-in he did not allow gets nothing, and he is warned', async () => {
    const stray = await signIn(await register())
    await expect(call('my_diary', { from_date: day }, stray)).rejects.toThrow('not connected to the Admin')
    expect((await unwrap(f.admin.from('system_alerts').select('title').eq('kind', 'assistant'))).map(row => row.title)).toEqual(['An assistant tried to use your Admin and was stopped'])
  })
  it('works once he allows it, and tells him', async () => {
    token = await signIn(oauthId, details => unwrap(f.client.rpc('admin_allow_assistant', { p_client_id: details.client.id })))
    expect(claims(token).client_id).toBe(oauthId)
    const { result } = await mcp('tools/list')
    expect(result.tools.map(tool => tool.name)).toContain('take_time_off')
    expect(result.tools.map(tool => tool.name)).not.toContain('book_appointment')
    expect((await unwrap(f.admin.from('system_alerts').select('title').eq('title', 'Claude was connected to your Admin'))).length).toBe(1)
  })
})

describe('what the same sign-in cannot do', () => {
  it('is not the Admin anywhere else: no tables, no other Admin action, no setting itself up', async () => {
    const claude = as(token)
    expect((await claude.rpc('is_booking_admin')).data).toBe(false)
    for (const table of ['clients', 'bookings', 'booking_health_checks', 'booking_payments', 'calendar_blocks', 'admin_assistant_changes', 'admin_assistant_connections']) {
      const { data } = await claude.from(table).select('*').limit(200)
      // His own client record, if he has one, is his as a client.
      expect((data || []).filter(row => row.auth_user_id !== userId && row.client_id !== f.profile.client_id), table).toEqual([])
    }
    for (const [name, args] of [['admin_search_clients', { p_query: 'a' }], ['admin_income_summary', { p_kind: 'month', p_date: day }], ['admin_allow_assistant', { p_client_id: oauthId }], ['admin_assistant_status', {}], ['admin_disconnect_assistant', {}], ['assistant_find_clients', { p_args: { query: 'test' } }]]) {
      expect((await claude.rpc(name, args)).error, name).toBeTruthy()
    }
    expect((await claude.rpc('admin_assistant_call', { p_action: 'admin_mark_paid', p_args: {}, p_request_id: crypto.randomUUID() })).error.message).toBe('That cannot be done through Claude.')
  })
  it('cannot change his password or email, or switch his two-step sign-in', async () => {
    const send = (method, path, body) => fetch(`${auth}${path}`, { method, headers: { apikey: f.config.ANON_KEY, Authorization: `Bearer ${token}`, 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) })
    expect((await send('PUT', '/user', { password: 'A-new-password-123' })).ok).toBe(false)
    expect((await send('PUT', '/user', { email: 'somebody@example.test' })).ok).toBe(false)
    expect((await send('POST', '/factors', { factor_type: 'totp', friendly_name: 'Extra' })).ok).toBe(false)
    const factor = (await f.client.auth.mfa.listFactors()).data.totp[0]
    expect((await send('DELETE', `/factors/${factor.id}`)).ok).toBe(false)
    const still = createClient(f.config.API_URL, f.config.ANON_KEY, { auth: { persistSession: false, autoRefreshToken: false } })
    expect((await still.auth.signInWithPassword({ email: f.email, password: f.password })).error).toBeNull()
  })
})

describe('running the diary', () => {
  let reference, clientId
  it('adds a new client and books them, only after the yes', async () => {
    const args = { new_client: { first_name: 'Zoe', last_name: 'Talktest', phone: '+44 7700 900123', address }, date: day, time: '17:00', lengths: [60], treatment: 'Integration massage', area: 'Integration area' }
    const first = await call('book', args)
    expect(first.preview).toMatchObject({ client: 'Zoe Talktest (new client)', time: '17:00 to 18:00', people: ['Zoe Talktest: Integration massage, 60 min'], price: '£105 (travel £20 included), bank transfer, not paid yet' })
    expect((await f.admin.from('clients').select('id').eq('last_name', 'Talktest')).data).toEqual([])
    // A yes for one thing is not a yes for another.
    await expect(call('book', { ...args, time: '18:00', confirmation_code: first.confirmation_code })).rejects.toThrow('not for this change')
    const done = await call('book', { ...args, confirmation_code: first.confirmation_code })
    expect(done).toMatchObject({ booked: true, booking: { client: 'Zoe Talktest', time: '17:00 to 18:00', total: '£105', payment: 'bank transfer, not paid yet' } })
    expect(done.message_for_client.whatsapp_link).toMatch(/^https:\/\/wa\.me\/447700900123\?text=Hi%20Zoe/)
    reference = done.booking.booking_reference
    expect(await stored(reference)).toMatchObject({ date: day, start_minutes: 1020, source_channel: 'admin', booking_payments: { method: 'bank_transfer', status: 'awaiting_transfer' } })
    // The answer got lost and Claude sends the same yes again: one booking, one client.
    expect(await call('book', { ...args, confirmation_code: first.confirmation_code })).toMatchObject({ booked: true, already_done: true, booking: { booking_reference: reference } })
    expect((await f.admin.from('clients').select('id').eq('last_name', 'Talktest')).data).toHaveLength(1)
  }, 30000)
  it('finds them again, by name, a name heard wrong, or phone', async () => {
    const found = await call('find_client', { name_or_phone: 'zoe talk' })
    expect(found).toMatchObject({ only_similar: false, clients: [{ name: 'Zoe Talktest' }] })
    clientId = found.clients[0].client_id
    expect((await call('find_client', { name_or_phone: '07700 900123' })).clients.map(item => item.client_id)).toContain(clientId)
    const heard = await call('find_client', { name_or_phone: 'Zoey Talktesst' })
    expect(heard.only_similar).toBe(true)
    expect(heard.clients[0].client_id).toBe(clientId)
  })
  it('fills in what was not said from last time, and never books over another booking', async () => {
    await expect(call('book', { client_id: clientId, date: day, time: '17:30' })).rejects.toThrow(/Free times that day: .*\./)
    const { preview, done } = await agreed('book', { client_id: clientId, date: day, time: '21:30', payment: 'cash' })
    expect(preview.filled_in_from_last_time).toEqual(['treatment', 'length', 'address'])
    expect(preview.warnings.length).toBeGreaterThan(1)
    expect(preview).toMatchObject({ address, price: '£105 (travel £20 included), cash on the day' })
    expect(done.booked).toBe(true)
    expect((await stored(done.booking.booking_reference)).booking_payments).toMatchObject({ method: 'cash', status: 'approved' })
  }, 30000)
  it('changes a booking: longer, then a second person', async () => {
    await expect(call('change_booking', { booking_reference: reference, lengths: [60] })).rejects.toThrow('Nothing to change')
    const { preview } = await agreed('change_booking', { booking_reference: reference, lengths: [60, 60], other_people: ['Max'] })
    expect(preview).toMatchObject({ was: { total: '£105' }, becomes: { time: '17:00 to 19:00', total: '£190' } })
    const after = await stored(reference)
    expect(after.booking_sessions.sort((a, b) => a.position - b.position).map(item => item.recipient_name)).toEqual(['Zoe Talktest', 'Max'])
    // 17:00 to 21:00 leaves half an hour before the next one: allowed, with a warning.
    expect((await call('change_booking', { booking_reference: reference, lengths: [120, 120] })).preview.warnings).toEqual(['Only 30 minutes before the 21:30 appointment starts (your usual gap is 60 minutes).'])
    const late = await call('find_client', { name_or_phone: 'Zoe Talktest' })
    const { done } = await agreed('book', { client_id: late.clients[0].client_id, date: day, time: '20:00', lengths: [60] })
    await expect(call('change_booking', { booking_reference: reference, lengths: [120, 120] })).rejects.toThrow('Clashes with the 20:00')
    await agreed('cancel_booking', { booking_reference: done.booking.booking_reference, asked_by: 'client' })
  }, 30000)
  it('shows the diary, free times and money', async () => {
    const diary = await call('my_diary', { from_date: day })
    expect(diary.days[0].bookings.map(item => item.time)).toEqual(['17:00 to 19:00', '21:30 to 22:30'])
    expect(JSON.stringify(diary)).not.toMatch(/health|entry|note/i)
    expect((await call('free_times', { from_date: shiftDate(day, 1), minutes: 60 })).days[0].starts).toContain('10:00')
    expect((await call('income', { period: 'month' })).came_in).toMatch(/^£/)
  }, 30000)
  it('takes time off, lists the bookings in it, and opens a day in the middle again', async () => {
    const off = await agreed('take_time_off', { periods: [{ from_date: day, from_time: '15:00', to_date: shiftDate(day, 3), to_time: '12:00' }], title: 'Holiday' })
    expect(off.preview.travel).toEqual([expect.stringContaining('ends by 14:00'), 'The next massage can start at 12:00.'])
    expect(off.done.bookings_to_sort_out).toHaveLength(2)
    expect((await stored(reference)).booking_status).not.toBe('cancelled')
    expect((await call('free_times', { from_date: day, to_date: shiftDate(day, 3), minutes: 60 })).days.map(item => item.starts[0])).toEqual(['12:00'])
    const inCalendar = await unwrap(f.admin.rpc('calendar_desired_events', { p_from: day, p_to: shiftDate(day, 3) }))
    expect(inCalendar.filter(row => row.kind === 'time_off').map(row => row.title)).toEqual(['Holiday'])
    await agreed('open_time', { from_date: shiftDate(day, 1) })
    const days = (await call('my_diary', { from_date: day, to_date: shiftDate(day, 3) })).days
    expect(days.map(item => item.time_off)).toEqual([['Holiday: 15:00 to 24:00'], undefined, ['Holiday: all day'], ['Holiday: 00:00 to 12:00']])
    expect((await unwrap(f.admin.rpc('calendar_desired_events', { p_from: day, p_to: shiftDate(day, 3) }))).filter(row => row.kind === 'time_off')).toHaveLength(2)
  }, 30000)
  it('sets the hours of a day, and makes and stops an offer', async () => {
    const next = shiftDate(day, 1)
    const hours = await agreed('set_day_hours', { date: next, start_time: '12:00', end_time: '20:00' })
    expect(hours.preview).toMatchObject({ was: '10:00 to 22:00', hours: '12:00 to 20:00' })
    expect((await call('my_diary', { from_date: next })).days[0].hours).toBe('12:00 to 20:00')
    const offer = await agreed('make_offer', { date: next, time: '15:00', minutes: 60, price: 55 })
    expect(offer.done.message).toContain('£55')
    expect(offer.done.link).toContain('/offer')
    await agreed('stop_offer', { offer_id: offer.done.offer_id, date: next })
    expect((await call('my_diary', { from_date: next })).days[0].offers).toBeUndefined()
  }, 30000)
  it('says what other hours do to time off: what goes, and what stays', async () => {
    const next = shiftDate(day, 1)
    const off = await agreed('take_time_off', { periods: [{ from_date: next, from_time: '15:00', to_time: '17:00' }] })
    expect(off.preview.title).toBe('Time off')
    const stays = await call('set_day_hours', { date: next, start_time: '11:00', end_time: '20:00' })
    expect(stays.preview.warnings).toEqual(['You stay off in between: Time off 15:00 to 17:00. open_time takes that away.'])
    // A gap made by hand in Edit hours has no name, and other hours do take it away.
    await unwrap(f.admin.from('calendar_blocks').update({ title: null }).eq('date', next))
    expect((await unwrap(f.admin.rpc('calendar_desired_events', { p_from: next, p_to: next }))).filter(row => row.kind === 'time_off')).toEqual([])
    await agreed('open_time', { from_date: next })
  }, 30000)
  it('leaves his usual days off closed when a holiday is opened again', async () => {
    const weekday = new Date(`${shiftDate(day, 2)}T12:00:00Z`).getUTCDay() || 7
    const usual = await unwrap(f.admin.from('working_hours').select('*').eq('weekday', weekday).single())
    await unwrap(f.admin.from('working_hours').update({ available: false, start_minutes: null, end_minutes: null }).eq('weekday', weekday))
    await unwrap(f.admin.from('working_hours_overrides').delete().eq('date', shiftDate(day, 2)))
    try {
      await agreed('take_time_off', { periods: [{ from_date: shiftDate(day, 1), to_date: shiftDate(day, 3) }] })
      const opened = await agreed('open_time', { from_date: shiftDate(day, 1), to_date: shiftDate(day, 3) })
      expect(opened.preview.stays_closed).toContain('your usual day off')
      expect(opened.done.days.map(line => line.endsWith('day off'))).toEqual([false, true, false])
      await expect(call('open_time', { from_date: shiftDate(day, 2) })).rejects.toThrow('usual days off')
    } finally { await unwrap(f.admin.from('working_hours').update(usual).eq('weekday', weekday)) }
  }, 30000)
  it('cancels, and refuses to do it twice', async () => {
    await agreed('cancel_booking', { booking_reference: reference, asked_by: 'vadim' })
    expect((await stored(reference)).booking_status).toBe('cancelled')
    await expect(call('cancel_booking', { booking_reference: reference, asked_by: 'vadim' })).rejects.toThrow('already cancelled')
  }, 30000)
})

describe('the brakes', () => {
  it('writes down every change, for him only', async () => {
    const status = await unwrap(f.client.rpc('admin_assistant_status'))
    expect(status).toMatchObject({ connected: true, two_step: true, daily_limit: 20 })
    expect(status.changes_today).toBe(status.recent.length)
    expect(status.recent[0].summary).toMatch(/^Cancelled: /)
  })
  it('stops at twenty changes a day, and warns him', async () => {
    const used = (await unwrap(f.client.rpc('admin_assistant_status'))).changes_today
    await unwrap(f.admin.from('admin_assistant_changes').insert(Array.from({ length: 19 - used }, () => ({ user_id: userId, request_id: crypto.randomUUID(), action: 'x', summary: 'Filler' }))))
    await agreed('take_time_off', { periods: [{ from_date: shiftDate(day, 2) }] })
    const last = { periods: [{ from_date: shiftDate(day, 3) }] }
    const { confirmation_code: code } = await call('take_time_off', last)
    await expect(call('take_time_off', { ...last, confirmation_code: code })).rejects.toThrow('20 changes today')
    expect((await unwrap(f.admin.from('system_alerts').select('id').eq('title', 'Claude has reached its limit for today')))).toHaveLength(1)
  }, 30000)
  it('stops at 400 look-ups an hour, and warns him', async () => {
    await unwrap(f.admin.from('ai_request_counts').update({ requests: 400 }).eq('user_id', userId))
    await expect(call('my_diary', { from_date: day })).rejects.toThrow('Too many look-ups')
    expect((await unwrap(f.admin.from('system_alerts').select('id').eq('title', 'Claude looked up an unusual amount')))).toHaveLength(1)
    await unwrap(f.admin.from('ai_request_counts').update({ requests: 0 }).eq('user_id', userId))
  })
  it('ends after 30 days unused, and at once when he presses Disconnect', async () => {
    const live = () => f.admin.from('admin_assistant_connections').update({ last_used_at: new Date(Date.now() - 31 * 86400000).toISOString() }).eq('user_id', userId).is('ended_at', null)
    await unwrap(live())
    await expect(call('my_diary', { from_date: day })).rejects.toThrow('not used for 30 days')
    expect(await unwrap(f.client.rpc('admin_assistant_status'))).toMatchObject({ connected: false, expired: true })
    await unwrap(f.client.rpc('admin_disconnect_assistant'))
    await expect(call('my_diary', { from_date: day })).rejects.toThrow('not connected to the Admin')
    expect((await f.client.rpc('admin_reconnect_assistant')).error.message).toBe('Claude is not connected')
    // What turning two-step sign-in off does first: without it, a token like this one could set a new password.
    await endAssistants(f.client)
    expect((await fetch(`${auth}/user`, { headers: { apikey: f.config.ANON_KEY, Authorization: `Bearer ${token}` } })).ok).toBe(false)
    expect((await unwrap(f.client.auth.oauth.listGrants()))).toEqual([])
  })
})
