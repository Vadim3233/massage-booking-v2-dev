import { test, expect } from '@playwright/test'
import { paymentReviewFixture } from '../paymentReviewFixture.js'
import { unwrap } from '../../src/client/booking/bookingApi.js'

let f
test.beforeEach(async () => { f = await paymentReviewFixture() })
test.afterEach(async () => { await f?.cleanup() })

test('a health note waits in To check, says what was tapped on the booking, and one tap confirms it', async ({ page }) => {
  const errors = []; page.on('pageerror', error => errors.push(error.message))
  await f.authorize()
  const id = f.bookings[1].id
  await unwrap(f.admin.from('bookings').update({ health_check: 'ask' }).eq('id', id))
  await unwrap(f.admin.from('booking_health_checks').insert({ booking_id: id, kind: 'answer', version: 1, outcome: 'ask', consent: true, answered_by: 'client',
    people: [{ position: 1, name: null, codes: ['pregnant_later'], labels: ['Pregnant: 15 weeks or more'] }] }))
  await page.setViewportSize({ width: 360, height: 780 })
  await page.goto('/admin/review')
  await page.getByLabel('Email', { exact: true }).fill(f.email)
  await page.getByLabel('Password', { exact: true }).fill(f.password)
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  await page.locator('.admin-review-client').first().waitFor()
  for (const head of await page.locator('.admin-review-client-head[aria-expanded="false"]').all()) await head.click()
  const line = page.locator(`.admin-review-line[data-reference="${f.bookings[1].booking_reference}"]`)
  await expect(line).toContainText('Health note to check')
  await expect(line).not.toContainText('Pregnant')
  await expect(line.getByRole('button', { name: 'Approve' })).toHaveCount(0)
  await page.screenshot({ path: 'test-results/health-admin-review.png', fullPage: true })
  await line.getByRole('link', { name: 'View booking' }).click()
  const panel = page.locator('.admin-health')
  await expect(panel).toContainText('Pregnant: 15 weeks or more')
  await page.screenshot({ path: 'test-results/health-admin-ask.png' })
  expect(await page.getByRole('dialog').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
  await panel.getByLabel(/Your note/).fill('Spoke on the phone')
  await panel.getByRole('button', { name: 'Fine to go ahead, confirm it' }).click()
  await expect(panel).toContainText('You said it is fine')
  await expect(panel).toContainText('Spoke on the phone')
  await page.screenshot({ path: 'test-results/health-admin-ok.png' })
  expect(await unwrap(f.admin.from('bookings').select('booking_status,health_check').eq('id', id).single())).toEqual({ booking_status: 'confirmed', health_check: 'note' })
  expect(errors).toEqual([])
})
