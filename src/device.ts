import { instructions, prompt, type LocalProvider } from './models.ts'
import { localRequest, type Generation } from './localStream.ts'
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
export type InstalledModel = { id: string; bytes?: number }
export async function localModels(p: LocalProvider, signal?: AbortSignal): Promise<InstalledModel[]> {
  const data = await localRequest(p, undefined, { signal })
  const rows = p === 'ollama' ? data?.models : data?.data
  if (!Array.isArray(rows)) throw Error('The local server returned an invalid model list.')
  const found: InstalledModel[] = []
  for (const r of rows) {
    if (!r || r.remote_model || r.remote_host) continue
    const id = p === 'ollama' ? r.name : r.id
    if (
      typeof id !== 'string' ||
      !/^[a-zA-Z0-9_.:/@+\-]{1,150}$/.test(id) ||
      /(?:[:\-]cloud(?:$|[-:])|embed)/i.test(id)
    )
      continue
    const bytes = Number.isFinite(r.size) && r.size > 0 ? r.size : undefined
    found.push({ id, bytes })
  }
  return found.sort((a, b) => (a.bytes ?? Infinity) - (b.bytes ?? Infinity))
}
export async function installed(p: LocalProvider, signal?: AbortSignal) {
  return (await localModels(p, signal)).map((m) => m.id)
}
export async function onDevice(
  provider: LocalProvider | 'browser',
  model: string,
  q: string,
  refs: Passage[],
  prior: string,
  options: Generation = {},
): Promise<string> {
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
  if (!(await installed(provider, options.signal)).includes(model))
    throw Error('That model is no longer installed. Choose another local model.')
  const messages = [
    { role: 'system', content: instructions },
    { role: 'user', content },
  ]
  // Keep the smaller context for short questions, especially on shared-memory GPUs.
  const num_ctx = content.length <= 3800 ? 4096 : 8192
  return localRequest(
    provider,
    provider === 'ollama'
      ? {
          model,
          stream: true,
          think: false,
          messages,
          options: { num_ctx, num_predict: 1536, temperature: 0.15 },
        }
      : { model, messages, stream: true, max_tokens: 1536, temperature: 0.15 },
    options,
  )
}
