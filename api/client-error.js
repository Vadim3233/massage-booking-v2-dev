// A page that breaks on somebody's phone says so here, and the Admin hears about it on Telegram within a minute or two (ADR-131).
// Anyone can call it, so it keeps little (see server/clientError.js), answers the same whatever happens, and the database allows five new alerts an hour.
import { createClient } from '@supabase/supabase-js'
import { deviceName, isRobot, readReport } from '../server/clientError.js'

export async function handle(request, response, { env = process.env, createServiceClient } = {}) {
  const done = status => { response.statusCode = status; response.end() }
  response.setHeader('cache-control', 'no-store')
  if (request.method !== 'POST') { done(405); return }
  // Browsers always say which site a page is on. Another site's pages are not ours to report.
  const origin = request.headers.origin
  try { if (!origin || new URL(origin).host !== request.headers.host) { done(403); return } } catch { done(403); return }
  const url = env.SUPABASE_URL || env.VITE_SUPABASE_URL
  const key = env.SUPABASE_SERVICE_ROLE_KEY
  let body
  try { body = request.body } catch { body = null }
  const report = readReport(body)
  const agent = request.headers['user-agent']
  if (report && url && key && !isRobot(agent)) {
    try {
      const client = createServiceClient ? createServiceClient(url, key) : createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } })
      await client.rpc('record_page_crash', { p_page: report.page, p_message: report.message, p_device: deviceName(agent) })
    } catch { /* The page that broke cannot do anything about it. */ }
  }
  done(204)
}

export default function handler(request, response) { return handle(request, response) }
