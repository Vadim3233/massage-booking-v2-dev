import { beforeEach, describe, expect, it, vi } from 'vitest'
import { forgetCrashes, reloadOnce, reportCrash, worthReporting } from './reportCrash.js'

describe('a page that breaks', () => {
  beforeEach(() => { forgetCrashes(); vi.stubGlobal('window', { location: { pathname: '/faq' } }) })
  it('says so once, with only the page and the message', () => {
    const send = vi.fn(async () => ({}))
    expect(reportCrash(new TypeError('x is not a function'), { send, on: true })).toBe(true)
    expect(reportCrash(new TypeError('x is not a function'), { send, on: true })).toBe(false)
    expect(send).toHaveBeenCalledTimes(1)
    expect(JSON.parse(send.mock.calls[0][1].body)).toEqual({ page: '/faq', message: 'TypeError: x is not a function' })
  })
  it('stops after three, and is off while developing', () => {
    const send = vi.fn(async () => ({}))
    for (const n of [1, 2, 3, 4, 5]) reportCrash(new Error(`e${n}`), { send, on: true })
    expect(send).toHaveBeenCalledTimes(3)
    forgetCrashes(); expect(reportCrash(new Error('e'), { send, on: false })).toBe(false)
  })
  it('leaves out lost connections, extensions and browser notices', () => {
    for (const text of ['Script error.', 'Failed to fetch', 'TypeError: Failed to fetch', 'Load failed', 'TypeError: Load failed', 'ResizeObserver loop completed', 'AbortError: x', '', null]) expect(worthReporting(text)).toBe(false)
    expect(worthReporting('x', 'at chrome-extension://abc/a.js')).toBe(false)
    expect(worthReporting('Failed to fetch dynamically imported module: https://x/a.js')).toBe(true)
  })
  it('loads the page again once after an update, and says so only if that did not help', () => {
    const kept = {}, storage = { getItem: key => kept[key], setItem: (key, value) => { kept[key] = value } }
    const event = { preventDefault: vi.fn() }, reload = vi.fn(), send = vi.fn(async () => ({}))
    expect(reloadOnce(event, { storage, reload, now: 1e12 })).toBe(true)
    expect(reportCrash(new Error('on the way out'), { send, on: true })).toBe(false)
    expect(reloadOnce(event, { storage, reload, now: 1e12 + 5000 })).toBe(false)
    expect(reload).toHaveBeenCalledTimes(1)
    expect(reloadOnce(event, { storage: null, reload })).toBe(false)
  })
  it('never throws', () => {
    expect(reportCrash(new Error('a'), { send: () => { throw new Error('no') }, on: true })).toBe(false)
    expect(reportCrash(undefined, { on: true })).toBe(false)
  })
})
