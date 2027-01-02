import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { chooseLook, LOOK_KEY, readLook } from './look.js'

// The script at the top of index.html, run as the browser would, on a page at `path` with the phone set to light or dark.
const html = readFileSync(new URL('../../index.html', import.meta.url), 'utf8')
const script = html.match(/<script>([\s\S]*?)<\/script>/)[1]
function open(path, { night = false, saved = null, blocked = false } = {}) {
  const classes = new Set(), heard = {}, store = { [LOOK_KEY]: saved }
  const tags = [{ content: '' }, { content: '' }]
  const media = { matches: night, addEventListener: (_, act) => { media.change = act } }
  const localStorage = { getItem: key => { if (blocked) throw new Error('blocked'); return store[key] ?? null }, setItem: (key, value) => { if (blocked) throw new Error('blocked'); store[key] = value } }
  const document = { documentElement: { classList: { toggle: (name, on) => { if (on) classes.add(name); else classes.delete(name) }, add: name => classes.add(name) } }, querySelectorAll: () => tags }
  new Function('document', 'location', 'matchMedia', 'localStorage', 'addEventListener', script)(document, { pathname: path, hash: '' }, () => media, localStorage, (name, act) => { heard[name] = act })
  vi.stubGlobal('localStorage', localStorage)
  vi.stubGlobal('window', { dispatchEvent: event => heard[event.type]?.(event) })
  return { dark: () => classes.has('dark'), bar: () => tags.map(tag => tag.content), phone: on => { media.matches = on; media.change() }, otherTab: value => { store[LOOK_KEY] = value; heard.storage({ key: LOOK_KEY }) } }
}
afterEach(() => vi.unstubAllGlobals())

describe('light and dark', () => {
  it('follows the phone, also when it changes while the page is open', () => {
    for (const path of ['/', '/admin', '/admin/more']) {
      const page = open(path)
      expect(page.dark(), path).toBe(false)
      page.phone(true)
      expect(page.dark(), path).toBe(true)
      expect(page.bar()).toEqual(['#22303f', '#22303f'])
    }
  })
  it('stays as chosen in the Admin whatever the phone does', () => {
    const page = open('/admin', { night: true, saved: 'light' })
    expect(page.dark()).toBe(false)
    chooseLook('dark')
    expect(page.dark()).toBe(true)
    page.phone(false)
    expect(page.dark()).toBe(true)
    chooseLook('device')
    expect(page.dark()).toBe(false)
    expect(readLook()).toBe('device')
  })
  it('never changes the client pages', () => {
    expect(open('/', { night: true, saved: 'light' }).dark()).toBe(true)
    expect(open('/administrator', { saved: 'dark' }).dark()).toBe(false)
  })
  it('hears a choice made in another tab', () => {
    const page = open('/admin')
    page.otherTab('dark')
    expect(page.dark()).toBe(true)
  })
  it('works for this visit when the browser keeps nothing, and ignores a value it does not know', () => {
    const page = open('/admin', { blocked: true })
    expect(readLook()).toBe('device')
    chooseLook('dark')
    expect(page.dark()).toBe(true)
    expect(readLook()).toBe('dark')
    const next = open('/admin')
    chooseLook('device')
    expect(next.dark()).toBe(false)
    expect(open('/admin', { night: true, saved: 'purple' }).dark()).toBe(true)
    expect(readLook()).toBe('device')
  })
})
