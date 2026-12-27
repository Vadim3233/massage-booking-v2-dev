import process from 'node:process'
import { expect, test } from '@playwright/test'
import { adminFixture } from '../adminFixture.js'
import { totp } from '../totp.js'

// Two-step sign-in (ADR-131): turning it on, signing in with it, and that the password alone opens nothing.
test('the Admin turns on two-step sign-in and then needs the code', async ({ page }) => {
  const f = await adminFixture(60)
  try {
    await f.authorize()
    const signIn = async () => {
      await page.getByLabel('Email').fill(f.email); await page.getByLabel('Password').fill(f.password)
      await page.getByRole('button', { name: 'Sign in' }).click()
    }
    await page.goto('/admin/settings/sign-in')
    await signIn()
    await expect(page.getByText('Off', { exact: true })).toBeVisible()
    await page.getByRole('button', { name: 'Turn on' }).click()
    await expect(page.getByRole('img', { name: /QR code/ })).toBeVisible()
    await page.getByText("Using this phone, or can't scan?").click()
    const secret = await page.locator('.two-step-setup code').innerText()
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/setup.png`, fullPage: true })
    await page.getByLabel('Type the 6 numbers the app shows').fill('000000')
    await page.getByRole('button', { name: 'Finish' }).click()
    await expect(page.getByRole('alert')).toContainText('did not work')
    await page.getByLabel('Type the 6 numbers the app shows').fill(totp(secret))
    await page.getByRole('button', { name: 'Finish' }).click()
    await expect(page.getByText('On', { exact: true })).toBeVisible()
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/on.png`, fullPage: true })

    // The password alone, used directly, is no longer the Admin.
    const direct = await f.client.auth.signInWithPassword({ email: f.email, password: f.password })
    expect(direct.error).toBeNull()
    expect((await f.client.rpc('is_booking_admin')).data).toBe(false)
    expect((await f.client.rpc('is_admin_account')).data).toBe(true)
    expect((await f.client.from('booking_health_checks').select('id')).data ?? []).toEqual([])

    await page.goto('/admin/more')
    await page.getByRole('button', { name: 'Sign out' }).click()
    await signIn()
    await expect(page.getByRole('heading', { name: 'Enter your code' })).toBeVisible()
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/code.png`, fullPage: true })
    await page.getByLabel('6-digit code').fill('000000')
    await page.getByRole('button', { name: 'Continue' }).click()
    await expect(page.getByRole('alert')).toContainText('did not work')
    // Reloading does not get round it.
    await page.reload()
    await page.getByLabel('6-digit code').fill(totp(secret, Date.now() + 30000))
    await page.getByRole('button', { name: 'Continue' }).click()
    await expect(page.getByRole('heading', { name: 'More' })).toBeVisible()

    // Turning it off again.
    await page.goto('/admin/settings/sign-in')
    await page.getByRole('button', { name: 'Remove authenticator app 1' }).click()
    await page.getByRole('button', { name: 'Yes, turn it off' }).click()
    await expect(page.getByText('Off', { exact: true })).toBeVisible()
  } finally { await f.cleanup() }
})

test('an emailed reset link cannot change the password without the code, and short passwords are refused', async ({ page }) => {
  const f = await adminFixture(62)
  try {
    await f.authorize()
    const made = await f.client.auth.mfa.enroll({ factorType: 'totp', friendlyName: 'Test' })
    expect((await f.client.auth.mfa.challengeAndVerify({ factorId: made.data.id, code: totp(made.data.totp.secret) })).error).toBeNull()
    const link = await f.admin.auth.admin.generateLink({ type: 'recovery', email: f.email, options: { redirectTo: 'http://127.0.0.1:5174/admin/reset-password' } })
    const hop = await fetch(link.data.properties.action_link, { redirect: 'manual' })
    const hash = new URL(hop.headers.get('location')).hash
    await page.goto(`/admin/reset-password${hash}`)
    await expect(page.getByRole('heading', { name: 'First, your code' })).toBeVisible()
    await expect(page.getByLabel('New password', { exact: true })).toHaveCount(0)
    await page.getByLabel('6-digit code').fill(totp(made.data.totp.secret, Date.now() + 30000))
    await page.getByRole('button', { name: 'Continue' }).click()
    const field = page.getByLabel('New password', { exact: true })
    await expect(field).toHaveAttribute('minlength', '12')
    const next = `Longer-${crypto.randomUUID()}`
    await field.fill(next); await page.getByLabel('Confirm new password').fill(next)
    await page.getByRole('button', { name: 'Change password' }).click()
    await expect(page.getByText('Password changed. Please sign in with your new password.')).toBeVisible()
  } finally { await f.cleanup() }
})

test('removing the app used to sign in asks for a code from the spare', async ({ page }) => {
  const f = await adminFixture(64)
  try {
    await f.authorize()
    const add = async name => {
      const made = await f.client.auth.mfa.enroll({ factorType: 'totp', friendlyName: name })
      expect((await f.client.auth.mfa.challengeAndVerify({ factorId: made.data.id, code: totp(made.data.totp.secret) })).error).toBeNull()
      return made.data.totp.secret
    }
    const first = await add('First'), spare = await add('Spare')
    await page.goto('/admin/settings/sign-in')
    await page.getByLabel('Email').fill(f.email); await page.getByLabel('Password').fill(f.password)
    await page.getByRole('button', { name: 'Sign in' }).click()
    await page.getByLabel('6-digit code').fill(totp(first, Date.now() + 30000))
    await page.getByRole('button', { name: 'Continue' }).click()
    await page.getByRole('button', { name: 'Remove authenticator app 1' }).click()
    await page.getByRole('button', { name: 'Yes, remove' }).click()
    await expect(page.getByRole('heading', { name: 'Enter your code' })).toBeVisible()
    await page.getByLabel('6-digit code').fill(totp(spare, Date.now() + 30000))
    await page.getByRole('button', { name: 'Continue' }).click()
    await expect(page.getByText('On', { exact: true })).toBeVisible()
  } finally { await f.cleanup() }
})
