import { describe, expect, it } from 'vitest'
import { rankOf, todoLine } from './alertRank.js'

const item = (unreadIds, bookingId) => ({ unreadIds, line: { bookingId }, head: { payload: {} } })
describe('how alerts rank', () => {
  it('is red while there is something to do, orange until seen, then green', () => {
    const todo = new Set(['b1'])
    expect(rankOf(item(['a'], 'b1'), todo)).toBe('red')
    expect(rankOf(item(['a'], 'b2'), todo)).toBe('orange')
    expect(rankOf(item(['a'], null), todo)).toBe('orange')
    expect(rankOf(item([], 'b2'), todo)).toBe('green')
  })
  it('says what to do, for whom and how much', () => {
    expect(todoLine({ reason: 'refund', name: 'Sam Lee', date: '2027-01-18', start_minutes: 900, amount: 90 })).toMatchObject({ what: 'Refund to send', amount: '£90.00' })
    expect(todoLine({ reason: 'gift_refund', name: 'Jo', amount: 125 }).who).toBe('Jo')
    expect(todoLine({ reason: 'something later' }).what).toBe('Waiting for you')
  })
})
