import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { vector } from '@electric-sql/pglite-pgvector'
import { excerpts, purge, splitPages } from '../src/core.ts'
import { cited, rank, features } from '../src/models.ts'
import { samples } from '../src/samples.ts'
import { route, type Services } from '../server/router.ts'

test('guest search cites actual pages and handles misses', () => {
  const answer = excerpts(samples, 'When is the public launch?')
  assert.match(answer.text, /June 18/)
  assert.equal(answer.refs[0].page, 2)
  assert.doesNotMatch(excerpts([samples[1]], 'launch').text, /June 18/)
  assert.equal(excerpts(samples, 'zebras').refs.length, 0)
  assert.equal(excerpts(samples, 'Summarize the key points').refs.length, 3)
})
test('chunks and removal preserve source boundaries', () => {
  const input = [{ page: 3, text: 'word '.repeat(1400).trim() }]
  const output = splitPages(input)
  assert.ok(output.every((x) => x.page === 3 && x.text.length <= 1100))
  assert.equal(output.map((x) => x.text).join(' '), input[0].text)
  const w = purge({ docs: samples, chats: [{ id: 'a', scope: ['brief'], turns: [] }] }, 'brief')
  assert.equal(w.docs.length, 2)
  assert.equal(w.chats.length, 0)
})
test('term ranking preserves citations and rejects invalid reference numbers', () => {
  const refs = rank(samples, 'When is the public launch?')
  assert.equal(refs[0].page, 2)
  assert.equal(features('an apple').length, 1536)
  assert.equal(cited(samples, 'launch', refs, 'June [1]', 'test').mode, 'ai')
  assert.equal(cited(samples, 'launch', refs, 'June [99]', 'test').mode, 'excerpts')
})
test('real SQL migrations, Google and password accounts, file isolation, model routing and deletion', async (t) => {
  const pg = new PGlite({ extensions: { vector } })
  t.after(() => pg.close())
  for (const name of ['001_workspace', '002_operations', '003_identity_and_search'])
    await pg.exec(readFileSync('netlify/database/migrations/' + name + '.sql', 'utf8'))
  const store = new Map<string, ArrayBuffer>()
  const services: Services = {
    query: async (text, params) => (await pg.query<Record<string, unknown>>(text, params)).rows,
    identity: async () => null,
    files: {
      put: async (k, v) => store.set(k, v),
      read: async (k) => store.get(k) ?? null,
      remove: async (k) => store.delete(k),
    },
  }
  const call = (action: string, data: unknown = {}, cookie = '', origin = 'https://docmind.test') =>
    route(
      new Request('https://docmind.test/api/' + action, {
        method: 'POST',
        headers: { origin, cookie, 'X-DocMind': '1' },
        body: data instanceof FormData ? data : JSON.stringify(data),
      }),
      services,
    )
  const key = 'test-only-' + crypto.randomUUID()
  const calls: Array<{ url: string; options: RequestInit }> = []
  let status = 200
  t.mock.method(globalThis, 'fetch', async (url: string, options: RequestInit) => {
    calls.push({ url, options })
    if (status !== 200) return new Response(key, { status })
    if (url.endsWith('/models'))
      return Response.json({ data: [{ id: 'models/example-chat' }, { id: 'embedding-1' }] })
    const text = 'Friday [1]'
    return Response.json(
      url.endsWith('/messages')
        ? { content: [{ type: 'text', text }] }
        : { choices: [{ message: { content: text } }] },
    )
  })
  const cred = { username: 'test_user', password: crypto.randomUUID() }
  const a = await call('signup', cred)
  assert.equal(a.status, 200)
  const cookie = a.headers.get('set-cookie')!.split(';')[0]
  assert.match(a.headers.get('set-cookie')!, /HttpOnly/)
  assert.equal((await call('workspace')).status, 401)
  assert.equal((await call('workspace', {}, cookie, 'https://elsewhere.test')).status, 403)
  assert.equal((await call('login', { ...cred, password: crypto.randomUUID() })).status, 401)
  assert.equal((await call('login', cred)).status, 200)
  const b = await call('signup', { ...cred, username: 'someone_else' })
  const other = b.headers.get('set-cookie')!.split(';')[0]
  const form = new FormData()
  const sentence = 'The meeting is on Friday.'
  form.set('file', new File([sentence], 'test.txt'))
  form.set('pages', JSON.stringify([{ page: 1, text: sentence }]))
  const result = await call('upload', form, cookie)
  assert.equal(result.status, 200)
  const { doc } = await result.json()
  const args = { id: crypto.randomUUID(), question: 'When is the meeting?', ids: [doc.id] }
  assert.equal((await call('ask', args, other)).status, 404)
  assert.equal((await call('download', { id: doc.id }, other)).status, 404)
  assert.equal((await call('delete-doc', { id: doc.id }, other)).status, 404)
  assert.equal(await (await call('download', { id: doc.id }, cookie)).text(), sentence)
  const res = await (await call('ask', args, cookie)).json()
  assert.equal(res.chat.turns[0].mode, 'excerpts')
  assert.equal(res.chat.turns[0].refs[0].id, doc.id)
  const identity = { provider: 'google', email: 'test_user@example.com', id: crypto.randomUUID() }
  assert.equal((await call('google', identity)).status, 401)
  services.identity = async () => ({ ...identity, provider: 'email' })
  assert.equal((await call('google', identity)).status, 401)
  services.identity = async () => identity
  const enterGoogle = async () =>
    (await call('google', { email: 'ignored@example.com' })).headers.get('set-cookie')!.split(';')[0]
  const google = await enterGoogle()
  const cloud = await (await call('workspace', {}, google)).json()
  assert.equal(cloud.username, identity.email)
  assert.equal(cloud.docs.length, 0)
  assert.equal((await call('download', { id: doc.id }, google)).status, 404)
  const gdoc = (await (await call('upload', form, google)).json()).doc
  await call('logout', {}, google)
  assert.equal((await call('workspace', {}, google)).status, 401)
  const again = await enterGoogle()
  assert.equal((await (await call('workspace', {}, again)).json()).docs[0].id, gdoc.id)
  services.identity = async () => ({ ...identity, id: crypto.randomUUID() })
  assert.equal((await (await call('workspace', {}, await enterGoogle())).json()).docs.length, 0)
  await call('delete-doc', { id: gdoc.id }, again)

  const engine = { provider: 'ollama', model: 'llama3.2:3b', text: 'Friday [1]' }
  const local = await (await call('ask', { ...args, engine }, cookie)).json()
  assert.match(local.chat.turns.at(-1).label, /Ollama/)
  assert.equal(local.chat.turns.at(-1).refs[0].id, doc.id)
  assert.equal((await call('models', { provider: 'openai', key })).status, 401)
  assert.equal((await call('models', { provider: 'unknown', key }, cookie)).status, 400)
  assert.equal(
    (await call('ask', { ...args, engine: { provider: 'openai', model: 'test' } }, cookie)).status,
    400,
  )
  assert.equal(
    (await call('ask', { ...args, engine: { provider: 'openai', model: key, key } }, cookie)).status,
    400,
  )
  assert.equal(calls.length, 0, 'indexing, search and local answers must not contact AI APIs')
  await pg.query('UPDATE documents SET local_index=false')
  for (const [provider, base] of Object.entries({
    openai: 'https://api.openai.com/v1',
    anthropic: 'https://api.anthropic.com/v1',
    gemini: 'https://generativelanguage.googleapis.com/v1beta/openai',
  })) {
    const auth = { provider, key }
    const models = await (await call('models', auth, cookie)).json()
    assert.deepEqual(models.models, ['example-chat'])
    assert.equal(calls.at(-1)?.url, base + '/models')
    const reply = await (
      await call('ask', { ...args, engine: { ...auth, model: 'example-chat' } }, cookie)
    ).json()
    assert.equal(reply.chat.turns.at(-1).text, 'Friday [1]')
    const { url, options } = calls.at(-1)!
    const headers = new Headers(options.headers)
    assert.equal(options.redirect, 'error')
    assert.equal(url, base + (provider === 'anthropic' ? '/messages' : '/chat/completions'))
    if (provider === 'anthropic') assert.equal(headers.get('x-api-key'), key)
    else assert.equal(headers.get('authorization'), 'Bearer ' + key)
    assert.ok(String(options.body).includes(sentence))
    assert.ok(!String(options.body).includes(key))
    assert.ok(!JSON.stringify(reply).includes(key))
  }
  assert.equal((await services.query('SELECT local_index FROM documents'))[0].local_index, true)
  assert.equal(calls.length, 6)
  status = 429
  const fail = await call(
    'ask',
    { ...args, engine: { provider: 'anthropic', model: 'example-chat', key } },
    cookie,
  )
  assert.equal(fail.status, 429)
  assert.ok(!(await fail.text()).includes(key))
  assert.equal(calls.length, 7, 'no retries or fallback on insufficient provider quota')
  assert.ok(!(await (await call('workspace', {}, cookie)).text()).includes(key))
  await call('delete-doc', { id: doc.id }, cookie)
  assert.equal(store.size, 0)
  const w = await (await call('workspace', {}, cookie)).json()
  assert.deepEqual(w.chats, [])
  assert.deepEqual(w.docs, [])
  assert.equal((await pg.query('SELECT * FROM passages')).rows.length, 0)
  await call('logout', {}, cookie)
  assert.equal((await call('workspace', {}, cookie)).status, 401)
})
