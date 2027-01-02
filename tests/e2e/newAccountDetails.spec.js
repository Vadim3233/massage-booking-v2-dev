import { test, expect } from '@playwright/test'

// A signed-in account whose saved details cannot be read: one that never gave a name (made without the
// sign-up form), or a connection that dropped. The database is played by the test, so its answers are exact. (Vadim, 28 December 2026.)
const user = { id: '00000000-0000-4000-8000-000000000001', aud: 'authenticated', role: 'authenticated', email: 'new@example.test', is_anonymous: false, user_metadata: {}, app_metadata: {} }
const NAME_NEEDED = { status: 400, json: { code: '22023', message: 'First name is required for a new client account' } }

async function openDetails(page, firstAnswer) {
  const sent = []
  const hold = { hold_id: 'h1', hold_token: 't1', expires_at: new Date(Date.now() + 15 * 60000).toISOString() }
  await page.route(/\/(rest|auth)\/v1\//, async (route) => {
    const path = new URL(route.request().url()).pathname
    if (path.endsWith('/rpc/activate_my_client_account')) {
      const body = route.request().postDataJSON()
      sent.push(body)
      if (!body.p_first_name) return route.fulfill(firstAnswer)
      return route.fulfill({ json: [{ client_id: 'c1', first_name: body.p_first_name, last_name: body.p_last_name, email: user.email, phone: body.p_phone, online_booking_enabled: true, created_new_client: true }] })
    }
    if (path.endsWith('/rpc/quote_client_booking')) return route.fulfill({ json: [{ total_gbp: 90, service_subtotal_gbp: 90, enhancements_total_gbp: 0, travel_fee_gbp: 0, congestion_fee_gbp: 0 }] })
    if (path.endsWith('/service_areas')) return route.fulfill({ json: [{ id: 'a1', name: 'West Drayton', travel_surcharge_gbp: 0, congestion_fee_gbp: 0, postcodes: ['UB7'], minimum_booking_minutes: 60 }] })
    if (path.endsWith('/services')) return route.fulfill({ json: [{ id: 's1', name: 'Massage', short_description: 'Test' }] })
    if (path.endsWith('/service_duration_prices')) return route.fulfill({ json: [{ service_id: 's1', duration_minutes: 60, price_gbp: 90 }] })
    return route.fulfill({ json: [] })
  })
  await page.addInitScript(({ user, hold }) => {
    localStorage.setItem('sb-127-auth-token', JSON.stringify({ access_token: 'test.test.test', refresh_token: 'test', token_type: 'bearer', expires_in: 86400, expires_at: Math.floor(Date.now() / 1000) + 86400, user }))
    if (!sessionStorage.getItem('vad-v2-booking-draft-v1')) sessionStorage.setItem('vad-v2-booking-draft-v1', JSON.stringify({ version: 1, draft: {
      areaId: 'a1', serviceId: 's1', sessions: [{ duration_minutes: 60, recipient_name: '', preference_ids: [] }], date: hold.expires_at.slice(0, 10), start: 930, hold,
    } }))
  }, { user, hold })
  await page.goto('/?step=5')
  await expect(page.getByLabel('Email address', { exact: true })).toHaveValue(user.email)
  await expect(page.getByText('Loading your saved details…')).toHaveCount(0)
  return sent
}

async function fillAndContinue(page, sent) {
  await page.getByLabel('First name', { exact: true }).fill('Ada')
  await page.getByLabel('Last name', { exact: true }).fill('Lovelace')
  // Typed key by key: the box must stay open after the first digit.
  await page.getByLabel('Contact number', { exact: true }).pressSequentially('07700900123')
  await expect(page.getByLabel('Contact number', { exact: true })).toHaveValue('07700900123')
  await expect(page.getByRole('button', { name: 'Edit my details' })).toHaveCount(0)
  await page.getByLabel('Address', { exact: true }).fill('1 Test Road\nWest Drayton')
  await page.getByLabel('Postcode', { exact: true }).fill('UB77LG')
  await page.getByRole('button', { name: 'Continue to payment' }).click()
  await expect(page.getByRole('heading', { name: 'Your details', exact: true })).toHaveCount(0)
  await expect(page).toHaveURL(/step=6/)
  expect(sent.at(-1)).toMatchObject({ p_first_name: 'Ada', p_last_name: 'Lovelace', p_phone: '07700900123' })
}

test('a new account with no name yet sees no error, and can fill in the details and continue', async ({ page }) => {
  const sent = await openDetails(page, NAME_NEEDED)
  await expect(page.getByRole('alert')).toHaveCount(0)
  await fillAndContinue(page, sent)
})

test('when the saved details could not be loaded, typing them in is enough to continue', async ({ page }) => {
  const sent = await openDetails(page, { status: 500, json: { code: 'XX000', message: 'boom' } })
  await expect(page.getByRole('alert')).toBeVisible()
  await fillAndContinue(page, sent)
})
