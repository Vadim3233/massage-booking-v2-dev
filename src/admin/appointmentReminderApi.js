import { supabase } from '../lib/supabase.js'
import { bankFromSettings, chooseBank, paymentConfig } from '../client/booking/paymentConfig.js'
import { hasStarted } from './calendarPresentation.js'
import { activityApi } from './activityApi.js'

const fallbackBank = paymentConfig(import.meta.env)

// What the "Send reminder" message needs besides the booking itself. Each piece is let go if it cannot be read: the reminder is then written
// without it (no bank details, no free-cancellation line, nothing said about what was already sent), never blocked.
export function createAppointmentReminderApi(client, activity = activityApi) {
  const quiet = async (work, fallback) => { try { return await work() } catch { return fallback } }
  return {
    // The bank details the client's own booking page shows (as Share and the payment reminder use).
    bank: () => quiet(async () => {
      const { data, error } = await client.rpc('admin_bank_details')
      if (error) throw error
      return chooseBank(bankFromSettings(data), fallbackBank)
    }, fallbackBank),
    // Until when the client can cancel or move for free.
    terms: bookingId => quiet(async () => {
      const { data, error } = await client.rpc('admin_cancellation_terms', { p_booking_id: bookingId })
      if (error) throw error
      return data
    }, null),
    // The booking's History, to say what was already sent.
    history: bookingId => quiet(() => activity.booking(bookingId), []),
    // The earlier session a later one is paid after (several sessions, pay one at a time), while that session has not ended yet.
    payAfter: booking => quiet(async () => {
      if (!booking.pay_after_booking_id) return null
      const { data, error } = await client.from('bookings').select('date,start_minutes,treatment_duration_minutes,booking_status').eq('id', booking.pay_after_booking_id).maybeSingle()
      if (error) throw error
      if (!data || ['cancelled', 'no_show'].includes(data.booking_status)) return null
      return hasStarted({ date: data.date, start_minutes: data.start_minutes + data.treatment_duration_minutes }) ? null : data
    }, null),
    // A quiet History line: "Reminder · WhatsApp opened" (20270104100000_appointment_reminder.sql). Before that SQL is run, or if it fails,
    // nothing is said: the reminder itself has gone either way.
    record: (bookingId, channel) => quiet(async () => {
      const { error } = await client.rpc('admin_record_reminder', { p_booking_id: bookingId, p_channel: channel })
      if (error) throw error
      return true
    }, false),
  }
}
export const appointmentReminderApi = createAppointmentReminderApi(supabase)
