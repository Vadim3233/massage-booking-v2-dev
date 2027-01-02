// What Vadim's own Claude can and cannot do (ADR-137), said the same way on the Allow page and in More › Talk to Claude.
export const ADMIN_CAN = [
  'See your diary, your free times, your income and who owes you',
  'Find a client, with their address and phone number for a booking',
  'Make, change and cancel bookings, and add a new client',
  'Take time off, open time again and change the hours of a day',
  'Make and stop special-price offers',
]
export const ADMIN_CANNOT = 'It cannot see health answers or private notes, mark anything as paid, or change your settings or password.'

// Ends the connection in the database at once, then takes back the sign-ins given to assistants, so the next Connect starts from the beginning.
export async function takeBackSignIns(client) {
  const { data, error } = await client.auth.oauth.listGrants()
  if (error) throw error
  for (const grant of data || []) {
    const { error: failure } = await client.auth.oauth.revokeGrant({ clientId: grant.client.id })
    if (failure) throw failure
  }
}
