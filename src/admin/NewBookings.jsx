import { useState } from 'react'
import { newBookingLine, newBookingReason, newBookingTitle } from './newBooking.js'
import { waitlistWhen } from './alertRank.js'

const SHOWN = 2

function Booking({ row, open, seen }) {
  return <li className="new-booking-card">
    <p className="admin-new-booking-kind">{newBookingTitle(row)}</p>
    <h2>{row.name || 'A client'}</h2>
    <p>{newBookingLine(row)}</p>
    {row.place && <p>{row.place}</p>}
    {newBookingReason(row) && <p className={row.needs_yes ? 'admin-new-booking-needs' : 'admin-new-booking-note'}>{newBookingReason(row)}</p>}
    <div className="admin-new-booking-buttons">
      <button type="button" className="is-open" aria-label={`Open the booking of ${row.name || 'a client'}`} onClick={() => open(row.id)}>Open booking</button>
      {!row.needs_yes && <button type="button" aria-label={`Seen the booking of ${row.name || 'a client'}`} onClick={() => seen(row.id)}>Seen it</button>}
    </div>
  </li>
}

// Someone waiting for a time (ADR-128). Nothing is booked: he contacts them from the Waitlist page, or says here that he has.
function Waiting({ row, openWaitlist, offered }) {
  const [busy, setBusy] = useState(false)
  return <li className="new-booking-card">
    <p className="admin-new-booking-kind">Waitlist: wants a time</p>
    <h2>{row.name}</h2>
    <p>{waitlistWhen(row)} · {row.minutes} min</p>
    <div className="admin-new-booking-buttons">
      <button type="button" className="is-open" aria-label={`Open the waitlist for ${row.name}`} onClick={openWaitlist}>Open waitlist</button>
      <button type="button" disabled={busy} aria-label={`Offered a time to ${row.name}`} onClick={() => { setBusy(true); offered(row.id).finally(() => setBusy(false)) }}>Offered a time</button>
    </div>
  </li>
}

// New client bookings and waitlist requests, above every calendar view, so opening the app is enough to see them (ADR-127). What needs him comes
// first and stays until it is dealt with; an ordinary booking goes once it is opened or "Seen it" is pressed.
export default function NewBookings({ rows, waiting = [], open, seen, openWaitlist, offered }) {
  const [all, setAll] = useState(false)
  const booking = row => <Booking key={row.id} row={row} open={open} seen={seen} />
  const cards = [...rows.filter(row => row.needs_yes).map(booking),
    ...waiting.map(row => <Waiting key={row.id} row={row} openWaitlist={openWaitlist} offered={offered} />),
    ...rows.filter(row => !row.needs_yes).map(booking)]
  if (!cards.length) return null
  // How many of the ones not on show are people waiting, so a waitlist request is never hidden without a word.
  const hiddenWaiting = Math.max(0, waiting.length - Math.max(0, SHOWN - rows.filter(row => row.needs_yes).length))
  return <section className="admin-new-bookings" aria-label="New for you">
    <ul role="list">{all ? cards : cards.slice(0, SHOWN)}</ul>
    {cards.length > SHOWN && <button type="button" className="btn--quiet btn--small" aria-expanded={all} onClick={() => setAll(value => !value)}>{all ? 'Show fewer' : `Show ${cards.length - SHOWN} more${hiddenWaiting ? ` (${hiddenWaiting} on the waitlist)` : ''}`}</button>}
  </section>
}
