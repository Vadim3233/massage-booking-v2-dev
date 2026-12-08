import { useEffect, useState } from 'react'
import { cancelledText, movedText, previousTime } from './changeMessage.js'
import { tellClientApi } from './tellClientApi.js'

// Writes the "moved" or "cancelled" message for one booking, once what it needs has been read (bank details, the free-cancellation hours,
// and for a move the History; for a cancellation the gift voucher and the client's other sessions). `before` is the booking as it was just
// before a move made here: its time is the "was" line when History cannot be read.
export function useChangeMessage(booking, message, { api = tellClientApi, before = null, enabled = true } = {}) {
  const asked = `${booking.id}|${booking.updated_at}|${booking.booking_payments?.updated_at || ''}|${message}`
  const [made, setMade] = useState({ asked: '', text: '' })
  useEffect(() => {
    if (!enabled) return undefined
    let live = true
    async function make() {
      const [bank, freeHours] = await Promise.all([api.bank(), api.freeHours()])
      if (message === 'moved') {
        const [rows, payAfter] = await Promise.all([api.history(booking.id), api.payAfter(booking)])
        const fromHistory = previousTime(rows, booking)
        const fromBefore = before && (before.date !== booking.date || before.start_minutes !== booking.start_minutes) ? { date: before.date, start: before.start_minutes } : null
        // A late fee is said only when this move made it due (known only right after a move made here).
        const newFee = Boolean(before) && before.late_fee_status !== 'due'
        return movedText(booking, { bank, freeHours, was: fromHistory || fromBefore, newFee, payAfter })
      }
      const [voucher, others] = await Promise.all([api.voucher(booking.gift_voucher_id), api.others(booking)])
      return cancelledText(booking, { bank, freeHours, voucher, others })
    }
    make().then(text => { if (live) setMade({ asked, text }) }, () => { if (live) setMade({ asked, text: '' }) })
    return () => { live = false }
    // `asked` covers the booking's id, its and its payment's version, and the kind of message.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [asked, enabled, api])
  return enabled && made.asked === asked ? made.text : ''
}

