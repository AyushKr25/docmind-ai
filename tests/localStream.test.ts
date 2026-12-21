import { test } from 'node:test'
import assert from 'node:assert/strict'
import { localRequest } from '../src/localStream.ts'

function checkpoint() {
  let resolve!: () => void
  const promise = new Promise<void>((done) => {
    resolve = done
  })
  return { resolve, promise }
}
function stream() {
  let source!: ReadableStreamDefaultController<Uint8Array>
  const body = new ReadableStream<Uint8Array>({
    start(s) {
      source = s
    },
  })
  return {
    response: new Response(body),
    emit(line: string) {
      source.enqueue(new TextEncoder().encode(line + '\n'))
    },
    source,
  }
}
const event = (content: string, done = false) => JSON.stringify({ message: { content }, done })
test('Ollama handles slow starts and active answers beyond the former 160 second limit', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { response, emit } = stream()
  let signal!: AbortSignal
  t.mock.method(globalThis, 'fetch', async (_: string, opts: RequestInit) => {
    signal = opts.signal!
    return response
  })
  const first = checkpoint()
  const next = checkpoint()
  const progress: string[] = []
  const pending = localRequest(
    'ollama',
    { model: 'example', stream: true },
    {
      progress(text) {
        progress.push(text)
        if (text === 'June') first.resolve()
        else next.resolve()
      },
    },
  )
  t.mock.timers.tick(310000)
  assert.equal(signal.aborted, false)
  emit(event('June'))
  await first.promise
  t.mock.timers.tick(120000)
  emit(event(' 18'))
  await next.promise
  t.mock.timers.tick(120000)
  assert.equal(signal.aborted, false)
  emit(event(' [1]', true))
  assert.equal(await pending, 'June 18 [1]')
  assert.deepEqual(progress, ['June', 'June 18', 'June 18 [1]'])
  t.mock.timers.tick(700000)
  assert.equal(signal.aborted, false)
})
test('a stalled load and an interrupted answer produce distinct errors', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { response, emit, source } = stream()
  let loading = true
  t.mock.method(globalThis, 'fetch', (_: string, opts: RequestInit) => {
    const signal = opts.signal!
    if (loading)
      return new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)))
    signal.addEventListener('abort', () => source.error(signal.reason))
    return response
  })
  const load = localRequest('ollama', {})
  t.mock.timers.tick(600001)
  await assert.rejects(load, /10 minutes/)
  loading = false
  const first = checkpoint()
  const stalled = localRequest('ollama', {}, { progress: () => first.resolve() })
  emit(event('Start'))
  await first.promise
  t.mock.timers.tick(180001)
  await assert.rejects(stalled, /stopped responding for 3 minutes/)
})
test('stopping generation propagates the abort without returning an incomplete answer', async (t) => {
  const controller = new AbortController()
  const { response, emit, source } = stream()
  t.mock.method(globalThis, 'fetch', async (_: string, opts: RequestInit) => {
    const signal = opts.signal!
    signal.addEventListener('abort', () => source.error(signal.reason))
    return response
  })
  const answer = localRequest('ollama', {}, { signal: controller.signal, progress: () => controller.abort() })
  emit(event('Incomplete'))
  await assert.rejects(answer, { name: 'AbortError' })
})
test('multi-byte chunks and split tags expose only the visible model answer', async (t) => {
  const { response, source } = stream()
  t.mock.method(globalThis, 'fetch', async () => response)
  const progress: string[] = []
  const answer = localRequest('ollama', {}, { progress: (s) => progress.push(s) })
  const bytes = new TextEncoder().encode(
    [
      JSON.stringify({ message: { thinking: 'private' } }),
      event('<thi'),
      event('nk>hidden</th'),
      event('ink>Café'),
      event(' [1]', true),
    ].join('\r\n'),
  )
  for (const byte of bytes) source.enqueue(new Uint8Array([byte]))
  source.close()
  assert.equal(await answer, 'Café [1]')
  assert.ok(progress.every((s) => ['', 'Café', 'Café [1]'].includes(s)))
})
test('LM Studio handles SSE, multi-event chunks and a trailing completion event', async (t) => {
  const data = [
    ': ping',
    '',
    'data: {"choices":[{"delta":{"content":"Friday"}}]}',
    '',
    'data: {"choices":[{"delta":{"content":" [1]"}}]}',
    '',
    'data: [DONE]',
  ].join('\n')
  t.mock.method(globalThis, 'fetch', async () => new Response(data))
  assert.equal(await localRequest('studio', {}), 'Friday [1]')
})
test('errors distinguish missing memory, malformed responses, dropped replies and empty results', async (t) => {
  const responses = [
    Response.json({ error: 'model requires more system memory' }, { status: 500 }),
    new Response('not json'),
    new Response(event('unfinished')),
    new Response(event('', true)),
    new Response('{"error":"out of memory"}\n'),
    new Response('{"message":{"thinking":"private"},"done":true,"done_reason":"length"}'),
  ]
  t.mock.method(globalThis, 'fetch', async () => responses.shift())
  for (const error of [
    /free memory/,
    /unreadable/,
    /before the answer was complete/,
    /without returning answer/,
    /free memory/,
    /output limit/,
  ])
    await assert.rejects(localRequest('ollama', {}), error)
})
