import { describe, expect, it } from 'vitest'
import { rankOf, todoLine } from './alertRank.js'

const item = (unreadIds, bookingId, event_type = 'booking.created', more = {}) => ({ unreadIds, line: { bookingId }, head: { event_type, payload: {}, ...more } })
describe('how alerts rank', () => {
  const todo = [{ id: 'b1', kind: 'booking', reason: 'cash' }, { id: 'g1', kind: 'gift', reason: 'gift_refund' }]
  it('is red while there is something to do, orange until seen, then green', () => {
    expect(rankOf(item(['a'], 'b1'), todo)).toBe('red')
    expect(rankOf(item(['a'], 'b2'), todo)).toBe('orange')
    expect(rankOf(item(['a'], null), todo)).toBe('orange')
    expect(rankOf(item([], 'b2'), todo)).toBe('green')
    expect(rankOf(item(['a'], null, 'gift.refund_requested', { payload: { gift_voucher_id: 'g1' } }), todo)).toBe('red')
  })
  it('keeps other news about a red booking', () => {
    expect(rankOf(item(['a'], 'b1', 'booking.rescheduled'), todo)).toBe('orange')
    expect(rankOf(item(['a'], 'b1', 'booking.health_answered'), todo)).toBe('orange')
    expect(rankOf(item(['a'], 'b1', 'booking.health_answered'), [{ id: 'b1', kind: 'booking', reason: 'health' }])).toBe('red')
  })
  it('says what to do, for whom and how much', () => {
    expect(todoLine({ reason: 'refund', name: 'Sam Lee', date: '2027-01-18', start_minutes: 900, amount: 90 })).toMatchObject({ what: 'Refund to send', amount: '£90.00' })
    expect(todoLine({ reason: 'gift_refund', name: 'Jo', amount: 125 }).who).toBe('Jo')
    expect(todoLine({ reason: 'something later' }).what).toBe('Waiting for you')
  })
})
