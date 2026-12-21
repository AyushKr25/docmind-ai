import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { vector } from '@electric-sql/pglite-pgvector'
import { excerpts, purge, splitPages, DAILY_LIMIT } from '../src/core.ts'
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
test('real SQL migrations, accounts, file isolation, retrieval, quotas and cascade deletion', async (t) => {
  const pg = new PGlite({ extensions: { vector } })
  t.after(() => pg.close())
  for (const name of ['001_workspace', '002_operations'])
    await pg.exec(readFileSync('netlify/database/migrations/' + name + '.sql', 'utf8'))
  const store = new Map<string, ArrayBuffer>()
  const services: Services = {
    query: async (text, params) => (await pg.query<Record<string, unknown>>(text, params)).rows,
    ai: {
      embed: async (inputs) => inputs.map(() => [1, ...Array(1535).fill(0)]),
      chat: async (_, ctx) => ctx[0].text + ' [1]',
    },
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
  assert.equal(res.chat.turns[0].mode, 'ai')
  assert.equal(res.chat.turns[0].refs[0].id, doc.id)
  assert.equal(res.usage.daily, 2)
  await pg.query('UPDATE usage_counts SET used=$1', [DAILY_LIMIT])
  const fallback = await (await call('ask', args, cookie)).json()
  assert.equal(fallback.chat.turns[1].mode, 'excerpts')
  assert.equal((await call('upload', form, cookie)).status, 429)
  await call('delete-doc', { id: doc.id }, cookie)
  assert.equal(store.size, 0)
  const w = await (await call('workspace', {}, cookie)).json()
  assert.deepEqual(w.chats, [])
  assert.deepEqual(w.docs, [])
  assert.equal((await pg.query('SELECT * FROM passages')).rows.length, 0)
  await call('logout', {}, cookie)
  assert.equal((await call('workspace', {}, cookie)).status, 401)
})
