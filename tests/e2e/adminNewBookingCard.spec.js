import { test, expect } from '@playwright/test'
import { paymentReviewFixture } from '../paymentReviewFixture.js'
import { unwrap } from '../../src/client/booking/bookingApi.js'

let f
test.beforeEach(async () => { f = await paymentReviewFixture() })
test.afterEach(async () => { await f?.cleanup() })

const alertFor = async id => {
  const event = await unwrap(f.admin.from('event_outbox').insert({ event_type: 'booking.created', aggregate_type: 'booking', aggregate_id: id, payload: {} }).select('id').single())
  const found = await unwrap(f.admin.from('notification_deliveries').select('id').eq('event_id', event.id).eq('channel', 'in_app'))
  if (!found.length) await unwrap(f.admin.from('notification_deliveries').insert({ event_id: event.id, channel: 'in_app', audience: 'admin', recipient: 'admin', title: 'New booking request', body: 'x', link_path: `/admin/bookings/${id}`, status: 'sent', sent_at: new Date().toISOString() }))
  return event.id
}

test('new bookings are at the top of every calendar view, go once seen, and stay while they need a yes', async ({ page }) => {
  const errors = []; page.on('pageerror', error => errors.push(error.message))
  await f.authorize()
  const [ordinary, asking] = [f.bookings[0], f.bookings[1]]
  await unwrap(f.admin.from('bookings').update({ health_check: 'ask' }).eq('id', asking.id))
  for (const one of [ordinary, asking]) await alertFor(one.id)
  await page.setViewportSize({ width: 360, height: 780 })
  await page.goto('/admin')
  await page.getByLabel('Email', { exact: true }).fill(f.email)
  await page.getByLabel('Password', { exact: true }).fill(f.password)
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  const cards = page.getByRole('region', { name: 'New bookings' })
  await expect(cards.locator('li').first()).toContainText('Health note to check')
  await expect(cards.locator('li').first().getByRole('button', { name: /^Seen/ })).toHaveCount(0)
  await page.screenshot({ path: 'test-results/new-booking-card.png' })
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  for (const view of ['3 days', 'Month', 'Agenda']) { await page.getByRole('navigation', { name: 'Calendar views' }).getByText(view, { exact: true }).click(); await expect(cards).toBeVisible() }
  const seen = cards.getByRole('button', { name: /^Seen/ })
  while (await seen.count()) { const before = await seen.count(); await seen.first().click(); await expect(seen).toHaveCount(before - 1) }
  expect(await unwrap(f.admin.from('notification_deliveries').select('id').eq('channel', 'in_app').is('read_at', null).eq('link_path', `/admin/bookings/${ordinary.id}`))).toEqual([])
  // Opening the one that needs a yes does not lose it.
  await cards.getByRole('button', { name: /^Open/ }).first().click()
  await expect(page.getByRole('dialog')).toBeVisible()
  await page.getByRole('button', { name: 'Close details', exact: true }).click()
  await expect(cards.locator('li').first()).toContainText('Health note to check')
  expect(errors).toEqual([])
})
