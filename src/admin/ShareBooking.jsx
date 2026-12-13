import { useEffect, useRef, useState } from 'react'
import { supabase } from '../lib/supabase.js'
import Icon from '../ui/icons.jsx'
import { bankFromSettings, chooseBank, paymentConfig } from '../client/booking/paymentConfig.js'
import { canShare, shareText, transferDue, whatsappShareLink } from './shareBooking.js'
import { shareMessageApi } from './shareMessageApi.js'
import { canTellCancelled, movedLately } from './changeMessage.js'
import { SendButtons } from './TellClient.jsx'
import { useChangeMessage } from './useChangeMessage.js'
import { tellClientApi } from './tellClientApi.js'
import { reminderOffered } from './appointmentReminder.js'

const fallbackBank = paymentConfig(import.meta.env)

// The share button at the top of the booking sheet: WhatsApp the client the booking's details, or share them anywhere (on a computer, copy them). The
// message is made in one place (Copy puts the same text on the clipboard) (shareBooking.js); nothing is ever sent by itself, and it can still be changed in WhatsApp before sending.
export default function ShareBooking({ booking, wordingApi = shareMessageApi, remind, tellApi = tellClientApi }) {
  const [open, setOpen] = useState(false)
  // "Send the new time…" (a booking that was moved and is still to come), or the cancellation message (a cancelled booking): the same messages
  // as the card that follows a move or a cancellation (TellClient.jsx).
  const cancelled = booking.booking_status === 'cancelled'
  const tellCancelled = canTellCancelled(booking)
  const [change, setChange] = useState(null)
  const [moved, setMoved] = useState(false)
  useEffect(() => {
    if (!open || cancelled) return undefined
    let live = true
    tellApi.history(booking.id).then(rows => { if (live) setMoved(movedLately(rows, booking)) }, () => {})
    return () => { live = false }
  }, [open, cancelled, booking, tellApi])
  const changeMessage = cancelled ? (tellCancelled ? 'cancelled' : null) : change
  // Switching between the booking details and the new-time message replaces the menu's buttons: focus goes to the first one of the new view,
  // so the keyboard (and Escape) stays in the menu.
  const menu = useRef(null)
  useEffect(() => {
    if (!open || !wrap.current?.contains(document.activeElement) && document.activeElement !== document.body) return
    menu.current?.querySelector('a, button')?.focus()
  }, [open, change, changeMessage])
  const changeText = useChangeMessage(booking, changeMessage || 'moved', { api: tellApi, enabled: open && Boolean(changeMessage) })
  const [bank, setBank] = useState(null)
  const [wording, setWording] = useState(null)
  const [terms, setTerms] = useState(undefined)
  // Until when the client can cancel or move for free (left out of the message if it cannot be read).
  useEffect(() => {
    if (!open || cancelled || terms !== undefined) return undefined
    let live = true
    supabase.rpc('admin_cancellation_terms', { p_booking_id: booking.id }).then(({ data, error }) => { if (live) setTerms(error ? null : data) }, () => { if (live) setTerms(null) })
    return () => { live = false }
  }, [open, cancelled, terms, booking.id])
  // The Admin's own wording (Settings › Share message), or the standard one when there is none or it cannot be read.
  useEffect(() => {
    if (!open || cancelled || wording !== null) return undefined
    let live = true
    wordingApi.get().then(text => { if (live) setWording(text) }, () => { if (live) setWording('') })
    return () => { live = false }
  }, [open, cancelled, wording, wordingApi])
  const [said, setSaid] = useState('')
  const wrap = useRef(null)
  const button = useRef(null)
  // The bank details are only needed when a transfer is still due; they are the ones the client's own booking page shows, read with the Admin's own
  // reader (get_bank_details answers only someone with a client record, which the Admin may not have).
  useEffect(() => {
    if (!open || cancelled || bank || !transferDue(booking)) return undefined
    let live = true
    supabase.rpc('admin_bank_details').then(({ data }) => { if (live) setBank(chooseBank(bankFromSettings(data), fallbackBank)) }, () => { if (live) setBank(fallbackBank) })
    return () => { live = false }
  }, [open, cancelled, bank, booking])
  // A press outside, or Escape, closes the choices.
  useEffect(() => {
    if (!open) return undefined
    const away = event => { if (!wrap.current?.contains(event.target)) setOpen(false) }
    const escape = event => { if (event.key === 'Escape') { event.stopPropagation(); setOpen(false) } }
    document.addEventListener('pointerdown', away)
    wrap.current?.addEventListener('keydown', escape)
    const node = wrap.current
    return () => { document.removeEventListener('pointerdown', away); node?.removeEventListener('keydown', escape) }
  }, [open])
  if (cancelled && !tellCancelled) return null
  const waiting = open && ((transferDue(booking) && !bank) || wording === null || terms === undefined)
  const text = shareText(booking, bank, wording || undefined, terms)
  const whatsapp = whatsappShareLink(booking, text)
  async function share() {
    setSaid('')
    try {
      if (navigator.share) { await navigator.share({ text }); setOpen(false); return }
      await navigator.clipboard.writeText(text)
      setSaid('Copied')
    } catch (failure) {
      if (failure?.name !== 'AbortError') setSaid('Could not share. Try again.')
    }
  }
  // Copy is always there too, for pasting the details anywhere.
  async function copy() {
    setSaid('')
    try { await navigator.clipboard.writeText(text); setSaid('Copied') } catch { setSaid('Could not copy. Try again.') }
  }
  return <div className="admin-share" ref={wrap}>
    <button type="button" ref={button} className="admin-share-button" aria-label={cancelled ? 'Tell the client it is cancelled' : 'Share booking details'} aria-expanded={open} onClick={() => { setSaid(''); setChange(null); setMoved(false); setOpen(value => !value) }}><Icon name="share" size={20} /></button>
    {open && changeMessage && <div className="admin-share-menu" ref={menu}>
      <p>{changeMessage === 'moved' ? 'The new time' : 'Cancellation message'}</p>
      {changeText ? <SendButtons booking={booking} message={changeMessage} text={changeText} api={tellApi} compact onSent={channel => { if (channel === 'whatsapp') setOpen(false) }} /> : <p role="status">Writing the message…</p>}
      {!cancelled && <button type="button" onClick={() => setChange(null)}><Icon name="left" size={18} />Back</button>}
    </div>}
    {open && !changeMessage && canShare(booking) && <div className="admin-share-menu" ref={menu}>
      {/* A friendly reminder of an appointment still to come (SendReminder), first, as it is what is wanted most before a session. The share
          button takes the focus first, as this menu is gone once the reminder opens, so focus comes back to it when the reminder closes. */}
      {remind && reminderOffered(booking) && <button type="button" onClick={() => { button.current?.focus(); setOpen(false); remind() }}><Icon name="bell" size={18} />Send reminder</button>}
      {waiting ? <p role="status">Getting the details…</p> : <>
        {whatsapp && <a href={whatsapp} target="_blank" rel="noopener noreferrer" onClick={() => setOpen(false)}><Icon name="chat" size={18} />WhatsApp client</a>}
        <button type="button" onClick={share}><Icon name="share" size={18} />Share…</button>
        <button type="button" onClick={copy}><Icon name="copy" size={18} />Copy</button>
        {moved && <button type="button" onClick={() => { setSaid(''); setChange('moved') }}><Icon name="move" size={18} />Send the new time…</button>}
      </>}
      {said && <p role="status">{said}</p>}
    </div>}
  </div>
}
