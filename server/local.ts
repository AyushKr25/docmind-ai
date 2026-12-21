import { createServer } from 'node:http'
import { readFile, writeFile, mkdir, unlink, readdir } from 'node:fs/promises'
import { resolve, extname } from 'node:path'
import { homedir } from 'node:os'
import { PGlite } from '@electric-sql/pglite'
import { vector } from '@electric-sql/pglite-pgvector'
import { route, type Services } from './router.ts'
import { instructions, type AI } from './gateway.ts'

const root = resolve(process.env.LOCALAPPDATA || homedir(), '.docmind-ai')
const port = 4188
const host = '127.0.0.1'
const origin = 'http://' + host + ':' + port
const model = 'llama3.2:3b'
const folder = resolve(root, 'originals')
await mkdir(folder, { recursive: true, mode: 0o700 })
const db = new PGlite(resolve(root, 'pgdata'), { extensions: { vector } })
await db.exec('CREATE TABLE IF NOT EXISTS local_migrations(filename text primary key)')
const migrations = 'netlify/database/migrations/'
for (const name of (await readdir(migrations)).filter((f) => f.endsWith('.sql')).sort()) {
  if ((await db.query('SELECT 1 FROM local_migrations WHERE filename=$1', [name])).rows.length) continue
  const sql = await readFile(migrations + name, 'utf-8')
  await db.transaction(async (tx) => {
    await tx.exec(sql)
    await tx.query('INSERT INTO local_migrations VALUES ($1)', [name])
  })
}
async function ollama(endpoint: string, options: object) {
  const response = await fetch('http://127.0.0.1:11434/api/' + endpoint, {
    method: 'POST',
    body: JSON.stringify({ model, ...options }),
    headers: { 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(150000),
  })
  if (!response.ok) throw Error('Please start Ollama with llama3.2:3b installed.')
  return response.json()
}
const ai: AI = {
  async embed(inputs) {
    // Llama's local runner is generation-only. Map terms into a sparse
    // feature vector so local search needs no second model download.
    return inputs.map((text) => {
      const v = Array<number>(1536).fill(0)
      const terms = text.toLowerCase().match(/[\p{L}\p{N}]+/gu) || []
      for (const term of terms) {
        let index = 0
        for (const ch of term.replace(/(ing|es|s)$/, ''))
          index = (Math.imul(index, 31) + ch.charCodeAt(0)) >>> 0
        v[index % v.length] += term.length > 3 ? 1 : 0.2
      }
      if (!terms.length) v[0] = 1
      return v.map(Math.sqrt)
    })
  },
  async chat(question, refs, prior) {
    const r = await ollama('chat', {
      stream: false,
      options: { num_predict: 420, temperature: 0.1, num_ctx: 8192 },
      messages: [
        { role: 'system', content: instructions },
        {
          role: 'user',
          content: JSON.stringify({
            question,
            prior,
            passages: refs.map((p, i) => ({ index: i + 1, text: p.text.slice(0, 1000) })).slice(0, 6),
          }),
        },
      ],
    })
    return r.message.content.trim()
  },
}
const pathFor = (key: string) => resolve(folder, key.replace('/', '-'))
const services: Services = {
  query: async (sql, args) => (await db.query<Record<string, unknown>>(sql, args)).rows,
  ai,
  local: true,
  files: {
    put: (k, v) => writeFile(pathFor(k), new Uint8Array(v), { mode: 0o600 }),
    remove: (k) => unlink(pathFor(k)),
    read: async (k) => new Uint8Array(await readFile(pathFor(k))).buffer,
  },
}
const mime: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
}
const server = createServer(async (req, res) => {
  try {
    if (req.headers.host !== host + ':' + port) {
      res.writeHead(403).end()
      return
    }
    const url = new URL(req.url || '/', origin)
    if (url.pathname.startsWith('/api/')) {
      if (req.method !== 'POST' || req.headers.origin !== origin) {
        res.writeHead(403).end()
        return
      }
      const buffers: Buffer[] = []
      let total = 0
      for await (const buf of req) {
        total += buf.length
        if (total > 4000000) {
          res.writeHead(413).end()
          return
        }
        buffers.push(buf)
      }
      const response = await route(
        new Request(url, {
          method: 'POST',
          body: Buffer.concat(buffers),
          headers: req.headers as Record<string, string>,
        }),
        services,
      )
      res.writeHead(response.status, Object.fromEntries(response.headers.entries()))
      res.end(new Uint8Array(await response.arrayBuffer()))
      return
    }
    const file = url.pathname === '/' ? '/index.html' : url.pathname
    if (!/^\/(index\.html|book\.svg|mark\.svg|assets\/[\w.-]+)$/.test(file)) {
      res.writeHead(404).end()
      return
    }
    const data = await readFile('dist' + file)
    res.setHeader('Content-Type', mime[extname(file)] || 'application/octet-stream')
    res.setHeader('X-Frame-Options', 'DENY')
    res.setHeader('Cache-Control', 'no-store')
    res.end(
      file === '/index.html'
        ? data.toString().replace('<head>', '<head><meta name="docmind-local" content="true">')
        : data,
    )
  } catch {
    res.writeHead(500).end()
  }
})
server.listen(port, host, () => console.log('DocMind with Ollama ready at ' + origin))
async function stop() {
  server.close()
  await db.close()
  process.exit()
}
process.once('SIGINT', stop)
process.once('SIGTERM', stop)
