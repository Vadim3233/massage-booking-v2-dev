// The More menu: finding a page by typing, and the four ways to sort the list (ADR-133). Worked out here so the screen only draws.
// How it is sorted, his own order and how often each page is opened from More stay on this phone or computer.
export const MORE_KEY = 'vad-admin-more'
export const SORTS = [
  ['groups', 'By group', 'Every day, Money, and so on'],
  ['used', 'Most used', 'The pages you open most come first'],
  ['az', 'A to Z', 'By name'],
  ['own', 'My order', 'You move pages up and down'],
]
// Other words a page is found by, for when its name does not come to mind.
const ALSO = {
  '/admin/settings/talk-to-claude': 'ai assistant voice speak microphone connect disconnect',
  '/admin/visitors': 'statistics stats looked wanted times', '/admin/waitlist': 'waiting list', '/admin/schedule': 'holiday day off time away block time opening schedule',
  '/admin/settings/link': 'share website address', '/admin/settings/family-alerts': 'wife telegram', '/admin/income': 'money earnings paid overdue tax busiest',
  '/admin/gifts': 'gift card present', '/admin/settings/services': 'treatments massage cost lengths', '/admin/settings/areas': 'postcodes congestion charge minimum',
  '/admin/settings/bank': 'wise account payment sort code', '/admin/settings/receipts': 'insurance invoice pdf', '/admin/settings/rules': 'cancellation notice late fee',
  '/admin/settings/welcome': 'about me', '/admin/settings/whatsapp': 'whats app phone number message me', '/admin/settings/book-with-ai': 'claude chatgpt assistant', '/admin/settings/share-message': 'text wording whats app',
  '/admin/settings/google-reviews': 'stars rating', '/admin/help': 'questions faq how to',
  '/admin/settings/sign-in': 'password security code 2fa login authenticator',
  '/admin/settings/look': 'night mode theme colours appearance phone',
}
const EMPTY = { sort: 'groups', own: [], opened: {} }
// Counts are halved when one gets this high, so what he uses now outweighs what he used last year.
const FULL = 40

const isCount = value => Number.isFinite(value) && value > 0
export function readMore() {
  try {
    const saved = JSON.parse(localStorage.getItem(MORE_KEY)) || {}
    return {
      sort: SORTS.some(([key]) => key === saved.sort) ? saved.sort : EMPTY.sort,
      own: Array.isArray(saved.own) ? saved.own.filter(path => typeof path === 'string') : [],
      opened: Object.fromEntries(Object.entries(saved.opened || {}).filter(([, count]) => isCount(count))),
    }
  } catch { return { ...EMPTY } }
}
export function writeMore(value) {
  try { localStorage.setItem(MORE_KEY, JSON.stringify(value)) } catch { /* A convenience only: a phone that will not keep it is not told. */ }
}

export function countOpened(opened, path) {
  const next = { ...opened, [path]: (opened[path] || 0) + 1 }
  return next[path] < FULL ? next : Object.fromEntries(Object.entries(next).map(([key, count]) => [key, count / 2]))
}

// The pages in the chosen order, as [path, name]. Ties, and pages his own order does not know yet, keep the usual order.
export function sortPages(pages, { sort, own, opened }) {
  if (sort === 'az') return [...pages].sort((a, b) => a[1].localeCompare(b[1], 'en-GB'))
  if (sort === 'used') return [...pages].sort((a, b) => (opened[b[0]] || 0) - (opened[a[0]] || 0))
  if (sort === 'own') {
    const place = ([path]) => { const at = own.indexOf(path); return at < 0 ? own.length : at }
    return [...pages].sort((a, b) => place(a) - place(b))
  }
  return [...pages]
}

export function movePage(paths, path, by) {
  const from = paths.indexOf(path), to = from + by
  if (from < 0 || to < 0 || to >= paths.length) return paths
  const next = [...paths]
  next.splice(to, 0, next.splice(from, 1)[0])
  return next
}

const startsAWord = (text, typed) => text.toLowerCase().split(/\s+/).some(word => word.startsWith(typed))
// Every word typed must start a word of the page. Names that begin with it all come first, then other names, then (from three letters) pages known by
// another word.
export function findPages(pages, text) {
  const typed = text.trim().toLowerCase().replace(/\s+/g, ' ')
  if (!typed) return []
  const words = typed.split(' ')
  const rank = ([path, name]) => {
    if (name.toLowerCase().startsWith(typed)) return 0
    if (words.every(word => startsAWord(name, word))) return 1
    return typed.length > 2 && words.every(word => startsAWord(`${name} ${ALSO[path] || ''}`, word)) ? 2 : 3
  }
  return pages.map(page => [rank(page), page]).filter(([at]) => at < 3).sort((a, b) => a[0] - b[0]).map(([, page]) => page)
}
