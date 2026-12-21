import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { account, requireUser, Problem, type Query } from './account.ts'
import { type AI } from './gateway.ts'
import {
  splitPages,
  MAX_FILES,
  MAX_CHARS,
  MAX_FILE_BYTES,
  DAILY_LIMIT,
  MONTH_LIMIT,
  excerpts,
  broad,
  type Source,
  type Passage,
  type Answer,
  type Turn,
} from '../src/core.ts'

export interface Services {
  local?: boolean
  query: Query
  ai: AI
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
})
const limits = () => [new Date().toISOString().slice(0, 10), new Date().toISOString().slice(0, 7)] as const
async function usage(query: Query) {
  const [day, month] = limits()
  const data = await query('SELECT * FROM usage_counts WHERE period IN ($1,$2)', [day, month])
  return {
    daily: data.find((d) => d.period === day)?.used || 0,
    monthly: data.find((d) => d.period === month)?.used || 0,
  }
}
async function reserve(query: Query) {
  const [row] = await query('SELECT reserve_request($1,$2,$3,$4) AS allowed', [
    ...limits(),
    DAILY_LIMIT,
    MONTH_LIMIT,
  ])
  return row.allowed as boolean
}
async function upload(req: Request, owner: string, { query, files, ai, local }: Services) {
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
  if (!local && !(await reserve(query)))
    throw new Problem(429, 'Cloud indexing limit reached. Use the guest workspace to work locally.')
  let vectors: number[][]
  try {
    vectors = await ai.embed(parts.map((x) => x.text))
  } catch (e) {
    logIssue('embedding', e)
    throw new Problem(
      503,
      local
        ? 'Unable to index. Start Ollama with llama3.2:3b installed.'
        : 'Cloud indexing is unavailable. Retry later or use guest mode.',
    )
  }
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
      JSON.stringify(parts.map((p, i) => ({ ...p, embedding: vectors[i] }))),
      MAX_FILES,
    ])
  } catch (e) {
    await files.remove(key)
    throw e
  }
  return doc
}

async function answer(owner: string, req: Request, { query, ai, local }: Services) {
  const { id, question, ids } = ask.parse(await req.json())
  const docs = (await query(
    'SELECT id,name,size,pages FROM documents WHERE owner=$1 AND id=ANY($2::uuid[])',
    [owner, ids],
  )) as Source[]
  if (docs.length !== ids.length)
    throw new Problem(404, 'Selected documents are unavailable. Refresh your workspace.')
  const [chat] = await query('SELECT turns,scope FROM chats WHERE owner=$1 AND id=$2', [owner, id])
  const prior = (chat?.turns || [])
    .slice(-2)
    .map((t: Turn) => t.question + '\n' + t.text.slice(0, 400))
    .join('\n')
    .slice(-1400)
  let result: Answer
  const fallback = (notice: string) => ({ ...excerpts(docs, question), notice })
  if (!local && !(await reserve(query))) {
    result = fallback('Cloud limit reached. Showing matching excerpts.')
  } else {
    try {
      const [vector] = await ai.embed([question])
      const refs = (await query(
        'SELECT d.id,d.name,p.page,p.body AS text FROM passages p JOIN documents d ON p.document=d.id WHERE d.owner=$1 AND d.id=ANY($2::uuid[]) ORDER BY p.embedding <=> $3::vector LIMIT 5',
        [owner, ids, JSON.stringify(vector)],
      )) as Passage[]
      if (broad(question)) {
        for (const d of docs)
          if (!refs.some((r) => r.id === d.id))
            refs.push({ id: d.id, name: d.name, ...splitPages(d.pages)[0] })
      }
      const text = await ai.chat(question, refs, prior)
      const markers = Array.from(text.matchAll(/\[(\d+)\]/g), (m) => Number(m[1]))
      if (!text || markers.some((n) => n < 1 || n > refs.length))
        result = fallback('Could not verify citations. Showing matching excerpts.')
      else if (!markers.length && !text.includes('couldn’t find'))
        result = fallback('No citations returned. Showing matching excerpts.')
      else result = { mode: 'ai', text, refs: markers.length ? refs : [] }
    } catch (e) {
      logIssue('answer', e)
      result = fallback('AI unavailable. Showing matching excerpts.')
    }
  }
  const turn = { ...result, question }
  const scope = [...new Set([...(chat?.scope || []), ...ids])]
  const turns = [...(chat?.turns || []), turn].slice(-20)
  await query('SELECT save_chat($1,$2,$3,$4)', [owner, id, JSON.stringify(turns), scope])
  return { chat: { id, turns, scope }, usage: await usage(query) }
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
    if (Number(req.headers.get('content-length')) > (action === 'upload' ? 4000000 : 8192))
      return json({ error: 'Request too large.' }, 413)
    const { query, files } = svc
    if (['signup', 'login', 'logout'].includes(action))
      return json({ ok: true }, 200, await account(query, req, action))
    const { owner, username } = await requireUser(query, req)
    if (action === 'workspace') {
      const docs = await query(
        'SELECT id,name,size,pages FROM documents WHERE owner=$1 ORDER BY created DESC',
        [owner],
      )
      const chats = await query(
        'SELECT id,turns,scope FROM chats WHERE owner=$1 ORDER BY updated DESC LIMIT 20',
        [owner],
      )
      return json({ username, docs, chats, usage: await usage(query) })
    }
    if (action === 'upload') return json({ doc: await upload(req, owner, svc), usage: await usage(query) })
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
