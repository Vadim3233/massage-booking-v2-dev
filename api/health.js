// "Is the app working?", for an outside checker such as UptimeRobot (ADR-131). 200 when everything is, 503 when something is not. It says only yes
// or no for each part, so it is safe to be public. The answer is kept for 20 seconds, so calling it often costs nothing.
import { createClient } from '@supabase/supabase-js'

const LIMIT_MS = 8000

export async function handle(request, response, { env = process.env, createServiceClient } = {}) {
  if (!['GET', 'HEAD'].includes(request.method)) { response.statusCode = 405; response.end(); return }
  const checks = { database: false, sender: false, messages: false, booking: false }
  const url = env.SUPABASE_URL || env.VITE_SUPABASE_URL
  const key = env.SUPABASE_SERVICE_ROLE_KEY
  if (url && key) {
    let timer
    try {
      const client = createServiceClient ? createServiceClient(url, key) : createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } })
      const late = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('late')), LIMIT_MS) })
      const { data, error } = await Promise.race([Promise.resolve(client.rpc('app_health')), late])
      if (!error && data) {
        checks.database = true
        for (const part of ['sender', 'messages', 'booking']) checks[part] = data[part] === true
      }
    } catch { /* No answer from the database is an answer. */ } finally { clearTimeout(timer) }
  }
  const ok = Object.values(checks).every(Boolean)
  response.statusCode = ok ? 200 : 503
  response.setHeader('content-type', 'application/json')
  response.setHeader('cache-control', 'public, max-age=0, s-maxage=20')
  response.end(request.method === 'HEAD' ? undefined : JSON.stringify({ ok, checks }))
}

export default function handler(request, response) { return handle(request, response) }
