// Sends the alarms about the app itself (supabase/migrations/20270109100000_alarms_and_two_step.sql): a page that broke, a message given up on,
// Google Calendar disconnected, a job that keeps failing. They go to the Admin's Telegram, or by email when Telegram is off or does not answer,
// because one of the things they report is Telegram itself not working.
import { CALL_LIMIT_MS } from './telegramWebhook.js'

function compose(alert, base) {
  const url = base && alert.link_path ? `${base}${alert.link_path}` : ''
  const times = alert.occurrences > 1 ? `\n\nSeen ${alert.occurrences} times so far.` : ''
  return { title: alert.title, text: `${alert.body}${times}`, url }
}

export function createSystemAlertSender({ client, config, fetchImpl = fetch }) {
  const secrets = [config.telegram.token, config.email.apiKey].filter(Boolean)
  const scrub = message => secrets.reduce((text, secret) => text.split(secret).join('[hidden]'), String(message || 'Unknown error')).slice(0, 300)

  async function telegram(message) {
    const response = await fetchImpl(`https://api.telegram.org/bot${config.telegram.token}/sendMessage`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ chat_id: config.telegram.chatId, text: `⚠️ ${message.title}\n\n${message.text}${message.url ? `\n\n${message.url}` : ''}`.slice(0, 4000), disable_web_page_preview: true }),
      signal: AbortSignal.timeout(CALL_LIMIT_MS),
    })
    const result = await response.json().catch(() => ({}))
    if (!response.ok || !result.ok) throw new Error(`Telegram: ${result.description || `HTTP ${response.status}`}`)
  }
  async function email(message) {
    const response = await fetchImpl('https://api.resend.com/emails', {
      method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${config.email.apiKey}` },
      body: JSON.stringify({ from: config.email.from, to: [config.email.adminTo], subject: `[VadMassage] ${message.title}`, text: `${message.text}${message.url ? `\n\n${message.url}` : ''}` }),
      signal: AbortSignal.timeout(CALL_LIMIT_MS),
    })
    if (!response.ok) throw new Error(`Email: HTTP ${response.status}`)
  }
  const ways = []
  if (config.telegram.token && config.telegram.chatId) ways.push(telegram)
  if (config.email.apiKey && config.email.from && config.email.adminTo) ways.push(email)

  return {
    async run({ limit = 5 } = {}) {
      if (!ways.length) return { claimed: 0, sent: 0, failed: 0 }
      const { data: rows, error } = await client.rpc('claim_system_alerts', { p_limit: limit })
      if (error) return { failed: true }
      let sent = 0, failed = 0
      for (const row of rows ?? []) {
        const problems = []
        let done = false
        for (const way of ways) {
          try { await way(compose(row, config.appBaseUrl)); done = true; break } catch (caught) { problems.push(scrub(caught?.message)) }
        }
        await client.rpc('complete_system_alert', { p_id: row.id, p_ok: done, p_error: done ? null : problems.join(' / ') })
        if (done) sent += 1; else failed += 1
      }
      return { claimed: rows?.length ?? 0, sent, failed }
    },
  }
}
