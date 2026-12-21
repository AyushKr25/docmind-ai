import { get, set, del } from 'idb-keyval'
import type { Workspace, Source, Chat } from './core.ts'
import { samples } from './samples.ts'
export const key = 'docmind-guest-v1'
export const guest = async (): Promise<Workspace> => (await get(key)) ?? { docs: samples, chats: [] }
export const persist = (work: Workspace) => set(key, work)
export const original = (doc: Source, file?: File) => (file ? set(doc.id, file) : del(doc.id))
export async function api<T>(path: string, data: unknown = {}): Promise<T> {
  const response = await fetch('/api/' + path, {
    method: 'POST',
    headers: { 'X-DocMind': '1' },
    redirect: 'error',
    cache: 'no-store',
    body: data instanceof FormData ? data : JSON.stringify(data),
  })
  if (path === 'download' && response.ok) return (await response.blob()) as T
  if (!response.headers.get('content-type')?.includes('application/json'))
    throw Error(
      response.status === 429
        ? 'Too many requests. Wait one minute.'
        : 'Cloud features require the deployed Netlify app.',
    )
  const result = await response.json()
  if (!response.ok) throw Error(result.error || 'Try again in a moment.')
  return result
}
export type Cloud = Workspace & { username: string }
export const workspace = () => api<Cloud>('workspace')
export async function download(doc: Source, cloud: boolean) {
  const blob = doc.sample
    ? new Blob([doc.pages.map((x) => x.text).join('\n\n')], { type: 'text/plain' })
    : cloud
      ? await api<Blob>('download', { id: doc.id })
      : await get<Blob>(doc.id)
  if (!blob) throw Error('Original no longer available.')
  saveBlob(blob, doc.sample ? doc.name.replace(/\.\w+$/, '.txt') : doc.name)
}
function saveBlob(blob: Blob, name: string) {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(blob)
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 3000)
}
export const exportChat = (chat: Chat) =>
  saveBlob(
    new Blob(
      [
        chat.turns
          .map(
            (t) =>
              t.question +
              '\n\n' +
              t.text +
              '\n\n' +
              t.refs
                .map(
                  (r, i) =>
                    '[' + (i + 1) + '] ' + r.name + ' · ' + locationText(r.name, r.page) + '\n' + r.text,
                )
                .join('\n'),
          )
          .join('\n\n---\n\n'),
      ],
      { type: 'text/plain' },
    ),
    'DocMind chat.txt',
  )
export const locationText = (name: string, n: number) =>
  name.toLowerCase().endsWith('.pdf') ? 'Page ' + n : 'Text'
