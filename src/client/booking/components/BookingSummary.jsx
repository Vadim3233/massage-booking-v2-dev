import { dateLabel, money, timeLabel } from '../bookingDraft.js'
import { EMAIL_SENDER } from '../../emailSender.js'
import { paymentStatus } from '../paymentPresentation.js'
import { CopyValue } from './BankDetails.jsx'
import { PriceSummary } from './ReviewStep.jsx'
import { healthLine } from '../healthCheck.js'
import { bookingSentence, treatmentNoun } from '../../../booking/bookingWords.js'

// `emailHint` adds, under the address, where my emails come from and where to look for one that has not come. The payment step leaves it out: no email has gone yet.
// `healthAction` goes under the health line: on the booking page, the button that deletes the answers.
export default function BookingSummary({ booking, paymentLabel, quote, emailHint, healthAction }) {
  const endMinutes = booking.start_minutes + booking.treatment_duration_minutes
  // The price with its parts, when something besides the treatments is in it (extras, travel) and the choices that made it are still to hand.
  const parts = quote && Math.abs(Number(quote.total_gbp) - Number(booking.total_gbp)) < 0.005
    && ['enhancements_total_gbp', 'travel_fee_gbp', 'congestion_fee_gbp'].some((key) => Number(quote[key]) > 0)
  return <section className="panel ticket ticket--summary" aria-label="Appointment summary">
    <dl className="prices bank-list"><CopyValue label="Booking reference" value={booking.booking_reference} /></dl>
    <p className="summary-when">{dateLabel(booking.date)} · {timeLabel(booking.start_minutes)}–{timeLabel(endMinutes)} (London time)</p>
    {/* Who, how long and the price, in the words the booking screens used. */}
    <p className="summary-sentence"><strong>{bookingSentence([...booking.booking_sessions].sort((a, b) => a.position - b.position).map((session) => session.duration_minutes), booking.total_gbp, treatmentNoun(booking.booking_sessions[0]?.service_name_snapshot))}</strong></p>
    <p className="summary-line">{booking.address_snapshot}</p>
    <p className="summary-line">Confirmation email: <strong>{booking.booking_email_snapshot || 'Please contact Vadim to confirm your email'}</strong></p>
    {/* A new sender's first email can land in spam, and one "Not spam" teaches the inbox. */}
    {emailHint && booking.booking_email_snapshot && <p className="summary-hint">My emails come from <strong>{EMAIL_SENDER}</strong>. Can't find one? Look in your spam folder and press “Not spam”.</p>}
    <ol className="summary-sessions">{booking.booking_sessions.map((session) => <li key={session.position}>{session.service_name_snapshot} · {session.duration_minutes} minutes{session.recipient_name ? ` · ${session.recipient_name}` : ''}</li>)}</ol>
    {/* Extra time added on the day (the client stayed longer): a line each, with what it cost. */}
    {booking.booking_extensions?.length > 0 && <ul className="summary-sessions summary-extra">{booking.booking_extensions.map((extra) => <li key={extra.id}>Extra time · {extra.minutes} minutes{extra.recipient_name && booking.booking_sessions.length > 1 ? ` · ${extra.recipient_name}` : ''} · {Number(extra.price_gbp) > 0 ? money(extra.price_gbp) : 'no charge'}</li>)}</ul>}
    {parts ? <PriceSummary quote={quote} /> : <p className="summary-total">Total: <strong className="figure">{money(booking.total_gbp)}</strong></p>}
    {Number(booking.gift_covered_gbp) > 0 && <p className="summary-line">Gift voucher{booking.gift_from ? ` from ${booking.gift_from}` : ''}: <strong>−{money(booking.gift_covered_gbp)}</strong>, to pay: <strong>{money(booking.booking_payments?.amount_gbp ?? 0)}</strong></p>}
    <p className="summary-line">Payment: {paymentLabel || paymentStatus(booking)}</p>
    {healthLine(booking.health) && <p className="summary-line">{healthLine(booking.health)}</p>}
    {healthAction}
  </section>
}
