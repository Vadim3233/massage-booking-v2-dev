import { afterEach, describe, expect, it, vi } from 'vitest'
import { countOpened, findPages, MORE_KEY, movePage, readMore, sortPages, writeMore } from './moreMenu.js'

const PAGES = [['/admin/visitors', 'Visitors'], ['/admin/waitlist', 'Waitlist'], ['/admin/schedule', 'Working hours and special days'], ['/admin/income', 'Income'], ['/admin/settings/services', 'Services and prices'], ['/admin/settings/whatsapp', 'WhatsApp button']]
const names = pages => pages.map(([, name]) => name)
const storage = (start = {}) => { const kept = { ...start }; return { getItem: key => kept[key] ?? null, setItem: (key, value) => { kept[key] = value } } }
afterEach(() => vi.unstubAllGlobals())

describe('finding a page in More', () => {
  it('lists every page with a word that starts with the letter, names that begin with it first', () => {
    expect(names(findPages(PAGES, 'W'))).toEqual(['Waitlist', 'Working hours and special days', 'WhatsApp button'])
    expect(names(findPages(PAGES, 's'))).toEqual(['Services and prices', 'Working hours and special days'])
  })
  it('matches two words and ignores spaces round them', () => expect(names(findPages(PAGES, '  special  da'))).toEqual(['Working hours and special days']))
  it('finds a page by another word, from three letters', () => {
    expect(names(findPages(PAGES, 'holiday'))).toEqual(['Working hours and special days'])
    expect(findPages(PAGES, 'ho').length).toBe(1) // "hours", not "holiday"
    expect(names(findPages(PAGES, 'mon'))).toEqual(['Income'])
    expect(names(findPages(PAGES, 'block time'))).toEqual(['Working hours and special days'])
    expect(names(findPages(PAGES, 'whats app'))).toEqual(['WhatsApp button'])
    expect(names(findPages(PAGES, 'prices serv'))).toEqual(['Services and prices'])
  })
  it('finds nothing for an empty box or an unknown word', () => { expect(findPages(PAGES, '  ')).toEqual([]); expect(findPages(PAGES, 'zebra')).toEqual([]) })
})

describe('sorting More', () => {
  const state = { sort: 'groups', own: [], opened: {} }
  it('puts the most opened first and leaves the rest as usual', () => {
    expect(names(sortPages(PAGES, { ...state, sort: 'used', opened: { '/admin/income': 5, '/admin/waitlist': 2 } })).slice(0, 4)).toEqual(['Income', 'Waitlist', 'Visitors', 'Working hours and special days'])
  })
  it('goes from A to Z', () => expect(names(sortPages(PAGES, { ...state, sort: 'az' }))[0]).toBe('Income'))
  it('keeps his own order, with a page it does not know at the end', () => {
    expect(names(sortPages(PAGES, { ...state, sort: 'own', own: ['/admin/income', '/admin/gone', '/admin/visitors'] })).slice(0, 3)).toEqual(['Income', 'Visitors', 'Waitlist'])
  })
  it('moves a page one place, and not past either end', () => {
    expect(movePage(['a', 'b', 'c'], 'c', -1)).toEqual(['a', 'c', 'b'])
    expect(movePage(['a', 'b', 'c'], 'a', -1)).toEqual(['a', 'b', 'c'])
    expect(movePage(['a', 'b', 'c'], 'c', 1)).toEqual(['a', 'b', 'c'])
  })
  it('halves the counts when one is high, so newer habits win', () => {
    expect(countOpened({ a: 1 }, 'b')).toEqual({ a: 1, b: 1 })
    expect(countOpened({ a: 39, b: 10 }, 'a')).toEqual({ a: 20, b: 5 })
  })
})

describe('what this device remembers about More', () => {
  it('comes back as saved', () => {
    vi.stubGlobal('localStorage', storage())
    writeMore({ sort: 'used', own: ['/admin/income'], opened: { '/admin/income': 2 } })
    expect(readMore()).toEqual({ sort: 'used', own: ['/admin/income'], opened: { '/admin/income': 2 } })
  })
  it('falls back to the groups when nothing, or nonsense, is saved', () => {
    for (const saved of [{}, { [MORE_KEY]: 'x{' }, { [MORE_KEY]: '{"sort":"size","own":3,"opened":{"a":"many"}}' }]) {
      vi.stubGlobal('localStorage', storage(saved))
      expect(readMore()).toEqual({ sort: 'groups', own: [], opened: {} })
    }
  })
  it('works where nothing can be kept', () => {
    vi.stubGlobal('localStorage', { getItem: () => { throw new Error('blocked') }, setItem: () => { throw new Error('blocked') } })
    expect(readMore().sort).toBe('groups')
    expect(() => writeMore(readMore())).not.toThrow()
  })
})
