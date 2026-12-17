// Cryptographie de la Developer Console, avec WebCrypto seulement (Deno et
// Node 22) : empreintes de mots de passe (PBKDF2-SHA256), jetons de session,
// TOTP (RFC 6238) et chiffrement des secrets TOTP (AES-256-GCM).

const enc = new TextEncoder()
const subtle = globalThis.crypto.subtle

export const PBKDF2_ITERATIONS = 600_000

export function b64(bytes: Uint8Array): string {
  let s = ''
  for (const b of bytes) s += String.fromCharCode(b)
  return btoa(s)
}

export function unb64(text: string): Uint8Array {
  const s = atob(text)
  const out = new Uint8Array(s.length)
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i)
  return out
}

export function b64url(bytes: Uint8Array): string {
  return b64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export function randomBytes(n: number): Uint8Array {
  const out = new Uint8Array(n)
  globalThis.crypto.getRandomValues(out)
  return out
}

export async function sha256Hex(text: string): Promise<string> {
  const digest = new Uint8Array(await subtle.digest('SHA-256', enc.encode(text)))
  return Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('')
}

/** Comparaison à durée constante. */
export function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i]
  return diff === 0
}

/* ---------------- Mots de passe ---------------- */

async function pbkdf2(password: string, salt: Uint8Array, iterations: number): Promise<Uint8Array> {
  const key = await subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits'])
  const bits = await subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, key, 256)
  return new Uint8Array(bits)
}

/** « pbkdf2-sha256$<itérations>$<sel base64>$<empreinte base64> » */
export async function hashPassword(password: string, iterations = PBKDF2_ITERATIONS): Promise<string> {
  const salt = randomBytes(16)
  const hash = await pbkdf2(password, salt, iterations)
  return `pbkdf2-sha256$${iterations}$${b64(salt)}$${b64(hash)}`
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parts = stored.split('$')
  if (parts.length !== 4 || parts[0] !== 'pbkdf2-sha256') return false
  const iterations = Number(parts[1])
  if (!Number.isInteger(iterations) || iterations < 100_000 || iterations > 5_000_000) return false
  const expected = unb64(parts[3])
  const actual = await pbkdf2(password, unb64(parts[2]), iterations)
  return sameBytes(actual, expected)
}

/** Empreinte factice : même durée de calcul pour une adresse inconnue. */
export const DUMMY_HASH = 'pbkdf2-sha256$600000$AAAAAAAAAAAAAAAAAAAAAA==$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA='

/** Règles : 12 caractères au moins, 3 types sur 4, différent de l'adresse. */
export function passwordProblem(password: string, email: string): string | null {
  if (typeof password !== 'string' || password.length < 12) return 'password_too_short'
  if (password.length > 200) return 'password_too_long'
  const classes = [/[a-z]/, /[A-Z]/, /[0-9]/, /[^A-Za-z0-9]/].filter((r) => r.test(password)).length
  if (classes < 3) return 'password_too_weak'
  if (email && password.toLowerCase().includes(email.split('@')[0].toLowerCase()) && email.split('@')[0].length >= 4) return 'password_contains_email'
  return null
}

/** Mot de passe temporaire (nouveau compte, réinitialisation). */
export function temporaryPassword(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789'
  const bytes = randomBytes(18)
  let out = ''
  for (const b of bytes) out += alphabet[b % alphabet.length]
  return `${out.slice(0, 6)}-${out.slice(6, 12)}-${out.slice(12)}#7`
}

/* ---------------- Jetons de session ---------------- */

export function newToken(): string {
  return b64url(randomBytes(32))
}

/* ---------------- TOTP (RFC 6238 : SHA-1, 6 chiffres, 30 s) ---------------- */

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'

export function base32(bytes: Uint8Array): string {
  let bits = 0
  let value = 0
  let out = ''
  for (const b of bytes) {
    value = (value << 8) | b
    bits += 8
    while (bits >= 5) {
      out += B32[(value >>> (bits - 5)) & 31]
      bits -= 5
    }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31]
  return out
}

export function unbase32(text: string): Uint8Array {
  const clean = text.toUpperCase().replace(/[^A-Z2-7]/g, '')
  let bits = 0
  let value = 0
  const out: number[] = []
  for (const c of clean) {
    value = (value << 5) | B32.indexOf(c)
    bits += 5
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255)
      bits -= 8
    }
  }
  return new Uint8Array(out)
}

export function newTotpSecret(): string {
  return base32(randomBytes(20))
}

export async function totpAt(secret: string, step: number): Promise<string> {
  const key = await subtle.importKey('raw', unbase32(secret), { name: 'HMAC', hash: 'SHA-1' }, false, ['sign'])
  const counter = new Uint8Array(8)
  let v = step
  for (let i = 7; i >= 0; i--) {
    counter[i] = v & 0xff
    v = Math.floor(v / 256)
  }
  const mac = new Uint8Array(await subtle.sign('HMAC', key, counter))
  const offset = mac[mac.length - 1] & 0x0f
  const code = ((mac[offset] & 0x7f) << 24) | (mac[offset + 1] << 16) | (mac[offset + 2] << 8) | mac[offset + 3]
  return String(code % 1_000_000).padStart(6, '0')
}

/** Pas de temps du code s'il est valide (fenêtre ±1 pas), sinon null. */
export async function verifyTotp(secret: string, code: string, nowMs: number): Promise<number | null> {
  if (!/^[0-9]{6}$/.test(code)) return null
  const current = Math.floor(nowMs / 30_000)
  for (const step of [current - 1, current, current + 1]) {
    const expected = await totpAt(secret, step)
    if (sameBytes(enc.encode(expected), enc.encode(code))) return step
  }
  return null
}

export function otpauthUrl(secret: string, account: string, issuer = 'Gaming Hub Console'): string {
  return `otpauth://totp/${encodeURIComponent(issuer)}:${encodeURIComponent(account)}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=30`
}

/* ---------------- Chiffrement des secrets TOTP ---------------- */

async function aesKey(keyB64: string): Promise<CryptoKey> {
  const raw = unb64(keyB64)
  if (raw.length !== 32) throw new Error('CONSOLE_TOTP_KEY doit faire 32 octets (base64)')
  return subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt'])
}

export async function encryptSecret(secret: string, keyB64: string): Promise<string> {
  const iv = randomBytes(12)
  const data = new Uint8Array(await subtle.encrypt({ name: 'AES-GCM', iv }, await aesKey(keyB64), enc.encode(secret)))
  return `v1.${b64(iv)}.${b64(data)}`
}

export async function decryptSecret(sealed: string, keyB64: string): Promise<string> {
  const [version, iv, data] = sealed.split('.')
  if (version !== 'v1' || !iv || !data) throw new Error('secret illisible')
  const plain = await subtle.decrypt({ name: 'AES-GCM', iv: unb64(iv) }, await aesKey(keyB64), unb64(data))
  return new TextDecoder().decode(plain)
}
