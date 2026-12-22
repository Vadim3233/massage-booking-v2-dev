import { useState } from 'react'
import { newBookingLine, newBookingReason, newBookingTitle } from './newBooking.js'

const SHOWN = 2

// New client bookings, above every calendar view, so opening the app is enough to see them (ADR-127). What needs a yes comes first and stays until
// it is decided on the booking; an ordinary one goes once it is opened or "Seen it" is pressed.
export default function NewBookings({ rows, open, seen }) {
  const [all, setAll] = useState(false)
  if (!rows.length) return null
  const list = all ? rows : rows.slice(0, SHOWN)
  return <section className="admin-new-bookings" aria-label="New bookings">
    <ul role="list">{list.map(row => <li key={row.id} className="new-booking-card">
      <p className="admin-new-booking-kind">{newBookingTitle(row)}</p>
      <h2>{row.name || 'A client'}</h2>
      <p>{newBookingLine(row)}</p>
      {row.place && <p>{row.place}</p>}
      {newBookingReason(row) && <p className={row.needs_yes ? 'admin-new-booking-needs' : 'admin-new-booking-note'}>{newBookingReason(row)}</p>}
      <div className="admin-new-booking-buttons">
        <button type="button" className="is-open" aria-label={`Open the booking of ${row.name || 'a client'}`} onClick={() => open(row.id)}>Open booking</button>
        {!row.needs_yes && <button type="button" aria-label={`Seen the booking of ${row.name || 'a client'}`} onClick={() => seen(row.id)}>Seen it</button>}
      </div>
    </li>)}</ul>
    {rows.length > SHOWN && <button type="button" className="btn--quiet btn--small" aria-expanded={all} onClick={() => setAll(value => !value)}>{all ? 'Show fewer' : `Show ${rows.length - SHOWN} more new ${rows.length - SHOWN === 1 ? 'booking' : 'bookings'}`}</button>}
  </section>
}
