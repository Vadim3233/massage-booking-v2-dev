import { describe, expect, it } from 'vitest'
import { newBookingLine, newBookingReason, newBookingTitle } from './newBooking.js'

const row = { date: '2027-01-18', start_minutes: 900, total_gbp: '250.00', needs_yes: true, reason: 'health' }
describe('the new booking card', () => {
  it('says what it is, when and how much', () => {
    expect(newBookingTitle(row)).toBe('New booking request')
    expect(newBookingLine(row)).toMatch(/18 Jan.* · 15:00 · £250/)
    expect(newBookingReason(row)).toBe('Health note to check')
  })
  it('does not call an old booking new when its client mentions something later', () => {
    expect(newBookingTitle({ ...row, is_new: false })).toBe('Needs you')
  })
  it('is quieter about one that needs nothing', () => {
    expect(newBookingTitle({ ...row, needs_yes: false })).toBe('New booking')
    expect(newBookingReason({ reason: 'transfer_due' })).toBe('Waiting for their bank transfer')
    expect(newBookingReason({ reason: 'something later' })).toBe('')
  })
})
