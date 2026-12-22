import { dateLabel, money, time } from './calendarPresentation.js'

const REASONS = {
  health: 'Health note to check', outside: 'Outside your areas', no_postcode: 'No postcode to check', cash: 'Would like to pay cash',
  transfer_due: 'Waiting for their bank transfer', transfer_said: 'They say the transfer is made', confirmed: 'Confirmed automatically',
}
export const newBookingTitle = row => (row.needs_yes ? 'New booking request' : 'New booking')
export const newBookingReason = row => REASONS[row.reason] || ''
export const newBookingLine = row => `${dateLabel(row.date)} \u00b7 ${time(row.start_minutes)} \u00b7 ${money(row.total_gbp)}`
