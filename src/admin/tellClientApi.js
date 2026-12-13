import { supabase } from '../lib/supabase.js'
import { bankFromSettings, chooseBank, paymentConfig } from '../client/booking/paymentConfig.js'
import { rulesFromRow } from '../client/bookingRules.js'
import { hasStarted, today } from './calendarPresentation.js'
import { activityApi } from './activityApi.js'

const fallbackBank = paymentConfig(import.meta.env)

// What the "Tell <name>" message needs besides the booking itself. Each piece is let go if it cannot be read: the message is then written
// without it (no bank details, no "was" line, the voucher or other sessions not mentioned), never blocked.
export function createTellClientApi(client, activity = activityApi) {
  const quiet = async (work, fallback) => { try { return await work() } catch { return fallback } }
  return {
    // The bank details the client's own booking page shows (as Share and the payment reminder use).
    bank: () => quiet(async () => {
      const { data, error } = await client.rpc('admin_bank_details')
      if (error) throw error
      return chooseBank(bankFromSettings(data), fallbackBank)
    }, fallbackBank),
    // How many hours before a session it can be changed for free (Booking rules), for "As it was within 24 hours…".
    freeHours: () => quiet(async () => {
      const { data, error } = await client.rpc('get_booking_rules')
      if (error) throw error
      return rulesFromRow(data).freeHours
    }, 24),
    // The booking's History, oldest first, to find the time the client knew before a move.
    history: bookingId => quiet(() => activity.booking(bookingId), []),
    // The gift voucher that paid for a cancelled booking: given back, or used up by a late cancellation.
    voucher: voucherId => quiet(async () => {
      if (!voucherId) return null
      const { data, error } = await client.from('gift_vouchers').select('status,expires_at,booking_id').eq('id', voucherId).maybeSingle()
      if (error) throw error
      return data
    }, null),
    // The client's other confirmed sessions still to come (requests not yet confirmed are left out), so a cancellation message can say
    // they are still on. The message names 3 and counts the rest.
    others: (booking) => quiet(async () => {
      const clientId = booking.client_id || booking.clients?.id
      if (!clientId) return []
      const { data, error } = await client.from('bookings').select('id,date,start_minutes')
        .eq('client_id', clientId).neq('id', booking.id).gte('date', today())
        .in('booking_status', ['confirmed', 'awaiting_payment_verification'])
        .order('date').order('start_minutes').limit(21)
      if (error) throw error
      return (data || []).filter(row => !hasStarted(row)).slice(0, 20)
    }, []),
    // The earlier session a later one is paid after (several sessions, pay one at a time), while that session has not ended yet.
    payAfter: booking => quiet(async () => {
      if (!booking.pay_after_booking_id) return null
      const { data, error } = await client.from('bookings').select('date,start_minutes,treatment_duration_minutes,booking_status').eq('id', booking.pay_after_booking_id).maybeSingle()
      if (error) throw error
      if (!data || ['cancelled', 'no_show'].includes(data.booking_status)) return null
      return hasStarted({ date: data.date, start_minutes: data.start_minutes + data.treatment_duration_minutes }) ? null : data
    }, null),
    // A quiet History line: "Cancellation message · WhatsApp opened" (20270102100000_client_change_message.sql). Before that SQL is run,
    // or if it fails, nothing is said: the message itself has gone either way.
    record: (bookingId, message, channel) => quiet(async () => {
      const { error } = await client.rpc('admin_record_client_message', { p_booking_id: bookingId, p_message: message, p_channel: channel })
      if (error) throw error
      return true
    }, false),
  }
}
export const tellClientApi = createTellClientApi(supabase)
