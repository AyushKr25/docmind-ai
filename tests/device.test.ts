import { test } from 'node:test'
import assert from 'node:assert/strict'
// This test runs in its own Node test process. Provide the small browser surface
// needed to import the client without installing or starting a model runtime.
Object.defineProperty(globalThis, 'document', { value: { querySelector: () => null }, configurable: true })
let disposed = false
Object.defineProperty(globalThis, 'window', {
  configurable: true,
  value: {
    LanguageModel: {
      availability: async () => 'available',
      create: async () => ({
        prompt: async (s: string) => {
          assert.match(s, /Friday/)
          return 'Friday [1]'
        },
        destroy: () => {
          disposed = true
        },
      }),
    },
  },
})
const { ready, installed, onDevice } = await import('../src/device.ts')
const refs = [{ id: 'synthetic', name: 'notes.txt', page: 1, text: 'Our meeting is Friday.' }]
test('LM Studio only sends prompts to a selected loopback model', async (t) => {
  const calls: Array<{ url: string; options: RequestInit }> = []
  t.mock.method(globalThis, 'fetch', async (url: string, options: RequestInit) => {
    calls.push({ url, options })
    if (url.endsWith('/models'))
      return Response.json({ data: [{ id: 'example-local' }, { id: 'embed-1' }, { id: 'remote:cloud' }] })
    return Response.json({ choices: [{ message: { content: 'Friday [1]' } }] })
  })
  assert.deepEqual(await installed('studio'), ['example-local'])
  await assert.rejects(onDevice('studio', 'other-model', 'meeting', refs, ''), /no longer installed/)
  assert.equal(await onDevice('studio', 'example-local', 'meeting', refs, ''), 'Friday [1]')
  assert.equal(calls.filter((x) => x.options.method === 'POST').length, 1)
  assert.equal(calls.at(-1)!.url, 'http://127.0.0.1:1234/v1/chat/completions')
  assert.equal(JSON.parse(String(calls.at(-1)!.options.body)).model, 'example-local')
  assert.ok(calls.every((x) => x.options.credentials === 'omit' && x.options.redirect === 'error'))
})
test('Ollama remote entries excluded and no cloud fallback', async (t) => {
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    assert.equal(url, 'http://127.0.0.1:11434/api/tags')
    return Response.json({
      models: [
        { name: 'chat:latest' },
        { name: 'other', remote_host: 'example' },
        { name: 'huge:cloud' },
        { name: 'remote', remote_model: 'cloud' },
      ],
    })
  })
  assert.deepEqual(await installed('ollama'), ['chat:latest'])
  await assert.rejects(onDevice('ollama', 'other', 'meeting', refs, ''), /no longer installed/)
})
test('browser model releases the local session', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => {
    throw Error('no network expected')
  })
  assert.equal(await ready(), true)
  assert.equal(await onDevice('browser', 'On-device', 'meeting', refs, ''), 'Friday [1]')
  assert.ok(disposed)
})

test('Ollama offers the smallest download first and requests streamed answers', async (t) => {
  t.mock.method(globalThis, 'fetch', async (url: string, options: RequestInit) => {
    if (url.endsWith('/api/tags'))
      return Response.json({
        models: [
          { name: 'big', size: 19e9 },
          { name: 'small', size: 2e9 },
          { name: 'mid', size: 5e9 },
        ],
      })
    assert.equal(url, 'http://127.0.0.1:11434/api/chat')
    const body = JSON.parse(String(options.body))
    assert.equal(body.model, 'mid')
    assert.equal(body.stream, true)
    assert.equal(body.think, false)
    return Response.json({ message: { content: 'Friday [1]' }, done: true })
  })
  assert.deepEqual(await installed('ollama'), ['small', 'mid', 'big'])
  assert.equal(await onDevice('ollama', 'mid', 'meeting', refs, ''), 'Friday [1]')
})
