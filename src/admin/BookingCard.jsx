import { useState } from 'react'
import Icon from '../ui/icons.jsx'
import { ActionDialog } from './BookingActions.jsx'
import { DONE, lifecycleActions, lifecycleApi } from './bookingLifecycleApi.js'
import { toast } from '../ui/toast.js'
import { bookingEnd, bookingState, canNavigateTo, clientName, extrasList, hasStarted, money, time, today, treatmentName } from './calendarPresentation.js'
import { paymentActions, paymentReviewApi } from './paymentReviewApi.js'
import { shortWhere } from '../lib/address.js'
import { cancelledNote, moneyToSort } from './cancelledBookings.js'
import { directionsLink } from './contactLinks.js'
import { peopleShort } from '../booking/bookingWords.js'
import ExtendDialog from './ExtendDialog.jsx'
import { bookingPayReference } from '../lib/payReference.js'
import { canExtend, extraBadge } from './extendApi.js'
import { remindSoon } from './appointmentReminder.js'
import SendReminder from './SendReminder.jsx'

// One appointment as a card, as wide as the screen allows. Its time is at the top of the card, so a list of cards needs no column of times
// beside it: when the treatment starts and ends, then how long it is. Tapping the card opens the details. An appointment still to come also
// has a Directions button beside its status, so the way there is one tap from the list. The two are separate controls, never one inside
// the other. `tag` is the small "Now" or "Next" the Agenda puts on the appointment that is under way or coming up. A cancelled booking that
// still has a refund to send or a late fee to collect says so in its status, in the colour of things that need the Admin, though the card
// itself stays grey: it is cancelled, and the money is what is left to do. A cancelled card also says who cancelled it and when, after its
// status (on the next line when the status is long), so a late cancellation shows without opening the booking.
// `changed` is how the list is read again after a refund is recorded from the card; without it, the card offers no Record refund.
// Extras the client added (a heated table cover, hot stones) get a line of their own under the treatment, so they are seen without opening the booking;
// a cancelled card leaves them out. A booking with none is no taller than before.
// Cash agreed for the appointment is not income until it is received: once the appointment has started, the card offers Cash received
// (the same action as Mark payment received on the booking), after a question, so it is one tap from the list. A confirmed booking whose
// bank transfer is still to come ("Confirm, pay later") offers Mark paid the same way once the appointment is over (before that, the booking has it).
// `isNew`: a client booking that has not been seen or decided yet (ADR-127) says "New" beside its time.
// `remind` (the Agenda only): today's and tomorrow's confirmed appointments still to come get a small "Remind" beside Directions, opening the
// ready-written WhatsApp reminder (SendReminder) without opening the booking.
export default function BookingCard({ booking, open, now, tag, isNew, changed, remind }) {
  const [reminding, setReminding] = useState(false)
  const [refunding, setRefunding] = useState(false)
  const refundable = Boolean(changed) && lifecycleActions(booking).includes('refund')
  const [receiving, setReceiving] = useState(false)
  const cashDue = Boolean(changed) && paymentActions(booking).includes('receive') && hasStarted(booking, now)
  const cashAmount = money(booking.booking_payments?.amount_gbp ?? booking.total_gbp)
  async function receiveCash() {
    const action = cashDue ? 'receive' : 'receiveBank'
    const question = cashDue ? `Mark ${cashAmount} cash received from ${clientName(booking)}?` : `Has ${cashAmount} from ${clientName(booking)} reached your bank? Look for the reference ${bookingPayReference(booking)}.`
    if (receiving || !window.confirm(question)) return
    setReceiving(true)
    try { await paymentReviewApi.act(action, booking, crypto.randomUUID()); toast(`${cashDue ? 'Cash received' : 'Paid'} · ${clientName(booking)}`) } catch (failure) { toast(failure.message) }
    setReceiving(false)
    await changed()
  }
  async function refunded(text, isError = false) {
    setRefunding(false)
    if (!isError) toast(`${DONE.refund} · ${clientName(booking)}`)
    else toast(text)
    await changed()
  }
  const state = bookingState(booking)
  const owed = moneyToSort(booking)
  const cancelled = cancelledNote(booking)
  // Once a session has started he is there, so today's card offers Extra time in place of Directions.
  const extendCandidate = Boolean(changed) && booking.date === today() && canExtend(booking, now || new Date())
  const directions = canNavigateTo(booking, now) && !extendCandidate ? directionsLink(booking) : null
  // Before the appointment ends the foot of the card holds Directions, so Mark paid is then on the booking itself.
  const transferDue = Boolean(changed) && !(canNavigateTo(booking, now) && directionsLink(booking)) && paymentActions(booking).includes('receiveBank')
  // The client stayed longer: on today's card, once the session has started. While it is still running it takes the place of Cash received
  // (cash is usually taken at the end); once it is over, Cash received comes back and Extra time stays on the booking itself.
  const [extending, setExtending] = useState(false)
  const extendable = extendCandidate && !refundable && !transferDue && (!cashDue || canNavigateTo(booking, now))
  const cashShown = cashDue && !extendable
  const extra = extraBadge(booking)
  async function extended(text, isError = false) {
    setExtending(false)
    toast(isError ? text : `Extra time added · ${clientName(booking)}`)
    await changed()
  }
  const remindable = Boolean(remind) && remindSoon(booking, now || new Date()) && !refundable && !cashShown && !transferDue && !extendable
  const where = shortWhere(booking.address_snapshot)
  const extras = booking.booking_status === 'cancelled' ? [] : extrasList(booking)
  return <div className={`admin-card-wrap ${directions ? 'has-directions' : ''} ${refundable || cashShown || transferDue || extendable ? 'has-card-action' : ''} ${remindable ? 'has-remind' : ''}`}>
    <button className={`admin-card ${booking.booking_status === 'cancelled' ? 'cancelled' : ''}`} data-chip={state.chip} data-variant={state.variant} onClick={open}>
      <span className="admin-card-when">
        <span className="admin-card-times">{time(booking.start_minutes)}<span aria-hidden="true"> – </span><span className="admin-sr-only"> to </span>{time(bookingEnd(booking))}</span>
        {isNew && <em className="admin-new-tag">New</em>}
        {tag && <em className="admin-next-tag">{tag}</em>}
        {/* How many people and how long each ("1 person · 120 min", "3 people · 3 × 60 min"), so a group can never be mistaken for one long session. */}
        <span className="admin-card-length">{booking.booking_sessions?.length ? peopleShort([...booking.booking_sessions].sort((a, b) => a.position - b.position).map(session => session.duration_minutes)) : `${booking.treatment_duration_minutes} min`}{extra && <span className="admin-card-extra"> {extra}</span>}</span>
      </span>
      <span className="admin-card-heading"><strong>{clientName(booking)}</strong><span className="admin-card-price">{money(booking.total_gbp)}</span></span>
      <span className="admin-card-meta">
        <span className="admin-card-treatment">{treatmentName(booking)}</span>
        {booking.source_channel === 'ai_assistant' && <><span aria-hidden="true">·</span><span className="admin-card-via">via AI</span></>}
        {booking.slot_offer_id && <><span aria-hidden="true">·</span><span className="admin-card-offer">Special price</span></>}
        {booking.health_check === 'note' && booking.booking_status !== 'cancelled' && <><span aria-hidden="true">·</span><span className="admin-card-health">Health note</span></>}
        {booking.gift_voucher_id && <><span aria-hidden="true">·</span><span className="admin-card-offer">Gift voucher</span></>}
        {where && <><span aria-hidden="true">·</span><span className="admin-card-postcode">{where}</span></>}
      </span>
      {extras.length > 0 && <span className="admin-card-extras"><Icon name="plus" size={14} /><span><span className="admin-sr-only">Extras: </span>{extras.join(' · ')}</span></span>}
      <span className="admin-card-foot">
        {state.pills && !owed
          ? <span className="admin-status-pair">{state.pills.map(pill => <span key={pill.text} className={`chip chip--${pill.chip} admin-status`}>{pill.text}</span>)}</span>
          : <span className={`chip chip--${owed ? 'needs' : state.chip} admin-status ${state.tone}`}>{owed ? `${state.text} · ${owed}` : state.text}</span>}
        {cancelled && <span className="admin-card-cancelled-when">{cancelled}</span>}
      </span>
    </button>
    {refundable && <button type="button" className="admin-card-refund" aria-label={`Record refund sent to ${clientName(booking)}`} onClick={() => setRefunding(true)}><Icon name="check" size={15} />Record refund</button>}
    {cashShown && <button type="button" className="admin-card-refund admin-card-cash" disabled={receiving} aria-label={`Mark ${cashAmount} cash received from ${clientName(booking)}`} onClick={receiveCash}><Icon name="check" size={15} />Cash received</button>}
    {transferDue && <button type="button" className="admin-card-refund admin-card-cash" disabled={receiving} aria-label={`Mark ${cashAmount} from ${clientName(booking)} paid`} onClick={receiveCash}><Icon name="check" size={15} />Mark paid</button>}
    {extendable && <button type="button" className="admin-card-refund admin-card-extend" aria-label={`Add extra time for ${clientName(booking)}`} onClick={() => setExtending(true)}><Icon name="plus" size={15} />Extra time</button>}
    {extending && <ExtendDialog booking={booking} close={() => setExtending(false)} done={extended} />}
    {refunding && <ActionDialog kind="refund" booking={booking} api={lifecycleApi} close={() => setRefunding(false)} done={refunded} />}
    {remindable && <button type="button" className="admin-card-remind" aria-label={`Send ${clientName(booking)} a reminder`} onClick={() => setReminding(true)}><Icon name="bell" size={15} />Remind</button>}
    {reminding && <SendReminder booking={booking} close={() => setReminding(false)} />}
    {directions && <a className="admin-card-directions" href={directions.href} target="_blank" rel="noopener noreferrer" aria-label={`Directions to ${clientName(booking)}`}><Icon name="pin" size={15} />Directions</a>}
  </div>
}
