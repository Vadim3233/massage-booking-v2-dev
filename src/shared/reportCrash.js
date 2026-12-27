// Tells the Admin when a page breaks on somebody's phone (ADR-131). Nothing about the person is sent: only the page's own name and what the
// browser said; the server cleans both again. It never gets in the way: no waiting, no message, and any problem with it is ignored.
const MOST_PER_VISIT = 3
// Things that are not the app breaking: a lost connection, a request the page itself stopped, a browser extension, a harmless browser notice.
const NOT_OURS = /^script error\.?$|resizeobserver loop|aborterror|the operation was aborted|failed to fetch$|^(typeerror: )?load failed$|networkerror when attempting|network request failed|(chrome|moz|safari(-web)?)-extension:\/\//i

const seen = new Set()

export function worthReporting(message, stack = '') {
  const text = String(message ?? '').trim()
  return Boolean(text) && !NOT_OURS.test(text) && !/(chrome|moz|safari(-web)?)-extension:\/\//i.test(String(stack))
}

export function reportCrash(error, { send = globalThis.fetch, on = import.meta.env.PROD } = {}) {
  try {
    const message = error?.message ? `${error.name && error.name !== 'Error' ? `${error.name}: ` : ''}${error.message}` : String(error ?? '')
    if (!on || !worthReporting(message, error?.stack) || seen.has(message) || seen.size >= MOST_PER_VISIT) return false
    seen.add(message)
    Promise.resolve(send('/api/client-error', {
      method: 'POST', headers: { 'content-type': 'application/json' }, keepalive: true,
      body: JSON.stringify({ page: window.location.pathname, message: message.slice(0, 500) }),
    })).catch(() => {})
    return true
  } catch { return false }
}

export function listenForCrashes(target = window) {
  target.addEventListener('error', event => { if (event.error || event.message) reportCrash(event.error || event.message) })
  target.addEventListener('unhandledrejection', event => { if (event.reason) reportCrash(event.reason) })
}

export const forgetCrashes = () => seen.clear()
