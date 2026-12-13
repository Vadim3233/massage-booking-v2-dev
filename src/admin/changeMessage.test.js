import { describe, expect, it } from 'vitest'
import { canTellCancelled, cancelMoneyLines, cancelledText, movedLately, movedText, previousTime, worthTelling } from './changeMessage.js'
import { describeLine } from './activityLine.js'

const origin = 'https://book.example.test'
const bank = { configured: true, accountName: 'V Massage', sortCode: '00-00-00', accountNumber: '00000000', note: '' }
const booking = (changes = {}) => ({
  id: '0b1c2d3e-0000-4000-8000-000000000001', booking_status: 'confirmed', date: '2099-12-12', start_minutes: 840, treatment_duration_minutes: 90,
  total_gbp: 120, address_snapshot: '12 Elm Road, London N4 2AB', booking_reference: 'VM-1', late_fee_status: 'none', late_fee_due_gbp: 0, refund_due_gbp: 0,
  clients: { first_name: 'Sarah', phone: '07700 900123' },
  booking_sessions: [{ position: 1, service_name_snapshot: 'Deep tissue', duration_minutes: 90 }],
  booking_payments: { method: 'bank_transfer', status: 'awaiting_transfer', amount_gbp: 120 }, ...changes,
})
const moved = (at, from, to, extra = {}) => ({ event_type: 'booking.rescheduled', at, payload: { from_date: from[0], from_start_minutes: from[1], to_date: to[0], to_start_minutes: to[1] }, ...extra })

describe('the new time message', () => {
  it('confirms the new details without an apology, with the old time, bank details on the new day and the calendar link', () => {
    expect(movedText(booking(), { bank, was: { date: '2099-12-11', start: 600 }, origin }).split('\n')).toEqual([
      'Hi Sarah! Your massage has been rescheduled. Here are the new details:',
      '',
      '📅 *Sat 12 Dec, 14:00–15:30*',
      '(was Fri 11 Dec, 10:00)',
      '📍 12 Elm Road, London N4 2AB',
      '💆 Deep tissue: One 90-minute session for 1 person – *£120.00*',
      '',
      '💷 *To pay: £120.00 by bank transfer*',
      'Name: V Massage',
      'Sort code: 00-00-00',
      'Account: 00000000',
      'Reference: Sat 12 Dec',
      '',
      `🗓 Update your calendar: ${origin}/calendar/0b1c2d3e-0000-4000-8000-000000000001`,
      '(If you saved the old time, please delete it.)',
      '',
      'See you then!',
      '',
      'Warm wishes,',
      'Vadim',
    ])
  })
  it('says paid, a late fee still due, and works with no name, no old time and no site address', () => {
    const text = movedText(booking({ clients: null, booking_payments: { method: 'bank_transfer', status: 'paid', amount_gbp: 120 }, late_fee_status: 'due', late_fee_due_gbp: 45 }), { bank, freeHours: 48, newFee: true, origin: '' })
    expect(text).toContain('Hi! Your massage has been rescheduled.')
    expect(text).toContain('💷 *Paid, thank you*')
    expect(text).toContain('As this change was within 48 hours, a late fee of *£45.00* applies.')
    expect(text).not.toMatch(/\(was |Sort code|calendar|sorry/i)
  })
  it('does not raise a late fee left from an earlier change, and says nothing to pay yet for a session paid after an earlier one', () => {
    expect(movedText(booking({ late_fee_status: 'due', late_fee_due_gbp: 45 }), { origin })).not.toContain('late fee')
    const later = movedText(booking({ pay_after_booking_id: 'b0' }), { bank, payAfter: { date: '2099-12-05' }, origin })
    expect(later).toContain("💷 *Nothing to pay yet, I'll send the details after your Sat 5 Dec session*")
    expect(later).not.toContain('Sort code')
  })
  it('never says sorry or offers another time: every move is agreed with the client first', () => {
    for (const initiated of ['admin', 'client']) expect(movedText(booking({ cancellation_initiated_by: initiated }), { origin })).not.toMatch(/sorry|doesn't suit/i)
  })
})

describe('the time the client knew before the move', () => {
  const now = booking({ date: '2099-12-12', start_minutes: 840 })
  it('is the time before the latest move, and quick moves within 10 minutes count as one', () => {
    expect(previousTime([moved('2099-12-01T10:00:00Z', ['2099-12-10', 600], ['2099-12-12', 840])], now)).toEqual({ date: '2099-12-10', start: 600 })
    const rows = [
      moved('2099-11-01T10:00:00Z', ['2099-12-01', 600], ['2099-12-10', 600]),
      moved('2099-12-01T10:00:00Z', ['2099-12-10', 600], ['2099-12-11', 600]),
      moved('2099-12-01T10:05:00Z', ['2099-12-11', 600], ['2099-12-12', 840]),
    ]
    expect(previousTime(rows, now)).toEqual({ date: '2099-12-10', start: 600 })
  })
  it('counts an Edit booking that changed the time, not one that only changed the treatment, and nothing when back at the same time', () => {
    expect(previousTime([{ event_type: 'booking.services_changed', at: 'x', payload: { from_date: '2099-12-12', from_start_minutes: 840, to_date: '2099-12-12', to_start_minutes: 840 } }], now)).toBeNull()
    expect(previousTime([{ event_type: 'booking.services_changed', at: '2099-12-01T10:00:00Z', payload: { from_date: '2099-12-12', from_start_minutes: 780, to_date: '2099-12-12', to_start_minutes: 840 } }], now)).toEqual({ date: '2099-12-12', start: 780 })
    expect(previousTime([moved('2099-12-01T10:00:00Z', ['2099-12-12', 840], ['2099-12-13', 840]), moved('2099-12-01T10:02:00Z', ['2099-12-13', 840], ['2099-12-12', 840])], now)).toBeNull()
    expect(previousTime([], now)).toBeNull()
  })
  it('offers "Send the new time" only for a moved session still to come', () => {
    const rows = [moved('2099-12-01T10:00:00Z', ['2099-12-10', 600], ['2099-12-12', 840])]
    expect(movedLately(rows, now)).toBe(true)
    expect(movedLately(rows, now, new Date('2100-01-01T00:00:00Z'))).toBe(false)
    expect(movedLately(rows, { ...now, booking_status: 'cancelled' })).toBe(false)
    expect(movedLately([], now)).toBe(false)
  })
})

describe('the cancellation message', () => {
  const cancelled = (changes = {}) => booking({ booking_status: 'cancelled', cancellation_initiated_by: 'admin', ...changes })
  it("Vadim's own decision: sorry, the full refund, and how to rebook", () => {
    expect(cancelledText(cancelled({ booking_payments: { method: 'bank_transfer', status: 'paid', amount_gbp: 120 }, refund_due_gbp: 120 }), { origin }).split('\n')).toEqual([
      "Hi Sarah, I'm so sorry, I've had to cancel your massage on *Sat 12 Dec at 14:00*.",
      '',
      "💷 *Your £120.00 will be refunded to you.* I'll let you know when it's sent.",
      '',
      `I'd love to see you another time. You can pick a new time here: ${origin}/`,
      "Or just message me and I'll find one for you.",
      '',
      'Warm wishes,',
      'Vadim',
    ])
  })
  it('as the client asked, inside the window, not paid: the fee with the bank details on the session day', () => {
    expect(cancelledText(cancelled({ cancellation_initiated_by: 'client', late_fee_status: 'due', late_fee_due_gbp: 45, late_fee_standard_gbp: 45, booking_payments: { method: 'bank_transfer', status: 'rejected', amount_gbp: 120 } }), { bank, origin }).split('\n')).toEqual([
      'Hi Sarah, your massage on *Sat 12 Dec at 14:00* is cancelled, as you asked.',
      '',
      'As it was within 24 hours, a late cancellation fee of *£45.00* applies.',
      'Name: V Massage',
      'Sort code: 00-00-00',
      'Account: 00000000',
      'Reference: Sat 12 Dec',
      '',
      `Whenever you'd like to book again: ${origin}/`,
      '',
      'Warm wishes,',
      'Vadim',
    ])
  })
  it('says what happens to the money in every case', () => {
    const paid = { method: 'bank_transfer', status: 'paid', amount_gbp: 120 }
    const late = { late_fee_standard_gbp: 45 }
    expect(cancelMoneyLines(cancelled({ ...late, booking_payments: paid, late_fee_status: 'received', late_fee_due_gbp: 45, refund_due_gbp: 75 })))
      .toEqual(["As it was within 24 hours, £45.00 is kept for the late cancellation and *£75.00* will be refunded to you. I'll let you know when it's sent."])
    expect(cancelMoneyLines(cancelled({ ...late, booking_payments: paid, late_fee_status: 'received', late_fee_due_gbp: 120, refund_due_gbp: 0 })))
      .toEqual(['As it was within 24 hours, the £120.00 you paid covers the late cancellation fee.'])
    expect(cancelMoneyLines(cancelled({ booking_payments: { ...paid, status: 'refunded' } }))).toEqual(['💷 Your refund has been sent to you.'])
    expect(cancelMoneyLines(cancelled({ booking_payments: { method: 'cash', status: 'rejected', amount_gbp: 120 } }))).toEqual([])
    expect(cancelMoneyLines(cancelled({ booking_payments: { method: 'bank_transfer', status: 'rejected', transfer_declared_at: '2099-12-01T10:00:00Z' } })))
      .toEqual(["If you've already sent the payment, I'll send it back to you."])
    expect(cancelMoneyLines(cancelled({ ...late, late_fee_status: 'due', late_fee_due_gbp: 45, booking_payments: { method: 'bank_transfer', status: 'rejected', transfer_declared_at: '2099-12-01T10:00:00Z' } }), { bank }))
      .toEqual(["As it was within 24 hours, a late cancellation fee of *£45.00* applies. If you've already sent the payment, I'll take the fee from it and send you the rest."])
    expect(cancelMoneyLines(cancelled({ late_fee_status: 'waived', late_fee_due_gbp: 0, booking_payments: { method: 'cash', status: 'rejected' } }))).toEqual([])
    expect(cancelMoneyLines(cancelled({ late_fee_status: 'due', late_fee_due_gbp: 45, booking_payments: { method: 'cash', status: 'rejected' } }))[1])
      .toBe("Just let me know and I'll send you my bank details.")
    // A fee Vadim chose himself (no late-cancellation rule behind it) is not put down to the 24 hours.
    expect(cancelMoneyLines(cancelled({ booking_payments: paid, late_fee_status: 'received', late_fee_due_gbp: 30, refund_due_gbp: 90 })))
      .toEqual(["£30.00 is kept as a cancellation fee and *£90.00* will be refunded to you. I'll let you know when it's sent."])
    expect(cancelMoneyLines(cancelled({ late_fee_status: 'due', late_fee_due_gbp: 30, booking_payments: { method: 'cash', status: 'rejected' } }))[0])
      .toBe('A cancellation fee of *£30.00* applies.')
  })
  it('says a gift voucher is back to use, or used up by a late cancellation', () => {
    const gift = { gift_voucher_id: 'g1', gift_covered_gbp: 120, booking_payments: { method: 'bank_transfer', status: 'paid', amount_gbp: 0 } }
    expect(cancelMoneyLines(cancelled(gift), { voucher: { status: 'ready', expires_at: '2100-03-20T23:59:59Z' } })).toEqual(['🎁 Your gift voucher is back to use, valid until 20 Mar 2100.'])
    const usedHere = { status: 'used', booking_id: booking().id }
    expect(cancelMoneyLines(cancelled({ ...gift, cancellation_initiated_by: 'client' }), { voucher: usedHere })).toEqual(['As it was within 24 hours, your gift voucher counts as used for this session.'])
    expect(cancelMoneyLines(cancelled(gift), { voucher: usedHere })).toEqual([])
    expect(cancelMoneyLines(cancelled({ ...gift, cancellation_initiated_by: 'client' }), { voucher: { status: 'used', booking_id: 'another' } })).toEqual([])
    expect(cancelMoneyLines(cancelled(gift), { voucher: null })).toEqual([])
  })
  it('lists the other sessions still on, and works with no name and no site address', () => {
    const text = cancelledText(cancelled({ clients: null }), { origin: '', others: [{ date: '2099-12-19', start_minutes: 840 }, { date: '2099-12-26', start_minutes: 600 }] })
    expect(text).toContain("Hi, I'm so sorry")
    expect(text).toContain('Your other sessions are still on: Sat 19 Dec 14:00, Sat 26 Dec 10:00.')
    expect(text).toContain("I'd love to see you another time.\nOr just message me")
    const many = [19, 20, 21, 22, 23].map(day => ({ date: `2099-12-${day}`, start_minutes: 840 }))
    expect(cancelledText(cancelled(), { origin, others: many })).toContain('Your other sessions are still on: Sat 19 Dec 14:00, Sun 20 Dec 14:00, Mon 21 Dec 14:00 and 2 more.')
    expect(cancelledText(cancelled({ cancellation_initiated_by: 'client' }), { origin: '', others: [{ date: '2099-12-19', start_minutes: 840 }] }))
      .toContain('Your other session is still on: Sat 19 Dec 14:00.\n\nWhenever you\'d like to book again, just message me.')
  })
})

describe('when the card is offered', () => {
  it('has a cancellation message only for a real cancellation of a session still to come', () => {
    const cancelled = changes => booking({ booking_status: 'cancelled', ...changes })
    expect(canTellCancelled(cancelled({ cancellation_initiated_by: 'admin' }))).toBe(true)
    expect(canTellCancelled(cancelled({ cancellation_initiated_by: 'client' }))).toBe(true)
    expect(canTellCancelled(cancelled({ cancellation_initiated_by: null }))).toBe(false)
    expect(canTellCancelled(cancelled({ cancellation_initiated_by: 'admin', date: '2000-01-01' }))).toBe(false)
    expect(canTellCancelled(booking({ cancellation_initiated_by: 'admin' }))).toBe(false)
  })
  it('only for a session still to come', () => {
    expect(worthTelling(booking())).toBe(true)
    expect(worthTelling(booking({ date: '2000-01-01' }))).toBe(false)
  })
})

describe('the History line', () => {
  it('says which message and how, without claiming it was sent', () => {
    const line = (message, channel) => describeLine({ event_type: 'booking.client_messaged', actor: 'admin', at: '2099-12-01T10:00:00Z', payload: { message, channel } })
    expect(JSON.stringify(line('cancelled', 'whatsapp'))).toContain('Cancellation message · WhatsApp opened')
    expect(JSON.stringify(line('moved', 'copy'))).toContain('New time message · copied')
  })
})
