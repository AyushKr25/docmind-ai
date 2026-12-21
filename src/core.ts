export const MAX_CHARS = 60000
export const MAX_FILES = 10
export const MAX_FILE_BYTES = 3 * 1024 * 1024
export const DAILY_LIMIT = 20
export const MONTH_LIMIT = 140
export type Page = { page: number; text: string }
export type Source = { id: string; name: string; pages: Page[]; size: number; sample?: boolean }
export type Passage = Page & { id: string; name: string }
export type Answer = { text: string; refs: Passage[]; mode: 'excerpts' | 'ai' | 'device'; notice?: string }
export type Turn = Answer & { question: string }
export type Chat = { id: string; turns: Turn[]; scope: string[] }
export type Workspace = { docs: Source[]; chats: Chat[] }
export type Usage = { daily: number; monthly: number }
export function splitPages(pages: Page[]) {
  const result: Page[] = []
  for (const { page, text } of pages) {
    let tail = text.trim()
    while (tail) {
      let end = tail.length
      if (end > 1100) {
        end = Math.max(tail.lastIndexOf('. ', 1100) + 1, tail.lastIndexOf('\n', 1100))
        if (end < 600) end = tail.lastIndexOf(' ', 1100)
        if (end < 600) end = 1100
      }
      result.push({ page, text: tail.slice(0, end).trim() })
      tail = tail.slice(end).trim()
    }
  }
  return result
}

const stop = new Set(
  'a an and are as at be by can could did do does for from give have how i in is it me my of on or our should show tell that the their there these they this to us was we were what when where which who why will with would you your document documents file files please find list about across explain per has had much many'.split(
    ' ',
  ),
)
function terms(v: string) {
  return [
    ...new Set(
      (v.toLowerCase().match(/[\p{L}\d]+/gu) || [])
        .filter((t) => !stop.has(t))
        .map((t) => t.replace(/(ing|ed|es|s)$/, '').replace(/e$/, '')),
    ),
  ]
}
export const broad = (q: string) =>
  /\b(summari[zs]e|summary|overview|key (points|takeaways|ideas)|highlights|recap|compare|briefing)\b/i.test(
    q,
  )
export function excerpts(docs: Source[], question: string): Answer {
  const words = terms(question),
    all = broad(question)
  const ranked = docs
    .flatMap((d) =>
      splitPages(d.pages).flatMap((p) => {
        return p.text
          .split(/(?<=[.?!])\s+|\n+/)
          .map((line, i) => {
            const tokens = terms(line)
            const hits = words.filter((w) => tokens.includes(w))
            const score = hits.length * 10 + hits.filter((t) => t.length > 4).length - i * 0.01
            return { line, score, ref: { id: d.id, name: d.name, ...p } }
          })
          .filter((x) => x.line.trim() && (all || x.score > 0))
      }),
    )
    .sort((a, b) => b.score - a.score)
  const seen = new Set<string>()
  const refs: Passage[] = []
  const picks: string[] = []
  for (const row of ranked) {
    if (seen.has(row.line) || (all && docs.length > 1 && refs.some((s) => s.id === row.ref.id))) continue
    if (!all && row.score < ranked[0].score * 0.55) continue
    seen.add(row.line)
    let n = refs.findIndex((r) => r.id === row.ref.id && r.page === row.ref.page && r.text === row.ref.text)
    if (n === -1) n = refs.push(row.ref) - 1
    picks.push(row.line + ' [' + (n + 1) + ']')
    if (picks.length === 4) break
  }
  return {
    mode: 'excerpts',
    refs,
    text: picks.length
      ? picks.join('\n\n')
      : 'I couldn’t find that in the selected sources. Try a keyword from the document or add another source.',
  }
}
export function purge(work: Workspace, id: string): Workspace {
  return {
    docs: work.docs.filter((d) => d.id !== id),
    chats: work.chats.filter((c) => !c.scope.includes(id)),
  }
}
