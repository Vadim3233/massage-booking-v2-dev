// What Vadim's own Claude can and cannot do (ADR-137), said the same way on the Allow page and in More › Talk to Claude.
export const ADMIN_CAN = [
  'See your diary, your free times, your income and who owes you',
  'Find a client, with their address and phone number for a booking',
  'Make, change and cancel bookings, and add a new client',
  'Take time off, open time again and change the hours of a day',
  'Make and stop special-price offers',
]
export const ADMIN_CANNOT = 'It cannot see health answers or private notes, mark anything as paid, or change your settings or password.'

// Takes back the sign-ins given to assistants (all, or all but one), so the next Connect starts from the beginning.
export async function takeBackSignIns(client, { except } = {}) {
  const { data, error } = await client.auth.oauth.listGrants()
  if (error) throw error
  for (const grant of (data || []).filter(item => item.client.id !== except)) {
    const { error: failure } = await client.auth.oauth.revokeGrant({ clientId: grant.client.id })
    if (failure) throw failure
  }
}

// Claude is out: the connection ends in the database, then the sign-ins go.
export async function endAssistants(client) {
  const { error } = await client.rpc('admin_disconnect_assistant')
  // Not there yet: the app is ahead of its database update, so there is no connection to end.
  if (error && error.code !== 'PGRST202') throw error
  await takeBackSignIns(client)
}
