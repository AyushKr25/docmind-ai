import { getDatabase } from '@netlify/database'
import { getStore } from '@netlify/blobs'
import type { Config } from '@netlify/functions'
import { route } from '../../server/router.ts'
import { getUser } from '@netlify/identity'
export default async function handler(request: Request) {
  let db: ReturnType<typeof getDatabase> | undefined
  const files = getStore({ name: 'docmind-originals', consistency: 'strong' })
  return route(request, {
    query: async (text, params) => {
      db ??= getDatabase()
      if (db.driver === 'serverless') return db.httpClient.query(text, params ?? [])
      return (await db.pool.query(text, params)).rows
    },
    identity: getUser,
    files: {
      put: (k, v) => files.set(k, v),
      read: (k) => files.get(k, { type: 'arrayBuffer' }),
      remove: (k) => files.delete(k),
    },
  })
}
export const config: Config = {
  path: '/api/*',
  method: 'POST',
  rateLimit: { action: 'rate_limit', aggregateBy: 'ip', windowSize: 60, windowLimit: 24 },
}
