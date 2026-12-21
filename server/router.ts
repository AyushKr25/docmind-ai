import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { account, googleAccount, requireUser, Problem, type Query } from './account.ts'
import { listModels, connection, modelId, apiChoice, generate } from './gateway.ts'
import { features, rank, cover, cited, services } from '../src/models.ts'
import {
  splitPages,
  MAX_FILES,
  MAX_CHARS,
  MAX_FILE_BYTES,
  excerpts,
  type Source,
  type Passage,
  type Answer,
  type Turn,
} from '../src/core.ts'

export interface Services {
  identity?: () => Promise<{ id: string; provider?: string; email?: string } | null>
  query: Query
  files: {
    put: (key: string, bytes: ArrayBuffer) => Promise<unknown>
    read: (key: string) => Promise<ArrayBuffer | null>
    remove: (key: string) => Promise<unknown>
  }
}
const pages = z
  .array(z.object({ page: z.number().int().min(1).max(100), text: z.string().trim().min(1).max(MAX_CHARS) }))
  .min(1)
  .max(100)
const ask = z.object({
  question: z.string().trim().min(1).max(600),
  ids: z.array(z.uuid()).min(1).max(MAX_FILES),
  id: z.uuid(),
  engine: z
    .union([
      apiChoice,
      z.object({ provider: z.literal('search') }),
      z.object({
        provider: z.enum(['ollama', 'studio', 'browser']),
        model: modelId,
        text: z.string().max(8000),
      }),
    ])
    .default({ provider: 'search' }),
})
function indexed(pages: Source['pages']) {
  return JSON.stringify(splitPages(pages).map((p) => ({ ...p, embedding: features(p.text) })))
}
async function upload(req: Request, owner: string, { query, files }: Services) {
  const data = await req.formData()
  const file = data.get('file')
  if (
    !(file instanceof File) ||
    !file.size ||
    file.size > MAX_FILE_BYTES ||
    !/\.(pdf|docx|txt)$/i.test(file.name)
  )
    throw new Problem(400, 'Use a PDF, DOCX or TXT up to 3 MB.')
  const content = pages.parse(JSON.parse(String(data.get('pages'))))
  const parts = splitPages(content)
  if (content.reduce((s, p) => s + p.text.length, 0) > MAX_CHARS || parts.length > 100)
    throw new Problem(400, 'Choose a shorter document.')
  const [count] = await query('SELECT count(*) AS n FROM documents WHERE owner=$1', [owner])
  if (+count.n >= MAX_FILES) throw new Problem(409, 'Remove a document first.')
  const doc: Source = { id: randomUUID(), name: file.name.slice(-150), size: file.size, pages: content }
  const key = owner + '/' + doc.id
  await files.put(key, await file.arrayBuffer())
  try {
    await query('SELECT save_document($1,$2,$3,$4,$5,$6,$7)', [
      owner,
      doc.id,
      doc.name,
      doc.size,
      JSON.stringify(content),
      indexed(content),
      MAX_FILES,
    ])
  } catch (e) {
    await files.remove(key)
    throw e
  }
  return doc
}

async function answer(owner: string, req: Request, { query }: Services) {
  const { id, question, ids, engine } = ask.parse(await req.json())
  const docs = (await query(
    'SELECT id,name,size,pages,local_index FROM documents WHERE owner=$1 AND id=ANY($2::uuid[]) ORDER BY id',
    [owner, ids],
  )) as (Source & { local_index: boolean })[]
  if (docs.length !== ids.length)
    throw new Problem(404, 'Selected documents are unavailable. Refresh your workspace.')
  const [chat] = await query('SELECT turns,scope FROM chats WHERE owner=$1 AND id=$2', [owner, id])
  const prior = (chat?.scope.every((id: string) => ids.includes(id)) ? chat.turns : [])
    .slice(-2)
    .map((t: Turn) => t.question + '\n' + t.text.slice(0, 400))
    .join('\n')
    .slice(-1400)
  let result: Answer
  if (engine.provider === 'search') result = excerpts(docs, question)
  else if ('text' in engine) {
    const refs = rank(docs, question)
    result = cited(docs, question, refs, engine.text, services[engine.provider] + ' · ' + engine.model)
  } else {
    for (const d of docs)
      if (!d.local_index) await query('SELECT index_terms($1,$2,$3)', [owner, d.id, indexed(d.pages)])
    const refs = cover(
      docs,
      question,
      (await query(
        'SELECT d.id,d.name,p.page,p.body AS text FROM passages p JOIN documents d ON p.document=d.id WHERE d.owner=$1 AND d.id=ANY($2::uuid[]) ORDER BY p.embedding <=> $3::vector, d.id, p.page LIMIT 5',
        [owner, ids, JSON.stringify(features(question))],
      )) as Passage[],
    )
    const output = await generate(engine, question, refs, prior)
    result = cited(docs, question, refs, output, services[engine.provider] + ' · ' + engine.model)
  }
  const turn = { ...result, question }
  const scope = [...new Set([...(chat?.scope || []), ...ids])]
  const turns = [...(chat?.turns || []), turn].slice(-20)
  await query('SELECT save_chat($1,$2,$3,$4)', [owner, id, JSON.stringify(turns), scope])
  return { chat: { id, turns, scope } }
}

function logIssue(where: string, error: unknown) {
  const e = error as { name?: string; status?: number; code?: string }
  console.warn('DocMind', where, e?.name, e?.status, e?.code)
}
const headers = { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' }
const json = (data: unknown, status = 200, cookie?: string) =>
  Response.json(data, { status, headers: { ...headers, ...(cookie ? { 'Set-Cookie': cookie } : {}) } })
export async function route(req: Request, svc: Services) {
  try {
    const url = new URL(req.url)
    const action = url.pathname.split('/').pop()!
    if (
      req.method !== 'POST' ||
      req.headers.get('origin') !== url.origin ||
      req.headers.get('x-docmind') !== '1'
    )
      return json({ error: 'Invalid request.' }, 403)
    if (Number(req.headers.get('content-length')) > (action === 'upload' ? 4000000 : 40000))
      return json({ error: 'Request too large.' }, 413)
    const { query, files } = svc
    if (action === 'google') {
      if (!svc.identity) throw new Problem(403, 'Google sign-in requires a Netlify deployment.')
      return json({ ok: true }, 200, await googleAccount(query, await svc.identity()))
    }
    if (['signup', 'login', 'logout'].includes(action))
      return json({ ok: true }, 200, await account(query, req, action))
    const { owner, username } = await requireUser(query, req)
    if (action === 'models') return json({ models: await listModels(connection.parse(await req.json())) })
    if (action === 'workspace') {
      const docs = await query(
        'SELECT id,name,size,pages FROM documents WHERE owner=$1 ORDER BY created DESC',
        [owner],
      )
      const chats = await query(
        'SELECT id,turns,scope FROM chats WHERE owner=$1 ORDER BY updated DESC LIMIT 20',
        [owner],
      )
      return json({ username, docs, chats })
    }
    if (action === 'upload') return json({ doc: await upload(req, owner, svc) })
    if (action === 'ask') return json(await answer(owner, req, svc))
    const { id } = z.object({ id: z.uuid() }).parse(await req.json())
    if (action === 'delete-chat') {
      await query('DELETE FROM chats WHERE owner=$1 AND id=$2', [owner, id])
      return json({ ok: true })
    }
    if (action === 'download' || action === 'delete-doc') {
      const [doc] = await query('SELECT id FROM documents WHERE owner=$1 AND id=$2', [owner, id])
      if (!doc) throw new Problem(404, 'Document not found.')
      const key = owner + '/' + id
      if (action === 'download') {
        const bytes = await files.read(key)
        if (!bytes) throw new Problem(404, 'Original unavailable.')
        return new Response(bytes, {
          headers: {
            ...headers,
            'Content-Type': 'application/octet-stream',
            'Content-Disposition': 'attachment',
          },
        })
      }
      await files.remove(key)
      await query(
        'WITH removed AS (DELETE FROM documents WHERE owner=$1 AND id=$2) DELETE FROM chats WHERE owner=$1 AND $2=ANY(scope)',
        [owner, id],
      )
      return json({ ok: true })
    }
    return json({ error: 'Unknown operation.' }, 404)
  } catch (e) {
    if (e instanceof Problem) return json({ error: e.message }, e.status)
    if (e instanceof SyntaxError || e instanceof z.ZodError)
      return json({ error: 'Please check the input and try again.' }, 400)
    logIssue('request', e)
    return json({ error: 'Workspace unavailable. Please retry in a moment.' }, 503)
  }
}
