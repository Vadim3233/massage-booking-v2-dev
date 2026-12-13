import { useEffect, useRef, useState } from 'react'
import Icon from '../ui/icons.jsx'
import { acquireBodyScrollLock } from './dialogScrollLock.js'
import { clientName, dateLabel, time } from './calendarPresentation.js'
import { transferDue, whatsappShareLink } from './shareBooking.js'
import { REMINDER_PARTS, alreadySentLines, appointmentReminderText, reminderPartsAvailable, remindersSent, saveParts, savedParts } from './appointmentReminder.js'
import { appointmentReminderApi } from './appointmentReminderApi.js'

// "Send reminder": a sheet with the reminder written out, what the client was already sent (the automatic morning email, a reminder Vadim
// opened earlier), and WhatsApp client / Share… / Copy. Opened from the booking's share button and from "Remind" on today's and tomorrow's
// Agenda cards. Nothing is sent by itself; each way out leaves a quiet line in the booking's History.
export default function SendReminder({ booking, close, api = appointmentReminderApi }) {
  const ref = useRef(null)
  const [extra, setExtra] = useState(null)
  const [said, setSaid] = useState('')
  // What goes in: payment, address, free-cancellation time, calendar link. The last choice is remembered on this device.
  const [parts, setParts] = useState(() => savedParts())
  const choose = (key, on) => setParts(current => { const next = { ...current, [key]: on }; saveParts(next); return next })
  useEffect(() => {
    const opener = document.activeElement
    const dialog = ref.current
    dialog.showModal()
    const releaseScrollLock = acquireBodyScrollLock()
    return () => {
      if (dialog.open) dialog.close()
      releaseScrollLock()
      opener?.focus({ preventScroll: true })
    }
  }, [])
  useEffect(() => {
    let live = true
    Promise.all([transferDue(booking) ? api.bank() : null, api.terms(booking.id), api.payAfter(booking), api.history(booking.id)])
      .then(([bank, terms, payAfter, history]) => { if (live) setExtra({ bank, terms, payAfter, sent: remindersSent(history) }) })
    return () => { live = false }
  }, [api, booking])
  const text = extra ? appointmentReminderText(booking, { ...extra, parts }) : ''
  const available = extra ? reminderPartsAvailable(booking, extra) : {}
  const offered = REMINDER_PARTS.filter(part => available[part.key])
  const whatsapp = extra ? whatsappShareLink(booking, text) : null
  const sentLines = extra ? alreadySentLines(extra.sent) : []
  async function share() {
    setSaid('')
    try {
      if (navigator.share) { await navigator.share({ text }); api.record(booking.id, 'share'); close(); return }
      await navigator.clipboard.writeText(text)
      api.record(booking.id, 'copy')
      setSaid('Copied')
    } catch (failure) {
      if (failure?.name !== 'AbortError') setSaid('Could not share. Try again.')
    }
  }
  async function copy() {
    setSaid('')
    try { await navigator.clipboard.writeText(text); api.record(booking.id, 'copy'); setSaid('Copied') } catch { setSaid('Could not copy. Try again.') }
  }
  return <dialog ref={ref} className="admin-confirm admin-send-reminder" aria-labelledby="send-reminder-title" onCancel={event => { event.preventDefault(); event.stopPropagation(); close() }}>
    <h2 id="send-reminder-title">Remind {booking.clients?.first_name?.trim() || clientName(booking)}</h2>
    <div className="admin-confirm-summary"><strong>{clientName(booking)}</strong><span>{dateLabel(booking.date)} · {time(booking.start_minutes)}</span></div>
    {/* Cancelled (or otherwise no longer confirmed) while this was open, say from another device: nothing to remind about any more. */}
    {booking.booking_status !== 'confirmed' ? <><p role="status">This appointment is no longer confirmed, so there is nothing to remind about.</p>
      <div className="admin-payment-buttons"><button type="button" className="btn--quiet" onClick={close}>Close</button></div></>
      : !extra ? <p role="status">Getting the details…</p> : <>
      {sentLines.length > 0 && <ul className="admin-reminder-sent" aria-label="Already sent">{sentLines.map(line => <li key={line}><Icon name="check" size={15} />{line}</li>)}</ul>}
      {offered.length > 0 && <fieldset className="admin-reminder-parts"><legend>Include</legend>
        {offered.map(part => <label key={part.key}><input type="checkbox" checked={parts[part.key]} onChange={event => choose(part.key, event.target.checked)} />{part.label}</label>)}
      </fieldset>}
      <pre className="admin-share-preview">{text}</pre>
      <div className="admin-payment-buttons">
        {whatsapp && <a className="btn btn--primary" href={whatsapp} target="_blank" rel="noopener noreferrer" onClick={() => { api.record(booking.id, 'whatsapp'); close() }}><Icon name="chat" size={18} />WhatsApp client</a>}
        <button type="button" className="btn--tonal" onClick={share}><Icon name="share" size={18} />Share…</button>
        <button type="button" className="btn--tonal" onClick={copy}><Icon name="copy" size={18} />Copy</button>
        <button type="button" className="btn--quiet" onClick={close}>Close</button>
      </div>
      {!whatsapp && <p className="admin-detail-hint">No WhatsApp number saved for this client, so use Share or Copy.</p>}
    </>}
    {said && <p role="status">{said}</p>}
  </dialog>
}
