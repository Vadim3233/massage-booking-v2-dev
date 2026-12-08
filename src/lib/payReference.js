// The bank transfer reference is the day of the session, e.g. "Sat 12 Dec" (ADR-121): clients did not type the long booking reference, and a day
// tells Vadim at once which session a payment is for. The database gives every booking payment the same reference and moves it with the booking
// (20270101100000_session_day_payment_reference.sql); this works it out from the date too, so every screen and message agrees with it even
// before that SQL is run. Extra time is paid with the same day. Every reference here fits a UK bank's 18 characters.
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

function parts(date) {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(date || ''))
  if (!match) return null
  const [year, month, day] = match.slice(1).map(Number)
  return { weekday: DAYS[new Date(Date.UTC(year, month - 1, day)).getUTCDay()], day, month: MONTHS[month - 1] }
}
// "12 Dec"
const shortDate = date => { const p = parts(date); return p ? `${p.day} ${p.month}` : '' }
// "Sat 12 Dec" for a 'YYYY-MM-DD' date ('' when there is none).
export function sessionPayReference(date) {
  const p = parts(date)
  return p ? `${p.weekday} ${p.day} ${p.month}` : ''
}

const paymentOf = booking => Array.isArray(booking?.booking_payments) ? booking.booking_payments[0] : booking?.booking_payments
// The reference to pay a booking with: its day, or what is saved when the booking has no date.
export const bookingPayReference = booking =>
  sessionPayReference(booking?.date) || paymentOf(booking)?.payment_reference || booking?.booking_reference || ''

// One transfer for several sessions: "12 Dec + 19 Dec" for two days, "28 Nov to 26 Dec" for three or more, and the day itself when they are all on one day.
export function combinedPayReference(bookings) {
  const list = bookings.filter(Boolean)
  const days = [...new Set(list.map(booking => booking.date).filter(Boolean))].sort()
  if (days.length <= 1) return list.length ? bookingPayReference(list[0]) : ''
  if (days.length === 2) return `${shortDate(days[0])} + ${shortDate(days[1])}`
  return `${shortDate(days[0])} to ${shortDate(days[days.length - 1])}`
}
