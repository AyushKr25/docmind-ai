import { instructions, prompt, services, type LocalProvider } from './models.ts'
import type { Passage } from './core.ts'
export const local = !!document.querySelector('meta[name="docmind-local"]')
export const preview = !local && import.meta.env?.VITE_GUEST_PREVIEW === '1'
interface Session {
  prompt: (s: string) => Promise<string>
  destroy: () => void
}
const engine = (
  window as Window & {
    LanguageModel?: { availability: () => Promise<string>; create: () => Promise<Session> }
  }
).LanguageModel
export const ready = async () => (await engine?.availability().catch(() => null)) === 'available'
const loopback = { ollama: 'http://127.0.0.1:11434', studio: 'http://127.0.0.1:1234' }
async function request(provider: LocalProvider, path: string, body?: object) {
  try {
    const res = await fetch(loopback[provider] + path, {
      redirect: 'error',
      credentials: 'omit',
      cache: 'no-store',
      method: body ? 'POST' : 'GET',
      headers: body ? { 'Content-Type': 'application/json' } : {},
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(body ? 160000 : 12000),
    })
    if (!res.ok) throw Error()
    return await res.json()
  } catch {
    throw Error(
      'Cannot reach ' +
        services[provider] +
        ' on this device. Check the local server, model and origin settings under Choose model.',
    )
  }
}
export async function installed(p: LocalProvider): Promise<string[]> {
  const data = await request(p, p === 'ollama' ? '/api/tags' : '/v1/models')
  const rows = p === 'ollama' ? data.models : data.data
  if (!Array.isArray(rows)) throw Error('The local server returned an invalid list.')
  return rows
    .filter((r) => !r.remote_model && !r.remote_host)
    .map((r) => (p === 'ollama' ? r.name : r.id))
    .filter(
      (m): m is string =>
        typeof m === 'string' &&
        /^[a-zA-Z0-9_.:/@+\-]{1,150}$/.test(m) &&
        !/(?:[:\-]cloud(?:$|[-:])|embed)/i.test(m),
    )
}
export async function onDevice(
  provider: LocalProvider | 'browser',
  model: string,
  q: string,
  refs: Passage[],
  prior: string,
) {
  const content = prompt(q, refs, prior)
  if (provider === 'browser') {
    if (!engine || !(await ready()))
      throw Error('The browser model is no longer available. Choose another model.')
    const session = await engine.create()
    try {
      return await session.prompt(instructions + '\n' + content)
    } finally {
      session.destroy()
    }
  }
  if (!(await installed(provider)).includes(model))
    throw Error('That model is no longer installed. Choose another local model.')
  const messages = [
    { role: 'system', content: instructions },
    { role: 'user', content },
  ]
  const result =
    provider === 'ollama'
      ? await request(provider, '/api/chat', {
          model,
          stream: false,
          messages,
          options: { num_predict: 1024, temperature: 0.15, num_ctx: 8192 },
        })
      : await request(provider, '/v1/chat/completions', {
          model,
          messages,
          stream: false,
          max_tokens: 1024,
          temperature: 0.15,
        })
  const text = result.message?.content ?? result.choices?.[0]?.message?.content
  if (typeof text !== 'string' || !text.trim())
    throw Error('The selected model returned an empty answer. Try a different chat model.')
  return text.trim()
}
