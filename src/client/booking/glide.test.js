import { expect, it } from 'vitest'
import { glideAt } from './glide.js'

it('starts and settles softly, never goes back, and ends exactly there', () => {
  const path = Array.from({ length: 11 }, (_, index) => glideAt(index / 10))
  expect([path[0], path[5], path[10], glideAt(1.4)].map(value => Number(value.toFixed(6)))).toEqual([0, 0.5, 1, 1])
  expect(path[1]).toBeLessThan(0.05)
  expect(path[9]).toBeGreaterThan(0.95)
  for (let index = 1; index < path.length; index += 1) expect(path[index]).toBeGreaterThan(path[index - 1])
})
