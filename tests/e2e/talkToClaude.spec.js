import process from 'node:process'
import { createHash, randomBytes } from 'node:crypto'
import { expect, test } from '@playwright/test'
import { adminFixture } from '../adminFixture.js'
import { totp } from '../totp.js'

// Vadim connects his own Claude to his diary (ADR-137): password, code, Allow, back to Claude; then More › Talk to Claude shows it and ends it.
const base64url = buffer => buffer.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
async function consentPath(config, redirect, clientId) {
  const auth = `${config.API_URL}/auth/v1`
  const id = clientId || (await (await fetch(`${auth}/oauth/clients/register`, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ client_name: 'Claude', redirect_uris: [redirect], token_endpoint_auth_method: 'none', grant_types: ['authorization_code'], response_types: ['code'] }) })).json()).client_id
  const query = new URLSearchParams({ response_type: 'code', client_id: id, redirect_uri: redirect, code_challenge: base64url(createHash('sha256').update(base64url(randomBytes(32))).digest()), code_challenge_method: 'S256', state: 'e2e' })
  const location = new URL((await fetch(`${auth}/oauth/authorize?${query}`, { redirect: 'manual' })).headers.get('location'))
  return { id, path: `${location.pathname}${location.search}` }
}

test('the Admin connects Claude with the code, sees it in More, and disconnects it', async ({ page }) => {
  const f = await adminFixture(64)
  const CLAUDE = 'https://claude.ai/api/mcp/auth_callback'
  const shot = name => (process.env.SHOTS ? page.screenshot({ path: `${process.env.SHOTS}/${name}.png`, fullPage: true }) : null)
  let sentBack = ''
  await page.route('https://claude.ai/**', route => { sentBack = route.request().url(); return route.fulfill({ status: 200, body: 'back at Claude' }) })
  try {
    await f.authorize()
    const signIn = async () => {
      await page.getByLabel('Email address').fill(f.email); await page.getByLabel('Password').fill(f.password)
      await page.getByRole('button', { name: 'Sign in', exact: true }).click()
    }
    // Without two-step sign-in there is no Allow button.
    const first = await consentPath(f.config, CLAUDE)
    await page.goto(first.path)
    await signIn()
    await expect(page.getByRole('heading', { name: 'First, turn on two-step sign-in' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Allow' })).toHaveCount(0)
    await shot('consent-off')

    const factor = (await f.client.auth.mfa.enroll({ factorType: 'totp', friendlyName: 'e2e' })).data
    expect((await f.client.auth.mfa.challengeAndVerify({ factorId: factor.id, code: totp(factor.totp.secret) })).error).toBeNull()
    // Turning it on ends the sign-ins made before, this one included.
    await page.goto((await consentPath(f.config, CLAUDE, first.id)).path)
    await signIn()
    await expect(page.getByRole('heading', { name: 'Enter your code' })).toBeVisible()
    await shot('consent-code')
    await page.getByLabel('6-digit code').fill(totp(factor.totp.secret, Date.now() + 30000))
    await page.getByRole('button', { name: 'Continue' }).click()
    await expect(page.getByRole('heading', { name: 'Let Claude run your diary?' })).toBeVisible()
    await expect(page.getByText('Only press Allow if you started this yourself')).toBeVisible()
    await shot('consent-allow')
    await page.getByRole('button', { name: 'Allow' }).click()
    await expect.poll(() => sentBack).toMatch(/^https:\/\/claude\.ai\/api\/mcp\/auth_callback\?code=.+&state=e2e/)

    await page.goto('/admin/more')
    await page.getByRole('link', { name: 'Talk to Claude' }).click()
    await expect(page.getByText('Connected', { exact: true })).toBeVisible()
    await expect(page.getByText('0 of 20 changes used today.')).toBeVisible()
    await shot('more-connected')
    // Connected already: he still has to say that it was him.
    sentBack = ''
    await page.goto((await consentPath(f.config, CLAUDE, first.id)).path)
    await expect(page.getByRole('heading', { name: 'Connect Claude again?' })).toBeVisible()
    expect(sentBack).toBe('')
    await page.getByRole('button', { name: 'Continue' }).click()
    await expect.poll(() => sentBack).toContain('code=')

    await page.goto('/admin/settings/talk-to-claude')
    await page.getByRole('button', { name: 'Disconnect' }).click()
    await page.getByRole('button', { name: 'Yes, disconnect' }).click()
    await expect(page.getByText('Disconnected. Claude can no longer see or change anything.')).toBeVisible()
    await expect(page.getByText('Not connected', { exact: true })).toBeVisible()
    await shot('more-not-connected')
    // And the next Connect asks again.
    await page.goto((await consentPath(f.config, CLAUDE, first.id)).path)
    await expect(page.getByRole('heading', { name: 'Let Claude run your diary?' })).toBeVisible()

    // Anything but Claude is refused for this account.
    await page.goto((await consentPath(f.config, 'https://chatgpt.com/connector_platform_oauth_redirect')).path)
    await expect(page.getByRole('heading', { name: 'Only Claude can connect here' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Allow' })).toHaveCount(0)
  } finally { await f.cleanup() }
})
