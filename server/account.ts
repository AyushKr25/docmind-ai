import { randomBytes, createHash, scrypt, timingSafeEqual, randomUUID } from 'node:crypto'
import { z } from 'zod'
export type Query = (sql: string, args?: unknown[]) => Promise<Record<string, any>[]>
export class Problem extends Error {
  status: number
  constructor(status: number, msg: string) {
    super(msg)
    this.status = status
  }
}
const credentials = z.object({
  username: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9_-]{3,32}$/),
  password: z.string().min(12).max(128),
})
const digest = (token: string) => createHash('sha256').update(token).digest('hex')
const secret = () => randomBytes(32).toString('hex')
export function hash(password: string, salt: string) {
  return new Promise<Buffer>((resolve, reject) =>
    scrypt(password, salt, 64, { N: 131072, r: 8, p: 1, maxmem: 180 * 1024 * 1024 }, (e, k) =>
      e ? reject(e) : resolve(k),
    ),
  )
}
const cookie = (val: string, seconds: number) =>
  '__Host-docmind=' + val + '; Secure; HttpOnly; SameSite=Strict; Path=/; Max-Age=' + seconds
export const readToken = (r: Request) =>
  digest(r.headers.get('cookie')?.match(/(?:^|;\s*)__Host-docmind=([a-f0-9]{64})(?:;|$)/)?.[1] || '')
export async function account(query: Query, req: Request, action: string) {
  if (action === 'logout') {
    await query('DELETE FROM sessions WHERE token=$1', [readToken(req)])
    return cookie('', 0)
  }
  const { username, password } = credentials.parse(await req.json())
  const [existing] = await query('SELECT * FROM accounts WHERE username=$1', [username])
  const salt = existing?.salt || secret()
  const key = await hash(password, salt)
  let owner = existing?.id
  if (action === 'signup') {
    owner = randomUUID()
    const created = await query(
      'INSERT INTO accounts (id,username,salt,digest) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING RETURNING id',
      [owner, username, salt, key.toString('hex')],
    )
    if (!created.length) throw new Problem(409, 'That username is taken. Try a different one.')
  } else if (!existing || !timingSafeEqual(key, Buffer.from(existing.digest, 'hex'))) {
    throw new Problem(401, 'Incorrect username or password.')
  }
  const token = secret()
  await query('DELETE FROM sessions WHERE expires<=now()')
  await query('INSERT INTO sessions (token,owner) VALUES ($1,$2)', [digest(token), owner])
  return cookie(token, 604800)
}
export async function requireUser(query: Query, req: Request) {
  const [user] = await query(
    'SELECT a.id,username FROM sessions s JOIN accounts a ON a.id=s.owner WHERE token=$1 AND expires>now()',
    [readToken(req)],
  )
  if (!user) throw new Problem(401, 'Your session expired. Sign in again.')
  return { owner: user.id as string, username: user.username as string }
}
