import { Buffer } from 'node:buffer'
import { createHmac } from 'node:crypto'

// The six numbers an authenticator app would show for this key, for the tests of two-step sign-in.
export function totp(secret, at = Date.now()) {
  const bits = [...secret.toUpperCase().replace(/=+$/, '')].map(letter => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(letter).toString(2).padStart(5, '0')).join('')
  const key = Buffer.from(bits.match(/.{8}/g).map(byte => parseInt(byte, 2)))
  const counter = Buffer.alloc(8); counter.writeBigUInt64BE(BigInt(Math.floor(at / 30000)))
  const hash = createHmac('sha1', key).update(counter).digest()
  const start = hash.at(-1) & 15
  return String((hash.readUInt32BE(start) & 0x7fffffff) % 1000000).padStart(6, '0')
}
