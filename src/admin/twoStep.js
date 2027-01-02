// Two-step sign-in for the Admin (ADR-131), on top of Supabase's authenticator-app codes.
import { supabase } from '../lib/supabase.js'
import { endAssistants } from '../client/ai/talkToClaude.js'

export const ADMIN_PASSWORD_LENGTH = 12
export const cleanCode = value => String(value ?? '').replace(/\D/g, '').slice(0, 6)

const fail = message => { throw new Error(message) }

export function createTwoStep(client) {
  const factors = async () => {
    // Asked from the server each time: this browser's own copy does not know about an app set up on another device.
    const { data, error } = await client.auth.mfa.listFactors()
    if (error) fail('Could not check two-step sign-in. Check your connection and try again.')
    return data.all.filter(factor => factor.factor_type === 'totp')
  }
  // Oldest first, so "Authenticator app 1" is always the same one.
  const verified = async () => (await factors()).filter(factor => factor.status === 'verified').sort((a, b) => a.created_at.localeCompare(b.created_at))
  return {
    verified,
    // True when this sign-in still has to pass the code.
    async codeNeeded() {
      const { data, error } = await client.auth.mfa.getAuthenticatorAssuranceLevel()
      if (error) fail('Could not check two-step sign-in. Check your connection and try again.')
      return data.currentLevel !== 'aal2' && (await verified()).length > 0
    },
    // The code may come from any of the apps that were set up, so nobody has to say which phone they are holding.
    async enter(code) {
      const list = await verified()
      let problem = null
      for (const factor of list) {
        const { error } = await client.auth.mfa.challengeAndVerify({ factorId: factor.id, code })
        if (!error) return
        problem = error
      }
      if (problem?.status === 429) fail('Too many tries. Wait a minute, then try again.')
      if (problem && !['mfa_verification_failed', 'mfa_challenge_expired'].includes(problem.code)) fail('Could not check the code. Check your connection and try again.')
      fail('That code did not work. Type the newest code from your app: it changes every 30 seconds.')
    },
    async start() {
      const list = await factors()
      // A set-up left half done is cleared, or a new one could not be started.
      for (const factor of list.filter(item => item.status !== 'verified')) await client.auth.mfa.unenroll({ factorId: factor.id })
      const { data, error } = await client.auth.mfa.enroll({ factorType: 'totp', friendlyName: `App ${new Date().toISOString().slice(0, 19).replace('T', ' ')}`, issuer: 'VadMassage Admin' })
      if (error) fail('Could not start two-step sign-in. Try again in a moment.')
      return { id: data.id, picture: data.totp.qr_code, secret: data.totp.secret, link: data.totp.uri }
    },
    async finish(id, code) {
      const { error } = await client.auth.mfa.challengeAndVerify({ factorId: id, code })
      if (error) fail('That code did not work. Type the newest code from your app: it changes every 30 seconds.')
    },
    async remove(id) {
      // Without two-step sign-in, a sign-in given to an assistant could change the password. So before the last app goes, they all end (ADR-137).
      if (!(await verified()).some(factor => factor.id !== id)) {
        try { await endAssistants(client) } catch { fail('Could not disconnect Claude first, so two-step sign-in stays on. Check your connection and try again.') }
      }
      const { error } = await client.auth.mfa.unenroll({ factorId: id })
      if (error) fail('Could not remove it. Sign out, sign in again with your code, then try once more.')
      // The sign-in may have used the app just removed: it is renewed now, so the Admin asks for a code at once if one is needed.
      await client.auth.refreshSession()
    },
  }
}

export const twoStep = supabase ? createTwoStep(supabase) : null
