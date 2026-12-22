import { dateLabel, money, time } from './calendarPresentation.js'

const REASONS = {
  health: 'Health note to check', outside: 'Outside your areas', no_postcode: 'No postcode to check', cash: 'Would like to pay cash',
  transfer_due: 'Waiting for their bank transfer', transfer_said: 'They say the transfer is made', confirmed: 'Confirmed automatically',
}
// A booking from before whose client has only now mentioned something is a note to look at, not a new booking.
export const newBookingTitle = row => (row.is_new === false ? 'Needs you' : row.needs_yes ? 'New booking request' : 'New booking')
export const newBookingReason = row => REASONS[row.reason] || ''
export const newBookingLine = row => `${dateLabel(row.date)} \u00b7 ${time(row.start_minutes)} \u00b7 ${money(row.total_gbp)}`
