// Cleans what a page says when it breaks, before it is kept or sent to the Admin. The address of the page can hold a booking's private key or a
// gift voucher's code, and the browser's own words can hold anything, so everything that could point at a person is taken out here, on the server.
const MAX_BODY = 4000

export function cleanPage(value) {
  const path = String(value ?? '').split(/[?#]/)[0].slice(0, 300)
  if (!path.startsWith('/')) return '/'
  // Only the app's own page names are kept. A code, an id or anything unexpected becomes "…".
  return path.split('/').map((part, index, all) => (part === '' || (/^[a-z][a-z-]{0,24}$/.test(part) && !['offer', 'gift', 'calendar'].includes(all[index - 1])) ? part : '…')).join('/').slice(0, 120)
}

export function cleanMessage(value) {
  return String(value ?? '').slice(0, 1000)
    .replace(/\s+/g, ' ')
    .replace(/[^\s@"'<>]+@[^\s@"'<>]+/g, '[email]')
    // Anyone can call the address, so nothing it says may turn into something to tap in the Admin's Telegram: of a web address only the name of
    // the app's own file is kept, and a dot or an @ that could make a link becomes a look-alike that cannot.
    .replace(/[a-z][a-z0-9+.-]*:\/\/[^\s"')]*?\/(assets\/[\w.-]+)[^\s"')]*/gi, '$1')
    .replace(/[a-z][a-z0-9+.-]*:\/\/[^\s"')]*/gi, '[link]')
    .replace(/[A-Za-z0-9_-]{24,}/g, '[code]')
    .replace(/\+?\d(?:[\s()-]?\d){6,}/g, '[number]')
    .replace(/(\S)\.(?=\S)/g, '$1\u2024').replace(/@/g, '(at)').replace(/(^|\s)\/(?=\w)/g, '$1')
    .trim().slice(0, 300)
}

export function deviceName(agent) {
  const text = String(agent ?? '')
  const device = /iPhone/.test(text) ? 'iPhone' : /iPad/.test(text) ? 'iPad' : /Android/.test(text) ? 'Android' : /Windows/.test(text) ? 'Windows' : /Mac OS X/.test(text) ? 'Mac' : /Linux/.test(text) ? 'Linux' : 'Unknown device'
  const browser = /Instagram/.test(text) ? 'Instagram' : /FBAN|FBAV/.test(text) ? 'Facebook' : /EdgA?\/|EdgiOS/.test(text) ? 'Edge' : /SamsungBrowser/.test(text) ? 'Samsung Internet' : /FxiOS|Firefox/.test(text) ? 'Firefox'
    : /CriOS|Chrome/.test(text) ? 'Chrome' : /Safari/.test(text) ? 'Safari' : ''
  return browser ? `${device}, ${browser}` : device
}

// Pages made to run by a machine break in ways no client sees.
export const isRobot = agent => /bot|crawl|spider|headless|lighthouse|preview/i.test(String(agent ?? ''))

export function readReport(body) {
  try {
    const data = typeof body === 'string' ? (body.length > MAX_BODY ? null : JSON.parse(body)) : body
    if (!data || typeof data !== 'object' || Array.isArray(data)) return null
    const message = cleanMessage(data.message)
    return message ? { page: cleanPage(data.page), message } : null
  } catch { return null }
}
