import { useEffect, useRef, useState } from 'react'
import { bookingState, clientName, dateLabel, label, money, time } from './calendarPresentation.js'
import { acquireBodyScrollLock } from './dialogScrollLock.js'
import { contactLinks } from './contactLinks.js'
import Icon from '../ui/icons.jsx'
import ClientNotesSection from './ClientNotesSection.jsx'
import ShareBooking from './ShareBooking.jsx'
import SendReminder from './SendReminder.jsx'

// How a booking was made, in words. A booking made by a client's own AI assistant (through the connector at /mcp) is 'ai_assistant'.
const SOURCE_NAMES = { web: 'Online booking', ai_assistant: "Client's AI assistant" }
export default function BookingDetails({ booking: b, close, payment, lifecycle, review, address, contact, openClient, returnFocus, history }) {
  const ref = useRef(null)
  const [reminding, setReminding] = useState(false)
  useEffect(() => {
    const dialog = ref.current
    const opener = returnFocus || document.activeElement
    dialog.showModal()
    const releaseScrollLock = acquireBodyScrollLock()
    return () => {
      if (dialog.open) dialog.close()
      releaseScrollLock()
      opener?.focus({ preventScroll: true })
    }
  }, [returnFocus])
  const stamp = value => value ? new Date(value).toLocaleString('en-GB', { timeZone: 'Europe/London' }) : 'Not recorded'
  const state = bookingState(b)
  const email = b.booking_email_snapshot || b.clients?.email
  return <dialog className="admin-details" ref={ref} onCancel={close} aria-labelledby="booking-title">
    <header className="admin-details-bar"><button onClick={close} aria-label="Close details"><span aria-hidden="true" className="close-x">×</span> Close</button><div className="admin-details-when"><div><strong>{dateLabel(b.date)}</strong><span>{time(b.start_minutes)}–{time(b.start_minutes + b.treatment_duration_minutes)}</span></div><ShareBooking key={`${b.id}|${b.updated_at}|${b.booking_payments?.updated_at || ''}`} booking={b} remind={() => setReminding(true)} /></div></header>
    <div className="admin-details-content">
      <section className="admin-details-client"><h2 id="booking-title">{openClient && b.clients?.id ? <button type="button" className="admin-client-name-link" aria-label={`${clientName(b)}, open client page`} onClick={() => openClient(b.clients.id)}>{clientName(b)} <span aria-hidden="true">›</span></button> : clientName(b)}</h2>
        <p className="admin-when">{dateLabel(b.date, { weekday: 'short', day: 'numeric', month: 'short' })} · {time(b.start_minutes)}–{time(b.start_minutes + b.treatment_duration_minutes)}</p>
        <p>{state.pills
          ? <span className="admin-status-pair">{state.pills.map(pill => <span key={pill.text} className={`chip chip--${pill.chip} admin-status`}>{pill.text}</span>)}</span>
          : <span className={`chip chip--${state.chip} admin-status ${state.tone}`}>{state.text}</span>}</p>
        <address className="admin-where">{b.address_snapshot}</address>
        <nav className="admin-contact-actions" aria-label="Quick contact">{contactLinks(b).map(link => <a key={link.key} href={link.href} {...(link.external ? { target: '_blank', rel: 'noopener noreferrer' } : {})}><Icon name={link.icon} />{link.label}</a>)}</nav></section>
      {payment && <section className="admin-next"><h3>Payment</h3>{payment}</section>}
      {lifecycle && <section className="admin-next"><h3>Appointment</h3>{lifecycle}</section>}
      {review}
      <section><h3>Contact</h3>{contact || <><p>{email ? <a href={`mailto:${email}`}>{email}</a> : 'Email not recorded'}</p><p>{b.clients?.phone ? <a href={`tel:${b.clients.phone}`}>{b.clients.phone}</a> : 'Phone not recorded'}</p></>}</section>
      <ClientNotesSection clientId={b.client_id} />
      <section><h3>Address</h3>{address || <><address>{b.address_snapshot}</address>{b.entry_instructions_snapshot && <p>{b.entry_instructions_snapshot}</p>}</>}</section>
      <section><h3>Sessions</h3><ol role="list" className="admin-session-list">{[...b.booking_sessions].sort((a, b) => a.position - b.position).map((s, index) => <li key={s.id}>
        <h4>{b.booking_sessions.length > 1 ? `Session ${index + 1}` : s.service_name_snapshot}{s.recipient_name && ` · ${s.recipient_name}`}</h4><p>{b.booking_sessions.length > 1 && `${s.service_name_snapshot} · `}{s.duration_minutes} minutes · {money(s.unit_price_gbp)}</p>
        {s.booking_session_preferences.length > 0 && <><h5>Preferences</h5><ul>{s.booking_session_preferences.map(p => <li key={p.preference_id}>{p.preference_category_snapshot}: {p.preference_label_snapshot}</li>)}</ul></>}
        {s.booking_session_enhancements.length > 0 && <><h5>Session enhancements</h5><ul>{s.booking_session_enhancements.map(e => <li key={e.id}>{e.enhancement_name_snapshot} × {e.quantity} · {money(e.unit_price_gbp)}</li>)}</ul></>}
      </li>)}</ol></section>
      <section><h3>Appointment enhancements</h3>{b.booking_enhancements.length ? <ul>{b.booking_enhancements.map(e => <li key={e.id}>{e.enhancement_name_snapshot} × {e.quantity} · {money(e.unit_price_gbp)}</li>)}</ul> : <p>None</p>}</section>
      <section><h3>Client note</h3><p>{b.client_note || 'None'}</p></section>
      <section><h3>Price breakdown</h3>{b.slot_offer_id && <p className="admin-detail-hint">Booked from your special-price offer: the price is all-in.</p>}{Number(b.gift_covered_gbp) > 0 && <p className="admin-detail-hint">A gift voucher paid {money(b.gift_covered_gbp)} of it{Number(b.booking_payments?.amount_gbp) > 0 ? `; ${money(b.booking_payments.amount_gbp)} is left to pay` : ', so there is nothing to pay'}. The voucher is in More › Gift vouchers.</p>}<dl className="admin-price-breakdown">{[['Treatments', b.service_subtotal_gbp], ['Extras', b.enhancements_total_gbp], ['Travel', b.travel_fee_gbp], ['Congestion', b.congestion_fee_gbp], ['Total', b.total_gbp]].map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{money(value)}</dd></div>)}</dl></section>
      <section><h3>Travel / area</h3><p>{b.service_area_name_snapshot || 'Area not recorded'}</p><p>Travel / buffer: {b.travel_buffer_minutes} minutes</p><p className="admin-detail-hint">Scheduling allowance, not measured travel time.</p></section>
      <section className="admin-metadata"><h3>More details</h3><dl>{[['Reference', b.booking_reference], ['Booking date', b.date], ['Duration', `${b.treatment_duration_minutes} minutes`], ['Source', SOURCE_NAMES[b.source_channel] || b.source_channel], ...(b.series_id ? [['Repeating', 'Part of a repeating booking']] : []), ['Created', stamp(b.created_at)], ['Updated', stamp(b.updated_at)], ['Client said transfer sent', stamp(b.booking_payments?.transfer_declared_at)], ['Verified', stamp(b.booking_payments?.verified_at)], ['Paid', stamp(b.booking_payments?.paid_at)]].map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl></section>
      {b.cancelled_at && <section className="admin-metadata"><h3>Cancellation</h3><p>Cancelled: {stamp(b.cancelled_at)}</p><p>Cancelled by: {label(b.cancelled_by_actor_type)}</p>{b.cancellation_initiated_by && <p>Requested by: {label(b.cancellation_initiated_by)}</p>}{b.cancellation_reason && <p>Reason: {b.cancellation_reason}</p>}</section>}
      {history}
    </div>
    {reminding && <SendReminder booking={b} close={() => setReminding(false)} />}
  </dialog>
}
