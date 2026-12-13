import { describe, expect, it } from 'vitest'
import { ALL_PARTS, alreadySentLines, appointmentReminderText, reminderPartsAvailable, saveParts, savedParts, dayWord, freeChangeLine, reminderMoney, reminderOffered, remindersSent, remindSoon, treatmentLine } from './appointmentReminder.js'

// Sun 13 Dec 2026, 11:30 in London (GMT).
const now = new Date('2026-12-13T11:30:00Z')
const bank = { configured: true, accountName: 'Vadim Susarin', sortCode: '23-14-70', accountNumber: '88871109', wiseLink: 'https://wise.com/pay/me/vadims119' }
const booking = (overrides = {}) => ({
  id: '6e6f28ee-8ed9-4a65-b128-e29546475528', booking_status: 'confirmed', date: '2026-12-13', start_minutes: 840, treatment_duration_minutes: 120,
  total_gbp: '170.00', balance_due_gbp: '0.00', gift_covered_gbp: '0.00', address_snapshot: '97 Hurlingham Road, London SW6 3NL',
  booking_payments: { method: 'bank_transfer', status: 'awaiting_transfer', amount_gbp: 170, payment_reference: 'Sun 13 Dec' },
  booking_sessions: [{ position: 1, service_name_snapshot: 'Massage', duration_minutes: 120 }],
  clients: { first_name: 'Richard', phone: '07700 900123' }, ...overrides,
})

describe('when a reminder is offered', () => {
  it('is for a confirmed appointment whose start has not come', () => {
    expect(reminderOffered(booking(), now)).toBe(true)
    expect(reminderOffered(booking({ start_minutes: 600 }), now)).toBe(false)
    expect(reminderOffered(booking({ date: '2026-12-12' }), now)).toBe(false)
    for (const status of ['cancelled', 'no_show', 'completed', 'awaiting_transfer', 'awaiting_cash_approval', 'awaiting_payment_verification']) {
      expect(reminderOffered(booking({ booking_status: status }), now)).toBe(false)
    }
  })
  it('puts Remind on the Agenda for today and tomorrow only', () => {
    expect(remindSoon(booking(), now)).toBe(true)
    expect(remindSoon(booking({ date: '2026-12-14' }), now)).toBe(true)
    expect(remindSoon(booking({ date: '2026-12-15' }), now)).toBe(false)
  })
})

describe('the words', () => {
  it('says today, tomorrow or the day', () => {
    expect(['2026-12-13', '2026-12-14', '2026-12-19'].map(date => dayWord(date, now))).toEqual(['today', 'tomorrow', 'on Sat 19 Dec'])
  })
  it('names the treatment and length, and each person in a group', () => {
    expect(treatmentLine(booking())).toBe('Massage, 2 hours')
    expect(treatmentLine(booking({ booking_sessions: [{ position: 1, service_name_snapshot: 'Deep tissue', duration_minutes: 90 }] }))).toBe('Deep tissue, 90 min')
    expect(treatmentLine(booking({ booking_sessions: [1, 2].map(position => ({ position, service_name_snapshot: 'Massage', duration_minutes: 60 })) }))).toBe('Massage for 2 people, 1 hour each')
    expect(treatmentLine(booking({ booking_sessions: [{ position: 1, service_name_snapshot: 'Massage', duration_minutes: 60 }, { position: 2, service_name_snapshot: 'Massage', duration_minutes: 90 }] }))).toBe('Massage for 2 people, (1 hour + 90 min)')
  })
  it('says free cancellation only while it is still free', () => {
    expect(freeChangeLine({ open: true, ended: false, free_until: '2026-12-13T14:00:00Z' })).toBe('Free to cancel or move until Sun 13 Dec, 14:00.')
    expect(freeChangeLine({ open: true, ended: true, free_until: '2026-12-12T14:00:00Z' })).toBe('')
    expect(freeChangeLine(null)).toBe('')
  })
})

describe('the money', () => {
  it('asks for a transfer still due, with the bank details and the session day', () => {
    const lines = reminderMoney(booking(), bank).join('\n')
    expect(lines).toContain('💷 *To pay: £170.00 by bank transfer*')
    expect(lines).toContain('Sort code: 23-14-70')
    expect(lines).toContain('Reference: Sun 13 Dec')
    expect(lines).toContain('Have Wise? Pay here: https://wise.com/pay/me/vadims119')
  })
  it('thanks a paid client, and names a gift voucher that covered it all', () => {
    expect(reminderMoney(booking({ booking_payments: { method: 'bank_transfer', status: 'paid', amount_gbp: 170 } }), bank)).toEqual(['✅ Paid, thank you'])
    expect(reminderMoney(booking({ gift_covered_gbp: '170.00', booking_payments: { method: 'bank_transfer', status: 'paid', amount_gbp: 0 } }), bank)).toEqual(['🎁 Covered by your gift voucher'])
    expect(reminderMoney(booking({ gift_covered_gbp: '120.00', booking_payments: { method: 'bank_transfer', status: 'paid', amount_gbp: 50 } }), bank)).toEqual(['✅ Paid, thank you'])
  })
  it('reminds about cash, and does not ask again for a transfer being checked', () => {
    expect(reminderMoney(booking({ booking_payments: { method: 'cash', status: 'approved', amount_gbp: 170 } }), bank)).toEqual(['💷 *Cash at your appointment: £170.00*'])
    expect(reminderMoney(booking({ booking_payments: { method: 'bank_transfer', status: 'awaiting_verification', amount_gbp: 170 } }), bank)).toEqual(["💷 Bank transfer sent, I'm checking it"])
  })
  it('asks only for an extra still owed on a paid booking', () => {
    const lines = reminderMoney(booking({ balance_due_gbp: '30.00', booking_payments: { method: 'bank_transfer', status: 'paid', amount_gbp: 170 } }), bank)
    expect(lines[0]).toBe('💷 *Still to pay: £30.00 for the extra, by bank transfer*')
  })
  it('does not ask early for a later session paid after an earlier one', () => {
    expect(reminderMoney(booking({ pay_after_booking_id: 'x' }), bank, { date: '2026-12-12' })).toEqual(['💷 Nothing to pay yet: please pay after your Sat 12 Dec session'])
  })
  it('says nothing about money when there is no payment record or it was refunded', () => {
    expect(reminderMoney(booking({ booking_payments: null }), bank)).toEqual([])
    expect(reminderMoney(booking({ booking_payments: { method: 'bank_transfer', status: 'refunded', amount_gbp: 170 } }), bank)).toEqual([])
  })
})

describe('the whole reminder', () => {
  it("reads like Richard's", () => {
    const text = appointmentReminderText(booking(), { bank, terms: { open: true, ended: true }, origin: 'https://booking.vadmassage.com', now })
    expect(text).toBe([
      'Hi Richard! Just a friendly reminder of your massage today 😊',
      '',
      '📅 *Sun 13 Dec, 14:00–16:00*',
      '📍 97 Hurlingham Road, London SW6 3NL',
      '💆 Massage, 2 hours',
      '',
      '💷 *To pay: £170.00 by bank transfer*',
      'Name: Vadim Susarin',
      'Sort code: 23-14-70',
      'Account: 88871109',
      'Reference: Sun 13 Dec',
      'Have Wise? Pay here: https://wise.com/pay/me/vadims119',
      '',
      '🗓 Add it to your calendar: https://booking.vadmassage.com/calendar/6e6f28ee-8ed9-4a65-b128-e29546475528',
      '',
      'Any questions, just message me here. See you at 14:00!',
      '',
      'Warm wishes,',
      'Vadim',
    ].join('\n'))
  })
  it('works with no first name, no address and nothing to pay, for tomorrow', () => {
    const text = appointmentReminderText(booking({ date: '2026-12-14', clients: { first_name: ' ' }, address_snapshot: '', booking_payments: { method: 'bank_transfer', status: 'paid', amount_gbp: 170 } }), { origin: '', now })
    expect(text.startsWith('Hi! Just a friendly reminder of your massage tomorrow 😊')).toBe(true)
    expect(text).not.toContain('📍')
    expect(text).not.toContain('calendar')
    expect(text).not.toContain('Sort code')
    expect(text).toContain('See you tomorrow!')
  })
  it('never names private details', () => {
    const text = appointmentReminderText(booking({ client_note: 'bad knee', clients: { first_name: 'Richard', phone: '07700 900123', email: 'r@example.com' }, booking_reference: 'VDM-1' }), { bank, origin: '', now })
    for (const secret of ['bad knee', '07700', 'r@example.com', 'VDM-1']) expect(text).not.toContain(secret)
  })
})

describe('what was already sent', () => {
  it('finds the morning email and his own reminder since the last move', () => {
    const history = [
      { event_type: 'booking.reminder_shared', at: '2026-12-10T09:00:00Z', payload: { channel: 'whatsapp' } },
      { event_type: 'booking.rescheduled', at: '2026-12-11T09:00:00Z' },
      { event_type: 'booking.reminder', at: '2026-12-13T08:00:01Z', sent: [{ channel: 'email', status: 'sent' }] },
      { event_type: 'booking.reminder_shared', at: '2026-12-13T11:40:00Z', payload: { channel: 'copy' } },
    ]
    const sent = remindersSent(history)
    expect(sent).toEqual({ emailedAt: '2026-12-13T08:00:01Z', remindedAt: '2026-12-13T11:40:00Z', remindedBy: 'copy' })
    expect(alreadySentLines(sent, new Date('2026-12-13T12:00:00Z'))).toEqual(['Emailed automatically today at 08:00.', 'You copied a reminder today at 11:40.'])
    expect(remindersSent(history.slice(0, 2))).toEqual({ emailedAt: null, remindedAt: null, remindedBy: null })
  })
  it('does not count an email that failed', () => {
    expect(remindersSent([{ event_type: 'booking.reminder', at: '2026-12-13T08:00:00Z', sent: [{ channel: 'email', status: 'failed' }] }]).emailedAt).toBeNull()
  })
})

describe('audit: edge cases', () => {
  it('orders the record by time even when some times have fractions of a second', () => {
    const history = [
      { event_type: 'booking.reminder_shared', at: '2026-12-13T09:00:00.5+00:00', payload: { channel: 'whatsapp' } },
      { event_type: 'booking.rescheduled', at: '2026-12-13T09:00:00+00:00' },
    ]
    expect(remindersSent(history).remindedAt).toBe('2026-12-13T09:00:00.5+00:00')
    expect(remindersSent([...history].reverse()).remindedBy).toBe('whatsapp')
    expect(remindersSent([{ event_type: 'booking.rescheduled', at: '2026-12-13T09:00:01+00:00' }, history[0]]).remindedAt).toBeNull()
  })
  it('says today and tomorrow in London time across midnight in summer time', () => {
    // 23:30 UTC on 13 Jun 2026 is already 00:30 on 14 Jun in London (BST).
    const late = new Date('2026-06-13T23:30:00Z')
    expect(dayWord('2026-06-14', late)).toBe('today')
    expect(dayWord('2026-06-15', late)).toBe('tomorrow')
    expect(remindSoon(booking({ date: '2026-06-13', start_minutes: 1380 }), late)).toBe(false)
    expect(remindSoon(booking({ date: '2026-06-15', start_minutes: 600 }), late)).toBe(true)
  })
  it('reads the payment from a list as well as from a single record', () => {
    expect(reminderMoney(booking({ booking_payments: [{ method: 'cash', status: 'approved', amount_gbp: 90 }] }), bank)).toEqual(['💷 *Cash at your appointment: £90.00*'])
    const due = reminderMoney(booking({ booking_payments: [{ method: 'bank_transfer', status: 'awaiting_transfer', amount_gbp: 50, payment_reference: 'Sun 13 Dec' }], gift_covered_gbp: '120.00' }), bank).join('\n')
    expect(due).toContain('💷 *To pay: £50.00 by bank transfer*')
    expect(due).toContain('Reference: Sun 13 Dec')
  })
  it('leaves the bank details out when none are saved, and while a later session waits for an earlier one', () => {
    expect(reminderMoney(booking(), { configured: false })).toEqual(['💷 *To pay: £170.00 by bank transfer*'])
    expect(reminderMoney(booking({ pay_after_booking_id: 'x' }), bank, { date: '2026-12-12' }).join('\n')).not.toContain('Sort code')
  })
  it('does not offer a reminder for a session that has just started', () => {
    expect(reminderOffered(booking({ start_minutes: 690 }), now)).toBe(false)
    expect(reminderOffered(booking({ start_minutes: 691 }), now)).toBe(true)
  })
})

describe('choosing what goes in (Vadim: "just a simple reminder")', () => {
  it('leaves out the payment, address, free-cancellation time or calendar link when unticked, and keeps the rest', () => {
    const extra = { bank, terms: { open: true, ended: false, free_until: '2026-12-13T13:00:00Z' }, origin: 'https://booking.vadmassage.com', now }
    const simple = appointmentReminderText(booking(), { ...extra, parts: { payment: false, address: false, cancellation: false, calendar: false } })
    expect(simple).toBe([
      'Hi Richard! Just a friendly reminder of your massage today 😊',
      '',
      '📅 *Sun 13 Dec, 14:00–16:00*',
      '💆 Massage, 2 hours',
      '',
      'Any questions, just message me here. See you at 14:00!',
      '',
      'Warm wishes,',
      'Vadim',
    ].join('\n'))
    const noPay = appointmentReminderText(booking(), { ...extra, parts: { payment: false } })
    expect(noPay).not.toContain('£170')
    expect(noPay).not.toContain('Sort code')
    expect(noPay).toContain('📍 97 Hurlingham Road')
    expect(noPay).toContain('Free to cancel or move until')
    expect(noPay).toContain('calendar')
  })
  it('offers only the parts this booking has something to say for', () => {
    expect(reminderPartsAvailable(booking(), { bank, terms: { open: true, ended: true }, origin: '' })).toEqual({ payment: true, address: true, cancellation: false, calendar: false })
    expect(reminderPartsAvailable(booking({ address_snapshot: '', booking_payments: null }), { origin: 'https://x' })).toEqual({ payment: false, address: false, cancellation: false, calendar: true })
  })
  it('remembers the last choice on the device, and treats anything odd as ticked', () => {
    const data = {}
    const storage = { getItem: key => data[key] ?? null, setItem: (key, value) => { data[key] = value } }
    expect(savedParts(storage)).toEqual(ALL_PARTS)
    saveParts({ ...ALL_PARTS, payment: false }, storage)
    expect(savedParts(storage)).toEqual({ ...ALL_PARTS, payment: false })
    data['vad-admin-reminder-parts'] = '{"payment":"no","evil":false}'
    expect(savedParts(storage)).toEqual(ALL_PARTS)
    data['vad-admin-reminder-parts'] = 'not json'
    expect(savedParts(storage)).toEqual(ALL_PARTS)
  })
})
