import { MAX_CHARS, MAX_FILE_BYTES, splitPages, type Page, type Source } from './core.ts'
async function pdf(bytes: Uint8Array) {
  const [engine, worker] = await Promise.all([
    import('pdfjs-dist'),
    import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
  ])
  engine.GlobalWorkerOptions.workerSrc = worker.default
  const task = engine.getDocument({
    data: bytes,
    isEvalSupported: false,
    useSystemFonts: true,
    disableFontFace: true,
  } as Parameters<typeof engine.getDocument>[0])
  const pages: Page[] = []
  try {
    const doc = await task.promise
    if (doc.numPages > 100) throw new Error('Please choose a PDF of 100 pages or fewer.')
    for (let page = 1; page <= doc.numPages; page++) {
      const p = await doc.getPage(page)
      const { items } = await p.getTextContent()
      const text = items.map((x) => ('str' in x ? x.str + (x.hasEOL ? '\n' : ' ') : '')).join('')
      pages.push({ page, text })
      p.cleanup()
    }
  } finally {
    await task.destroy()
  }
  return pages
}
async function docx(bytes: Uint8Array) {
  const { unzipSync, strFromU8 } = await import('fflate')
  const name = 'word/document.xml'
  const xml = unzipSync(bytes, { filter: (f) => f.name === name && f.originalSize < 5_000_000 })[name]
  if (!xml) throw new Error('This Word file cannot be read. Try exporting as text.')
  const doc = new DOMParser().parseFromString(strFromU8(xml), 'application/xml')
  const text = Array.from(doc.getElementsByTagNameNS('*', 'p'), (p) =>
    Array.from(p.getElementsByTagNameNS('*', 't'), (n) => n.textContent).join(''),
  ).join('\n')
  return [{ page: 1, text }]
}
export async function parseFile(file: File): Promise<Source> {
  if (!file.size || file.size > MAX_FILE_BYTES) throw new Error('Choose a non-empty file up to 3 MB.')
  const ext = file.name.toLowerCase().split('.').pop()
  if (!['pdf', 'docx', 'txt'].includes(ext || '')) throw new Error('Choose a PDF, DOCX or TXT file.')
  const bytes = new Uint8Array(await file.arrayBuffer())
  const raw =
    ext === 'pdf'
      ? await pdf(bytes)
      : ext === 'docx'
        ? await docx(bytes)
        : [{ page: 1, text: new TextDecoder('utf-8', { fatal: true }).decode(bytes) }]
  const pages = raw
    .map((p) => ({
      ...p,
      text: p.text
        .replace(/\0/g, '')
        .replace(/[ \t]+/g, ' ')
        .replace(/\n{3,}/g, '\n\n')
        .trim(),
    }))
    .filter((p) => p.text)
  if (!pages.length) throw new Error('No selectable text found. Scanned files need OCR first.')
  if (pages.reduce((n, p) => n + p.text.length, 0) > MAX_CHARS || splitPages(pages).length > 100)
    throw new Error('Please split this document into smaller files (60,000 characters each).')
  return { id: crypto.randomUUID(), name: file.name.slice(-150), size: file.size, pages }
}
