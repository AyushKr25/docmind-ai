import { services, type LocalProvider } from './models.ts'

export type Generation = {
  signal?: AbortSignal
  progress?: (answer: string) => void
}

class LocalError extends Error {}
const malformed = () =>
  new LocalError('The local server returned an unreadable reply. Check that a chat model is loaded.')
function failed(p: LocalProvider, status: number, detail: unknown) {
  const name = services[p]
  const message = typeof detail === 'string' ? detail : ''
  if (
    /out of memory|requires more .*memory|allocation failed|insufficient memory|failed to allocate/i.test(
      message,
    )
  )
    return new LocalError(
      'There is not enough free memory for this model. Close unused apps or choose a smaller model.',
    )
  if (/context length|context window|too many tokens|context size/i.test(message))
    return new LocalError(
      'This model could not fit the selected text. Select fewer sources or increase its context window.',
    )
  if (status === 403 || status === 401)
    return new LocalError(name + ' denied access. Check permissions under Choose model → Local model.')
  if (status === 404)
    return new LocalError('The model or chat endpoint was not found. Refresh the installed models list.')
  if (status === 429 || status === 503)
    return new LocalError(name + ' is busy. Wait for the current task to finish or choose a smaller model.')
  return new LocalError(
    name +
      ' could not run the model' +
      (status ? ' (HTTP ' + status + ')' : '') +
      '. Check its server logs or try a smaller model.',
  )
}
function parse(s: string) {
  try {
    return JSON.parse(s)
  } catch {
    throw malformed()
  }
}
// Only expose final answer fields. Older servers sometimes include inline
// reasoning tags in the content, including tags split across two chunks.
function visible(raw: string) {
  return raw
    .replace(/<(think|thinking|reasoning)>[\s\S]*?(?:<\/\1>|$)/gi, '')
    .replace(/<[^>]*$/, '')
    .trimStart()
}
async function readAnswer(
  p: LocalProvider,
  res: Response,
  activity: () => void,
  update?: Generation['progress'],
) {
  if (!res.body) throw malformed()
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader()
  let buffer = '',
    raw = '',
    last = '',
    complete = false,
    limited = false,
    started = false
  function accept(line: string) {
    let part = line.trim()
    if (!part || part.startsWith(':') || part.startsWith('event:')) return
    const sse = part.startsWith('data:')
    if (sse) part = part.slice(5).trim()
    if (!part) return
    if (part === '[DONE]') {
      complete = true
      return
    }
    const event = parse(part)
    if (!event || typeof event !== 'object') throw malformed()
    if (event.error) throw failed(p, 0, event.error.message ?? event.error)
    const choice = event.choices?.[0]
    const content = event.message?.content ?? choice?.delta?.content ?? choice?.message?.content
    if (typeof content === 'string') raw += content
    if (raw.length > 65536) throw malformed()
    if (!started || content) {
      const text = visible(raw)
      if (!started || text !== last) update?.(text)
      started = true
      last = text
    }
    if (event.done === true || choice?.finish_reason != null || (!sse && choice?.message)) complete = true
    if (event.done_reason === 'length' || choice?.finish_reason === 'length') limited = true
  }
  try {
    while (!complete) {
      const { done, value } = await reader.read()
      if (done) {
        if (buffer.trim()) accept(buffer)
        break
      }
      activity()
      buffer += value
      const lines = buffer.split('\n')
      buffer = lines.pop()!
      if (buffer.length > 262144) throw malformed()
      for (const line of lines) {
        accept(line)
        if (complete) break
      }
    }
  } finally {
    await reader.cancel().catch(() => {})
  }
  if (!complete)
    throw new LocalError(
      services[p] + ' stopped before the answer was complete. Try again or choose a smaller model.',
    )
  const text = visible(raw).trim()
  if (!text)
    throw new LocalError(
      limited
        ? 'The model reached its output limit before answering. Ask for a shorter answer or choose a different model.'
        : 'The model finished without returning answer text. Try a different chat model.',
    )
  if (text.length > 8000) throw new LocalError('The answer was too long to save. Ask for a shorter answer.')
  return text
}
const loopback = { ollama: 'http://127.0.0.1:11434', studio: 'http://127.0.0.1:1234' }

// Limit time without progress, never the duration of an active generation.
export async function localRequest(p: LocalProvider, body?: object, options: Generation = {}) {
  const path =
    p === 'ollama' ? (body ? '/api/chat' : '/api/tags') : body ? '/v1/chat/completions' : '/v1/models'
  const controller = new AbortController()
  const cancel = () => controller.abort()
  const { signal, progress } = options
  signal?.throwIfAborted()
  signal?.addEventListener('abort', cancel, { once: true })
  let active = false
  let timer = setTimeout(cancel, body ? 600000 : 60000)
  function activity() {
    active = true
    clearTimeout(timer)
    timer = setTimeout(cancel, 180000)
  }
  try {
    const response = await fetch(loopback[p] + path, {
      redirect: 'error',
      credentials: 'omit',
      cache: 'no-store',
      method: body ? 'POST' : 'GET',
      headers: body ? { 'Content-Type': 'application/json' } : {},
      body: body ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    })
    if (!response.ok) {
      const data = await response.json().catch(() => null)
      throw failed(p, response.status, data?.error?.message ?? data?.error)
    }
    if (body) return await readAnswer(p, response, activity, progress)
    return parse(await response.text())
  } catch (e) {
    signal?.throwIfAborted()
    if (controller.signal.aborted)
      throw new LocalError(
        !body
          ? 'Model discovery timed out. Allow access to local apps in your browser and check ' +
              services[p] +
              ' is running.'
          : active
            ? 'The model stopped responding for 3 minutes. Try a smaller model or fewer sources.'
            : 'The model did not start within 10 minutes. Check available memory or try a smaller model.',
      )
    if (e instanceof LocalError) throw e
    if (active)
      throw new LocalError(
        'The connection to ' +
          services[p] +
          ' was interrupted during generation. Check the server and try again.',
      )
    throw new LocalError(
      'Cannot reach ' +
        services[p] +
        '. Check that it is running and allow access to local apps for this site. See Choose model → Local model.',
    )
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', cancel)
  }
}
