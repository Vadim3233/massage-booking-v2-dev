import { supabase } from '../lib/supabase.js'
import { createAdminGate } from './adminGate.js'

// Reading a booking's health check, and "Fine to go ahead" (20270106100000_health_check.sql). The words are in healthNote.js.
export function createHealthApi(client) {
  const authorized = createAdminGate(client, { signedOut: 'Admin sign-in required.', denied: 'Admin access required.' })
  return {
    // Nothing at all while the database does not have the health check yet.
    async read(id) {
      await authorized()
      const { data, error } = await client.rpc('admin_booking_health', { p_booking_id: id })
      if (error?.code === 'PGRST202') return null
      if (error) throw new Error('Could not load the health check. Please retry.')
      return data
    },
    // For a client's profile (ADR-128): on how many bookings something is saved, and when it was last deleted. Null while the database does not have it.
    async forClient(id) {
      await authorized()
      const { data, error } = await client.rpc('admin_client_health', { p_client_id: id })
      if (error?.code === 'PGRST202') return null
      if (error) throw new Error('Could not check the health answers. Please try again.')
      return data
    },
    async deleteForClient(id) {
      await authorized()
      const { data, error } = await client.rpc('admin_delete_client_health', { p_client_id: id })
      if (error) throw new Error('Could not delete the health answers. Nothing was changed. Please try again.')
      return data
    },
    async ok(booking, note = '') {
      await authorized()
      const { error } = await client.rpc('admin_health_ok', { p_booking_id: booking.id, p_booking_updated_at: booking.updated_at, p_note: note.trim() || null })
      if (!error) return
      const conflict = ['PT409', '40001'].includes(error.code)
      const failure = new Error(conflict ? 'This booking changed before you could finish, so it has been reloaded. Please check it and try again.' : 'Could not save that. Refresh the booking and try again.')
      failure.conflict = conflict
      throw failure
    },
  }
}
export const healthApi = createHealthApi(supabase)
