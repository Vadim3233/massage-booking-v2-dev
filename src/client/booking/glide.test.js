import { afterEach, expect, it, vi } from 'vitest'
import { glideAt, glideTo } from './glide.js'

it('starts and settles softly, never goes back, and ends exactly there', () => {
  const path = Array.from({ length: 11 }, (_, index) => glideAt(index / 10))
  expect([path[0], path[5], path[10], glideAt(1.4)].map(value => Number(value.toFixed(6)))).toEqual([0, 0.5, 1, 1])
  expect(path[1]).toBeLessThan(0.05)
  expect(path[9]).toBeGreaterThan(0.95)
  for (let index = 1; index < path.length; index += 1) expect(path[index]).toBeGreaterThan(path[index - 1])
})

afterEach(() => vi.unstubAllGlobals())
it('lets a new glide take over from the one under way', () => {
  const frames = new Map()
  let id = 0
  const page = { scrollY: 0, innerHeight: 800, scrollTo: (_, top) => { page.scrollY = top }, addEventListener() {}, removeEventListener() {} }
  vi.stubGlobal('window', page)
  vi.stubGlobal('document', { documentElement: { scrollHeight: 5000 } })
  vi.stubGlobal('requestAnimationFrame', run => { id += 1; frames.set(id, run); return id })
  vi.stubGlobal('cancelAnimationFrame', frame => frames.delete(frame))
  const at = top => ({ getBoundingClientRect: () => ({ top: top - page.scrollY, height: 40 }) })
  const tick = now => { const due = [...frames.values()]; frames.clear(); for (const run of due) run(now) }
  glideTo(at(2016)); tick(0); tick(500)
  glideTo(at(116))
  expect(frames.size).toBe(1)
  tick(600); tick(2300)
  expect(page.scrollY).toBe(100)
  expect(frames.size).toBe(0)
})
