import { z } from 'zod'
import type { Passage } from '../src/core.ts'
import { instructions, prompt, services, type ApiProvider } from '../src/models.ts'
import { Problem } from './account.ts'

export const modelId = z
  .string()
  .trim()
  .min(1)
  .max(150)
  .regex(/^[a-zA-Z0-9_.:/@+\-]+$/)
export const connection = z.object({
  provider: z.enum(['openai', 'anthropic', 'gemini']),
  key: z
    .string()
    .trim()
    .min(12)
    .max(1024)
    .regex(/^[\x21-\x7E]+$/),
})
export const apiChoice = connection
  .extend({ model: modelId })
  .refine(({ key, model }) => !model.includes(key) && !/^(sk-|AIza)/.test(model))
type Access = z.infer<typeof connection>
const roots: Record<ApiProvider, string> = {
  openai: 'https://api.openai.com/v1',
  anthropic: 'https://api.anthropic.com/v1',
  gemini: 'https://generativelanguage.googleapis.com/v1beta/openai',
}

// Only fixed provider origins. Never use environment credentials, follow
// redirects, record raw upstream errors or fall back to a different model.
async function call(
  { provider, key }: Access,
  path: 'models' | 'messages' | 'chat/completions',
  body?: object,
) {
  const headers: Record<string, string> = { 'content-type': 'application/json' }
  if (provider === 'anthropic') {
    headers['x-api-key'] = key
    headers['anthropic-version'] = '2023-06-01'
  } else headers.authorization = 'Bearer ' + key
  const label = services[provider]
  let response: Response
  try {
    response = await fetch(roots[provider] + '/' + path, {
      method: body ? 'POST' : 'GET',
      redirect: 'error',
      cache: 'no-store',
      headers,
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(40000),
    })
  } catch {
    throw new Problem(502, label + ' did not respond. Check the provider before retrying.')
  }
  if (!response.ok) {
    if ([401, 403].includes(response.status))
      throw new Problem(400, label + ' rejected your key or model access. Check API permissions.')
    if ([402, 429].includes(response.status))
      throw new Problem(429, label + ' reports a rate or billing limit. Check your API quota.')
    throw new Problem(
      502,
      label + ' could not complete this request. Check model compatibility and API access.',
    )
  }
  try {
    return await response.json()
  } catch {
    throw new Problem(502, label + ' returned an unreadable response.')
  }
}
export async function listModels(c: Access) {
  const data = await call(c, 'models')
  const ids = z.array(z.object({ id: z.string() })).safeParse(data?.data)
  if (!ids.success) throw new Problem(502, 'Model discovery is unavailable. Enter a chat model ID manually.')
  return ids.data
    .map(({ id }) => id.replace(/^models\//, ''))
    .filter(
      (id) =>
        modelId.safeParse(id).success &&
        !id.includes(c.key) &&
        !/(embedding|whisper|tts|moderation|transcri|image|dall-e|realtime|audio|video|^veo|^sora)/i.test(id),
    )
    .sort()
}
export async function generate(
  c: z.infer<typeof apiChoice>,
  question: string,
  refs: Passage[],
  prior: string,
) {
  const content = prompt(question, refs, prior)
  const model = c.model
  let answer: unknown
  if (c.provider === 'anthropic') {
    const data = await call(c, 'messages', {
      model,
      max_tokens: 1024,
      system: instructions,
      messages: [{ role: 'user', content }],
    })
    answer = data.content
      ?.filter((p: { type: string }) => p.type === 'text')
      .map((p: { text: string }) => p.text)
      .join('\n')
  } else {
    const data = await call(c, 'chat/completions', {
      model,
      ...(c.provider === 'openai' ? { max_completion_tokens: 1600 } : { max_tokens: 1600 }),
      messages: [
        { role: 'system', content: instructions },
        { role: 'user', content },
      ],
    })
    answer = data.choices?.[0]?.message?.content
  }
  if (typeof answer !== 'string' || !answer.trim() || answer.includes(c.key))
    throw new Problem(502, 'No answer text returned. Try a different chat model.')
  return answer
}
