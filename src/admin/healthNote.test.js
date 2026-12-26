import { describe, expect, it, vi } from 'vitest'
import { healthSummary, healthWaiting } from './healthNote.js'
import { createHealthApi } from './healthApi.js'
import { bookingState } from './calendarPresentation.js'
import { comingUp, createPaymentReviewApi, needsYou, paymentActions } from './paymentReviewApi.js'
import { paymentWords, transferDue } from './shareBooking.js'
import { appointmentReminderText } from './appointmentReminder.js'

const booking = (extra = {}) => ({ id: 'b1', date: '2099-03-02', start_minutes: 600, treatment_duration_minutes: 60, total_gbp: 90, booking_status: 'awaiting_transfer', health_check: 'ask', updated_at: 'u1',
  booking_payments: { method: 'bank_transfer', status: 'awaiting_transfer', amount_gbp: 90 }, booking_sessions: [], ...extra })
const record = (extra = {}) => ({ kind: 'answer', people: [{ position: 1, name: 'Ana', labels: ['Pregnant: Under 15 weeks'] }], outcome: 'ask', answered_by: 'client', created_at: '2026-12-22T16:37:00Z', ...extra })

describe('a health note to look at', () => {
  it('waits only on a live booking whose session is not over', () => {
    expect(healthWaiting(booking())).toBe(true)
    expect(healthWaiting(booking({ health_check: 'note' }))).toBe(false)
    expect(healthWaiting(booking({ booking_status: 'cancelled' }))).toBe(false)
    expect(healthWaiting(booking({ date: '2026-12-22', booking_status: 'confirmed' }), Date.parse('2026-12-22T10:30:00Z'))).toBe(true)
    expect(healthWaiting(booking({ date: '2026-12-22', booking_status: 'confirmed' }), Date.parse('2026-12-22T11:00:00Z'))).toBe(false)
  })
  it('needs Vadim, and is confirmed from the note, not by a payment button', () => {
    expect(needsYou(booking())).toBe(true)
    expect(paymentActions(booking())).toEqual(['remove'])
    expect(bookingState(booking()).pills[0]).toEqual({ text: 'Health note to check', chip: 'needs' })
    const confirmed = booking({ booking_status: 'confirmed' })
    expect(needsYou(confirmed)).toBe(true)
    expect(comingUp(confirmed)).toBe(false)
    expect(bookingState(confirmed).pills[0].text).toBe('Health note to check')
  })
  it('leaves a booking with nothing to look at as it always was', () => {
    for (const health_check of [undefined, null, 'none', 'note']) {
      expect(needsYou(booking({ health_check }))).toBe(false)
      expect(paymentActions(booking({ health_check }))).toEqual(['verify', 'payLater', 'remove'])
    }
  })
  it('never asks for money in a message before he has said yes, and never says what the note is', () => {
    expect(paymentWords(booking())).toBe("Nothing to pay yet, I'll reply about your request first")
    expect(transferDue(booking())).toBe(false)
    expect(transferDue(booking({ booking_status: 'confirmed', balance_due_gbp: 30, booking_payments: { method: 'bank_transfer', status: 'paid', amount_gbp: 90 } }))).toBe(false)
    const text = appointmentReminderText(booking({ booking_status: 'confirmed' }), { origin: 'https://example.test' })
    expect(text).not.toMatch(/£|health/i)
  })
})

describe('the panel', () => {
  it('is green when nothing applies', () => expect(healthSummary({ state: 'none', records: [record({ people: [{ labels: [] }] })] })).toMatchObject({ tone: 'ok', title: 'Health check: none apply', people: [] }))
  it('says what was mentioned, by whom and when, and that he said yes', () => {
    const summary = healthSummary({ state: 'note', records: [record(), record({ kind: 'cleared', note: 'Spoke on the phone', created_at: '2026-12-22T17:00:00Z' })] })
    expect(summary.title).toBe('Mentioned when booking')
    expect(summary.when).toMatch(/^Tapped Tue,? 22 Dec,? 16:37 by the client$/)
    expect(summary.people[0].labels).toEqual(['Pregnant: Under 15 weeks'])
    expect(summary.cleared).toContain('Spoke on the phone')
  })
  it('keeps an earlier answer in sight', () => expect(healthSummary({ state: 'ask', records: [record(), record({ people: [{ position: 1, labels: [] }], created_at: '2026-12-22T18:00:00Z' })] }).earlier[0].people[0].labels).toEqual(['Pregnant: Under 15 weeks']))
  it('does not count a yes from before the latest answer', () => expect(healthSummary({ state: 'ask', records: [record({ kind: 'cleared', created_at: '2026-12-22T15:00:00Z' }), record()] }).cleared).toBe(''))
  it('shows the last answer on a booking that was not asked', () => {
    expect(healthSummary({ state: null, records: [], last: record() })).toMatchObject({ tone: 'plain', people: [{ labels: ['Pregnant: Under 15 weeks'] }] })
    expect(healthSummary({ state: null, records: [], last: null }).title).toMatch(/not asked/)
    expect(healthSummary(null)).toBeNull()
  })
  it('says the answers were deleted, with only what an adult agreed to', () => {
    const deleted = { at: '2026-12-26T14:00:00Z', by: 'client', agreements: [{ words: 'They agree to this massage.', at: '2026-12-22T16:37:00Z' }] }
    const summary = healthSummary({ state: null, records: [], deleted, last: null })
    expect(summary).toMatchObject({ tone: 'plain', title: "Health answers deleted at the client's request", people: [], cleared: '' })
    expect(summary.when).toMatch(/26 Dec,? 14:00 by the client$/)
    expect(summary.agreements).toEqual([expect.stringMatching(/22 Dec.*“They agree to this massage\.”$/)])
    expect(healthSummary({ state: 'note', records: [record({ kind: 'cleared', note: 'Rang them', created_at: '2026-12-26T15:00:00Z' })], deleted }).cleared).toContain('Rang them')
  })
})

describe('the database without the health check yet', () => {
  const session = { auth: { getSession: async () => ({ data: { session: { user: { id: 'u' } } } }) } }
  it('shows no panel', async () => {
    const rpc = vi.fn(async name => (name === 'is_booking_admin' ? { data: true } : { error: { code: 'PGRST202' } }))
    expect(await createHealthApi({ ...session, rpc }).read('b1')).toBeNull()
  })
  it('offers no way to delete on a profile', async () => {
    const rpc = vi.fn(async name => (name === 'is_booking_admin' ? { data: true } : { error: { code: 'PGRST202' } }))
    expect(await createHealthApi({ ...session, rpc }).forClient('c1')).toBeNull()
  })
  it('still reads To check', async () => {
    const asked = []
    const rpc = name => name === 'is_booking_admin' ? Promise.resolve({ data: true })
      : { select: async columns => { asked.push(columns); return columns.startsWith('health_check') ? { error: { code: '42703' } } : { data: [] } } }
    expect(await createPaymentReviewApi({ ...session, rpc }).queue()).toEqual({ bookings: [], hasMore: false })
    expect(asked).toHaveLength(2)
  })
})
