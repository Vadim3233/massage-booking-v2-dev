import { test, expect } from '@playwright/test'
import { paymentReviewFixture } from '../paymentReviewFixture.js'
import { unwrap } from '../../src/client/booking/bookingApi.js'

let f
test.beforeEach(async () => { f = await paymentReviewFixture() })
test.afterEach(async () => { await f?.cleanup() })

const answers = [{ position: 1, name: null, codes: ['diabetes'], labels: ['Something else: Diabetes'] }]
async function answered(id, outcome = 'note') {
  await unwrap(f.admin.from('bookings').update({ health_check: outcome }).eq('id', id))
  await unwrap(f.admin.from('booking_health_checks').insert({ booking_id: id, kind: 'answer', version: 1, outcome, consent: true, answered_by: 'client', people: answers }))
}
const left = async id => (await unwrap(f.admin.from('booking_health_checks').select('id').eq('booking_id', id))).length
const signIn = async page => {
  await page.getByLabel(/^Email/).fill(f.email)
  await page.getByLabel('Password', { exact: true }).fill(f.password)
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
}
const fits = page => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)

test('the client deletes their health answers from the booking page', async ({ page }) => {
  const errors = []; page.on('pageerror', error => errors.push(error.message))
  const { id, client_id: clientId } = await unwrap(f.admin.from('bookings').select('id,client_id').eq('id', f.bookings[1].id).single())
  // The bookings of this fixture belong to made-up clients; this one signs in with the test account.
  await unwrap(f.admin.from('clients').update({ auth_user_id: null }).eq('auth_user_id', f.user.id))
  await unwrap(f.admin.from('clients').update({ auth_user_id: f.user.id }).eq('id', clientId))
  await answered(id, 'ask')
  await page.setViewportSize({ width: 360, height: 780 })
  await page.goto(`/account?booking=${id}`)
  await signIn(page)
  await expect(page.getByText('you told me Something else: Diabetes')).toBeVisible()
  const open = page.getByRole('button', { name: 'Delete my health answers' })
  await open.click()
  await expect(page.getByRole('button', { name: 'Keep them' })).toBeFocused()
  await expect(page.getByRole('group', { name: 'Delete your health answers?' })).toContainText("It can't be undone.")
  await page.getByRole('group', { name: 'Delete your health answers?' }).scrollIntoViewIfNeeded()
  await page.screenshot({ path: 'test-results/health-delete-ask.png' })
  expect(await fits(page)).toBe(true)
  await page.getByRole('button', { name: 'Keep them' }).click()
  await expect(open).toBeFocused()
  expect(await left(id)).toBe(1)
  await open.click()
  await page.getByRole('button', { name: 'Yes, delete them' }).click()
  await expect(page.getByRole('alert')).toContainText('Your health answers are deleted.')
  await expect(page.getByText(/Health check: your answers were deleted on/)).toBeVisible()
  await expect(open).toHaveCount(0)
  await expect(page.getByText('Diabetes')).toHaveCount(0)
  await page.screenshot({ path: 'test-results/health-delete-done.png', fullPage: true })
  expect(await left(id)).toBe(0)
  expect((await unwrap(f.admin.from('bookings').select('health_check').eq('id', id).single())).health_check).toBe('ask')
  expect(errors).toEqual([])
})

test('Vadim deletes them on the profile, and the booking says so', async ({ page }) => {
  const errors = []; page.on('pageerror', error => errors.push(error.message))
  await f.authorize()
  const { id, client_id: clientId } = await unwrap(f.admin.from('bookings').select('id,client_id').eq('id', f.bookings[1].id).single())
  await answered(id)
  await page.setViewportSize({ width: 360, height: 780 })
  await page.goto(`/admin/clients/${clientId}`)
  await signIn(page)
  const section = page.getByRole('region', { name: 'Health answers' })
  await expect(section).toContainText('Saved on 1 booking.')
  await section.getByRole('button', { name: 'Delete health answers…' }).click()
  await expect(section.getByRole('button', { name: 'Keep them' })).toBeFocused()
  await section.scrollIntoViewIfNeeded()
  await page.screenshot({ path: 'test-results/health-delete-admin-ask.png' })
  expect(await fits(page)).toBe(true)
  await section.getByRole('button', { name: 'Yes, delete them' }).click()
  await expect(section).toContainText("Deleted at the client's request on")
  expect(await left(id)).toBe(0)
  await page.goto(`/admin/bookings/${id}`)
  const panel = page.locator('.admin-health')
  await expect(panel).toContainText("Health answers deleted at the client's request")
  await expect(panel).not.toContainText('Diabetes')
  await panel.scrollIntoViewIfNeeded()
  await page.screenshot({ path: 'test-results/health-delete-admin-booking.png' })
  expect(errors).toEqual([])
})
