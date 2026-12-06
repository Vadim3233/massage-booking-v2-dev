import { describe, expect, it } from 'vitest'
import { bookingPayReference, combinedPayReference, sessionPayReference } from './payReference.js'

describe('the session day as the payment reference', () => {
  it('names the day short, the way a client types it', () => {
    expect(sessionPayReference('2026-12-12')).toBe('Sat 12 Dec')
    expect(sessionPayReference('2027-01-04')).toBe('Mon 4 Jan')
    expect(sessionPayReference('')).toBe('')
  })
  it("uses the booking's day, paid or not, and falls back to what is saved without a date", () => {
    expect(bookingPayReference({ date: '2026-12-12', booking_reference: 'VDM-1', booking_payments: { status: 'awaiting_transfer', payment_reference: 'VDM-1' } })).toBe('Sat 12 Dec')
    expect(bookingPayReference({ date: '2026-12-12', booking_payments: [{ status: 'paid', payment_reference: 'VDM-1' }] })).toBe('Sat 12 Dec')
    expect(bookingPayReference({ booking_reference: 'VDM-2', booking_payments: { payment_reference: 'Sat 5 Dec' } })).toBe('Sat 5 Dec')
    expect(bookingPayReference({ booking_reference: 'VDM-2' })).toBe('VDM-2')
  })
  it('joins two days, spans three or more, and stays within 18 characters', () => {
    expect(combinedPayReference([{ date: '2026-12-19' }, { date: '2026-12-12' }])).toBe('12 Dec + 19 Dec')
    expect(combinedPayReference([{ date: '2026-11-28' }, { date: '2026-12-26' }, { date: '2026-12-05' }])).toBe('28 Nov to 26 Dec')
    expect(combinedPayReference([{ date: '2026-12-12', start_minutes: 600 }, { date: '2026-12-12', start_minutes: 900 }])).toBe('Sat 12 Dec')
    expect(combinedPayReference([])).toBe('')
    for (const text of ['Wed 30 Sep', '30 Sep + 30 Dec', '30 Sep to 30 Dec']) expect(text.length).toBeLessThanOrEqual(18)
  })
})
