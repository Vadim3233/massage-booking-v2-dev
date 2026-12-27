import { describe, expect, it, vi } from 'vitest'
import { handle as report } from '../api/client-error.js'
import { handle as health } from '../api/health.js'
import { handle as dispatch } from '../api/dispatch-notifications.js'
import { cleanMessage, cleanPage, deviceName, readReport } from './clientError.js'
import { readConfig } from './notifications.js'
import { createSystemAlertSender } from './systemAlerts.js'

const env = { SUPABASE_URL: 'http://localhost', SUPABASE_SERVICE_ROLE_KEY: 'service-key' }
const reply = () => { const out = { headers: {} }; return { out, setHeader: (name, value) => { out.headers[name] = value }, end: body => { out.body = body }, set statusCode(value) { out.status = value }, get statusCode() { return out.status } } }

describe('what a broken page says is cleaned', () => {
  it('keeps the name of the page and nothing that opens a booking or a voucher', () => {
    expect(cleanPage('/account?booking=1#key=secret')).toBe('/account')
    expect(cleanPage('/gift/summer')).toBe('/gift/…')
    expect(cleanPage('/offer/abc')).toBe('/offer/…')
    expect(cleanPage('/admin/clients/0b4e7a4e-0000-4000-8000-000000000001')).toBe('/admin/clients/…')
    expect(cleanPage('https://evil.example')).toBe('/')
    expect(cleanPage(undefined)).toBe('/')
  })
  it('takes out emails, phone numbers, codes and the rest of an address', () => {
    const text = cleanMessage('Bad ava@example.com +44 7700 900123 at https://x.example/a?key=1 eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9')
    expect(text).not.toMatch(/ava|7700|key=1|eyJ/)
    expect(cleanMessage("undefined is not an object (evaluating 'a.b')")).toBe("undefined is not an object (evaluating 'a\u2024b')")
    expect(cleanMessage('Failed to fetch dynamically imported module: https://booking.example.com/assets/Faq-a1.js?x=1')).toBe('Failed to fetch dynamically imported module: assets/Faq-a1\u2024js')
    expect(cleanMessage('x '.repeat(3000)).length).toBeLessThanOrEqual(300)
  })
  it('refuses what is not a report', () => {
    for (const body of [null, '', '[]', '{', 'x'.repeat(5000), {}, { message: '' }]) expect(readReport(body)).toBeNull()
  })
  it('names the device in plain words', () => {
    expect(deviceName('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605 Version/18 Mobile Safari/604')).toBe('iPhone, Safari')
    expect(deviceName('Mozilla/5.0 (Linux; Android 15) AppleWebKit/537 Chrome/140 Mobile Safari/537')).toBe('Android, Chrome')
    expect(deviceName(undefined)).toBe('Unknown device')
  })
})

describe('nobody can put a link in the Admin\'s Telegram', () => {
  it.each(['sign in at https://evil.com/admin', 'evil.com/admin', 'tg://resolve?domain=x', 'ask @someone', 'a.evil.co.uk', '/start now', 'HTTPS://evil.com/assets/x.com'])('%s', text => {
    expect(cleanMessage(text)).not.toMatch(/:\/\/|\w\.\w|@|^\//)
  })
})

describe('the address a broken page calls', () => {
  const headers = { origin: 'https://booking.example.com', host: 'booking.example.com', 'user-agent': 'iPhone Safari' }
  const call = async (request, rpc = vi.fn(async () => ({ data: true, error: null })), environment = env) => {
    const response = reply()
    await report({ method: 'POST', headers, body: { page: '/faq', message: 'boom' }, ...request }, response, { env: environment, createServiceClient: () => ({ rpc }) })
    return { status: response.out.status, rpc }
  }
  it('writes it down', async () => {
    const { status, rpc } = await call({})
    expect(status).toBe(204)
    expect(rpc).toHaveBeenCalledWith('record_page_crash', { p_page: '/faq', p_message: 'boom', p_device: 'iPhone, Safari' })
  })
  it('refuses other sites, no site and other methods', async () => {
    for (const request of [{ headers: { ...headers, origin: 'https://evil.example' } }, { headers: { ...headers, origin: undefined } }, { headers: { ...headers, origin: 'null' } }]) {
      const { status, rpc } = await call(request)
      expect(status).toBe(403); expect(rpc).not.toHaveBeenCalled()
    }
    expect((await call({ method: 'GET' })).status).toBe(405)
  })
  it('answers the same with nothing to say, from a robot, without settings and when the database fails', async () => {
    expect((await call({ body: 'nonsense' })).rpc).not.toHaveBeenCalled()
    expect((await call({ headers: { ...headers, 'user-agent': 'Googlebot' } })).rpc).not.toHaveBeenCalled()
    expect((await call({}, undefined, {})).status).toBe(204)
    expect((await call({}, vi.fn(async () => { throw new Error('down') }))).status).toBe(204)
  })
})

describe('the health page', () => {
  const ask = async (rpc, method = 'GET', environment = env) => {
    const response = reply()
    await health({ method, headers: {} }, response, { env: environment, createServiceClient: () => ({ rpc }) })
    return response.out
  }
  const good = { sender: true, messages: true, booking: true }
  it('says 200 when all is well, to GET and to HEAD', async () => {
    const out = await ask(async () => ({ data: good, error: null }))
    expect(out.status).toBe(200)
    expect(JSON.parse(out.body)).toEqual({ ok: true, checks: { database: true, ...good } })
    const head = await ask(async () => ({ data: good, error: null }), 'HEAD')
    expect([head.status, head.body]).toEqual([200, undefined])
  })
  it('says 503 when any part is not, and never why', async () => {
    for (const part of Object.keys(good)) expect((await ask(async () => ({ data: { ...good, [part]: false }, error: null }))).status).toBe(503)
    for (const rpc of [async () => ({ data: null, error: { message: 'secret detail' } }), async () => { throw new Error('secret detail') }]) {
      const out = await ask(rpc)
      expect(out.status).toBe(503); expect(out.body).not.toMatch(/secret/)
    }
    expect((await ask(async () => ({ data: good, error: null }), 'GET', {})).status).toBe(503)
    expect((await ask(async () => ({}), 'POST')).status).toBe(405)
  })
})

describe('sending the alarms', () => {
  const full = { TELEGRAM_BOT_TOKEN: '1:TOKEN', ADMIN_TELEGRAM_CHAT_ID: '5', RESEND_API_KEY: 're_KEY', EMAIL_FROM: 'a@example.com', ADMIN_ALERT_EMAIL: 'b@example.com', APP_BASE_URL: 'https://booking.example.com' }
  const alert = { id: 'a1', title: 'A page broke', body: 'Page: /faq', link_path: null, occurrences: 3 }
  const run = async (fetchImpl, environment = full) => {
    const done = []
    const client = { rpc: async (name, args) => { if (name === 'claim_system_alerts') return { data: [alert], error: null }; done.push(args); return { error: null } } }
    return { result: await createSystemAlertSender({ client, config: readConfig(environment), fetchImpl }).run(), done }
  }
  it('goes to Telegram, and by email only when Telegram does not work', async () => {
    const calls = []
    const ok = await run(async (url, init) => { calls.push([url, init.body]); return { ok: true, json: async () => ({ ok: true }) } })
    expect(ok.result).toEqual({ claimed: 1, sent: 1, failed: 0 })
    expect(calls).toHaveLength(1); expect(calls[0][0]).toContain('telegram'); expect(calls[0][1]).toContain('Seen 3 times')
    const mail = []
    const fallback = await run(async url => { if (url.includes('telegram')) throw new Error('no answer 1:TOKEN'); mail.push(url); return { ok: true, json: async () => ({}) } })
    expect(fallback.result.sent).toBe(1); expect(mail).toEqual(['https://api.resend.com/emails'])
  })
  it('keeps it for later when neither works, without the secrets', async () => {
    const { result, done } = await run(async () => { throw new Error('no answer 1:TOKEN re_KEY') })
    expect(result).toEqual({ claimed: 1, sent: 0, failed: 1 })
    expect(done[0].p_ok).toBe(false); expect(done[0].p_error).not.toMatch(/TOKEN|re_KEY/)
  })
  it('does nothing when nothing is set up', async () => { expect((await run(async () => {}, {})).result).toEqual({ claimed: 0, sent: 0, failed: 0 }) })
})

describe('the heartbeat', () => {
  it('is the last thing a run does, and names the jobs that failed', async () => {
    const order = []
    const client = { from: undefined, rpc: async (name, args) => { order.push([name, args]); return name === 'plan_gift_messages' ? { data: null, error: { message: 'x' } } : { data: name === 'claim_notification_deliveries' || name === 'claim_system_alerts' ? [] : null, error: null } } }
    const response = reply()
    await dispatch({ method: 'GET', headers: { authorization: 'Bearer s' } }, response, { env: { ...env, CRON_SECRET: 's', TELEGRAM_BOT_TOKEN: '1:T', ADMIN_TELEGRAM_CHAT_ID: '5' }, createServiceClient: () => client, fetchImpl: async () => ({}) })
    expect(response.out.status).toBe(200)
    expect(order.at(-1)).toEqual(['record_sender_run', { p_failed: ['gifts'] }])
  })
  it('is not written when the queue cannot be read, so the health page goes red', async () => {
    const names = []
    const client = { rpc: async name => { names.push(name); return name === 'claim_notification_deliveries' ? { data: null, error: { message: 'x' } } : { data: null, error: null } } }
    const response = reply()
    await dispatch({ method: 'GET', headers: { authorization: 'Bearer s' } }, response, { env: { ...env, CRON_SECRET: 's', TELEGRAM_BOT_TOKEN: '1:T', ADMIN_TELEGRAM_CHAT_ID: '5' }, createServiceClient: () => client })
    expect(response.out.status).toBe(500); expect(names).not.toContain('record_sender_run')
  })
})
