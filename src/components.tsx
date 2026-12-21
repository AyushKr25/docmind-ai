import { useEffect, useRef, useState, type ReactNode } from 'react'
import {
  ArrowUpRight,
  Check,
  ChevronDown,
  Copy,
  FileText,
  FileType2,
  File,
  Download,
  X,
  Cloud,
  LockKeyhole,
  NotebookText,
  ScanSearch,
  CalendarDays,
  Trash2,
  BookOpen,
  Plus,
} from 'lucide-react'
import { local, preview } from './device.ts'
import Markdown from 'react-markdown'
import { DAILY_LIMIT, MONTH_LIMIT, type Source, type Usage, type Turn, type Passage } from './core.ts'
import { locationText } from './client.ts'

export function Modal({ title, close, children }: { title: string; close: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const d = ref.current!
    d.showModal()
    return () => d.close()
  }, [])
  return (
    <dialog
      ref={ref}
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
      onClick={(e) => {
        if (e.target === ref.current) close()
      }}
      aria-label={title}
    >
      <div className="sheet">
        <header>
          <h2>{title}</h2>
          <button className="icon" aria-label="Close dialog" onClick={close}>
            <X />
          </button>
        </header>
        {children}
      </div>
    </dialog>
  )
}
export function FileIcon({ name }: { name: string }) {
  const type = name.split('.').pop()?.toLowerCase()
  const Icon = type === 'pdf' ? FileText : type === 'docx' ? FileType2 : File
  return (
    <span className={'file ' + type}>
      <Icon size={17} />
    </span>
  )
}
export function Auth({ submit, busy }: { submit: (method: string, data: object) => void; busy: boolean }) {
  const [signup, toggle] = useState(false)
  return (
    <>
      <p className="muted">
        {local
          ? 'Create a local account to use Ollama and save your files on this computer.'
          : 'Use cloud AI and sync your private documents and chats. Guest files stay on this device.'}
      </p>
      <form
        className="credentials"
        onSubmit={(e) => {
          e.preventDefault()
          submit(signup ? 'signup' : 'login', Object.fromEntries(new FormData(e.currentTarget)))
        }}
      >
        <label>
          Username
          <input
            required
            autoComplete="username"
            name="username"
            minLength={3}
            maxLength={32}
            pattern="[a-zA-Z0-9_\-]{3,32}"
            placeholder="e.g. alex_notes"
          />
        </label>
        <label>
          Password
          <input
            type="password"
            required
            name="password"
            minLength={12}
            maxLength={128}
            autoComplete={signup ? 'new-password' : 'current-password'}
            placeholder="At least 12 characters"
          />
        </label>
        {signup && (
          <small>
            Use a unique password and save it securely. This app has no email recovery.{' '}
            {local
              ? 'Processing stays on your computer.'
              : 'Cloud documents and questions are processed through Netlify AI Gateway.'}
          </small>
        )}
        <button className="primary" disabled={busy}>
          <LockKeyhole />
          {signup ? 'Create account' : 'Sign in'}
        </button>
      </form>
      <button className="switch" disabled={busy} onClick={() => toggle(!signup)}>
        {signup ? 'Have an account? Sign in' : 'New to DocMind? Create account'}
      </button>
    </>
  )
}
export function UsagePanel({ usage, signIn }: { usage?: Usage; signIn: () => void }) {
  return (
    <div className="info">
      {usage && local ? (
        <p>
          Your files and chats are saved on this computer. Ollama generates answers with Llama 3.2. Local
          processing uses no Netlify credits.
        </p>
      ) : usage ? (
        <>
          <p>
            Cloud uploads and questions share these limits across all DocMind users. Each attempt reserves one
            operation.
          </p>
          {[
            ['Today', usage.daily, DAILY_LIMIT],
            ['This month', usage.monthly, MONTH_LIMIT],
          ].map(([name, value, total]) => (
            <div key={name}>
              <strong>
                {name} · {value} of {total}
              </strong>
              <progress value={value} max={+total} />
            </div>
          ))}
          <small>
            Resets at midnight UTC. These counters track app requests, not Netlify billing credits. At the
            limit, answers switch to excerpts and uploads pause.
          </small>
          <p>
            Text is sent through Netlify AI Gateway for indexing and answers. Your original files and the last
            20 chats are saved in your account. Verify important answers against the sources.
          </p>
        </>
      ) : (
        <>
          <p>
            Guest mode stores your documents and chats in this browser. It searches for matching passages and
            quotes them directly. Clearing browser storage removes your guest workspace.
          </p>
          <p>
            {preview
              ? 'Cloud accounts are paused for this preview. If your browser already has an on-device language model, DocMind uses it for cited answers. Otherwise, try the full Ollama edition from the private project.'
              : local
                ? 'Sign in to run Llama 3.2 and vector search on your computer.'
                : 'Sign in for AI answers, semantic search and cloud storage. Guest files stay local until you upload them again while signed in.'}
          </p>
          {!preview && (
            <button className="primary" onClick={signIn}>
              <Cloud />
              Sign in for {local ? 'Ollama' : 'cloud AI'}
            </button>
          )}
        </>
      )}
    </div>
  )
}
export function Library({
  docs,
  view,
  remove,
  add,
}: {
  docs: Source[]
  view: (d: Source) => void
  remove: (d: Source) => void
  add: () => void
}) {
  return (
    <>
      <div className="library">
        {docs.map((d) => (
          <div className="row" key={d.id}>
            <button className="grow min-w-0" onClick={() => view(d)}>
              <FileIcon name={d.name} />
              <span className="truncate text-left">
                {d.name}
                <small className="block">
                  {d.sample ? 'Sample · ' : Math.ceil(d.size / 1024) + ' KB · '}
                  {d.pages.length === 1 ? '1 section' : d.pages.length + ' pages'}
                </small>
              </span>
            </button>
            <button className="icon" aria-label={'Remove ' + d.name} onClick={() => remove(d)}>
              <Trash2 />
            </button>
          </div>
        ))}
      </div>
      <button className="primary" onClick={add}>
        <Plus />
        Upload document
      </button>
    </>
  )
}
export function Preview({
  doc,
  passage,
  download,
}: {
  doc: Source
  passage?: Passage
  download: () => void
}) {
  const text = passage?.text
  const mark = useRef<HTMLElement>(null)
  useEffect(() => {
    mark.current?.scrollIntoView({ block: 'center' })
  }, [])
  return (
    <>
      <div className="row">
        <FileIcon name={doc.name} />
        <strong className="grow truncate">{doc.name}</strong>
        <button
          className="icon"
          title={doc.sample ? 'Save sample as text' : 'Download original'}
          onClick={download}
        >
          <Download />
        </button>
      </div>
      <article className="preview">
        {doc.pages.map((p) => {
          const start = text && p.page === passage.page ? p.text.indexOf(text) : -1
          return (
            <section key={p.page}>
              <small>{locationText(doc.name, p.page)}</small>
              <p>
                {start !== -1 && text ? (
                  <>
                    {p.text.slice(0, start)}
                    <mark ref={mark}>{text}</mark>
                    {p.text.slice(start + text.length)}
                  </>
                ) : (
                  p.text
                )}
              </p>
            </section>
          )
        })}
      </article>
    </>
  )
}

export function Suggestions({ docs, send }: { docs: Source[]; send: (s: string) => void }) {
  const onlySamples = docs.every((d) => d.sample)
  const has = (id: string) => onlySamples && docs.some((d) => d.id === id)
  const first = docs[0]
  if (!first) return null
  const question = first.pages[0].text.split(/[\s,.?!;:]+/).find((t) => /^[a-zA-Z]{6,20}$/.test(t))
  const items = [
    {
      icon: NotebookText,
      title: 'Summarize',
      text: has('brief') ? 'What are the goals of Atlas?' : 'Summarize the key points.',
    },
    {
      icon: ScanSearch,
      title: 'Find insights',
      text: has('research')
        ? 'What did users request?'
        : question
          ? 'What does the text say about “' + question + '”?'
          : 'What are the main ideas?',
    },
    {
      icon: CalendarDays,
      title: 'Key dates',
      text: has('notes') ? 'When is the public launch?' : 'Which dates are mentioned?',
    },
  ]
  return (
    <div className="ideas">
      {items.map(({ icon: Icon, title, text }) => (
        <button key={title} onClick={() => send(text)}>
          <span className="row">
            <i>
              <Icon size={18} />
            </i>
            <ArrowUpRight className="ml-auto" size={16} />
          </span>
          <b>{title}</b>
          <span>{text}</span>
        </button>
      ))}
    </div>
  )
}
export function Exchange({ turn, view }: { turn: Turn; view: (r: Passage) => void }) {
  const [copied, set] = useState(false)
  const cite = (n: number) => (
    <button className="citation" onClick={() => view(turn.refs[n - 1])}>
      {n}
    </button>
  )
  const rendered = turn.text.replace(/\[(\d+)\]/g, (full, n) =>
    turn.refs[+n - 1] ? '[' + n + '](#ref-' + n + ')' : full,
  )
  return (
    <article className="exchange">
      <div className="user">{turn.question}</div>
      <div className="response">
        <div className="row">
          <img src="/mark.svg" width={26} alt="" /> <b>DocMind AI</b>
          <small>
            {turn.mode === 'ai'
              ? local
                ? 'Llama 3.2'
                : 'Cloud AI'
              : turn.mode === 'device'
                ? 'On-device AI'
                : 'Source excerpts'}
          </small>
          <button
            className="icon ml-auto"
            title="Copy answer"
            onClick={async () => {
              await navigator.clipboard.writeText(turn.text)
              set(true)
              setTimeout(() => set(false), 1500)
            }}
          >
            {copied ? <Check /> : <Copy />}
          </button>
        </div>
        {turn.notice && <small role="status">{turn.notice}</small>}
        <div className="answer">
          {turn.mode !== 'excerpts' ? (
            <Markdown
              skipHtml
              components={{
                img: () => null,
                a: ({ href, children }) => {
                  const n = Number(href?.match(/^#ref-(\d+)$/)?.[1])
                  return turn.refs[n - 1] ? cite(n) : <>{children}</>
                },
              }}
            >
              {rendered}
            </Markdown>
          ) : (
            turn.text.split('\n\n').map((line, i) => {
              const n = Number(line.match(/\[(\d+)\]$/)?.[1])
              return (
                <p key={i}>
                  {n ? line.replace(/\[\d+\]$/, '') : line}
                  {n && turn.refs[n - 1] ? cite(n) : null}
                </p>
              )
            })
          )}
        </div>
        <div className="refs">
          {turn.refs.map(
            (r, i) =>
              turn.text.includes('[' + (i + 1) + ']') && (
                <button key={i} onClick={() => view(r)}>
                  <BookOpen size={14} />
                  <span className="truncate">{r.name}</span>
                  {/\.pdf$/i.test(r.name) && ' p. ' + r.page}
                </button>
              ),
          )}
        </div>
      </div>
    </article>
  )
}
export function SourceSelector({
  docs,
  selected,
  toggle,
  add,
}: {
  docs: Source[]
  selected: string[]
  toggle: (s?: string) => void
  add: () => void
}) {
  const [open, set] = useState(false)
  const el = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const close = (e: Event) => {
      if (!el.current?.contains(e.target as Node)) set(false)
    }
    document.addEventListener('pointerdown', close)
    return () => document.removeEventListener('pointerdown', close)
  }, [])
  return (
    <div
      className="picker relative"
      ref={el}
      onKeyDown={(e) => {
        if (e.key === 'Escape') set(false)
      }}
    >
      <button type="button" className="pick" aria-expanded={open} onClick={() => set(!open)}>
        <BookOpen size={16} />
        {selected.length === docs.length && docs.length
          ? 'All sources'
          : selected.length + ' source' + (selected.length !== 1 ? 's' : '')}
        <ChevronDown size={14} />
      </button>
      {open && (
        <div className="menu">
          <button type="button" onClick={() => toggle()}>
            {selected.length === docs.length ? 'Deselect all' : 'Select all'}
          </button>
          {docs.map((d) => (
            <button type="button" key={d.id} onClick={() => toggle(d.id)}>
              <FileIcon name={d.name} />
              <span className="truncate">{d.name}</span>
              {selected.includes(d.id) && <Check className="ml-auto" size={15} />}
            </button>
          ))}
          <button
            type="button"
            onClick={() => {
              set(false)
              add()
            }}
          >
            <Plus size={16} />
            Upload document
          </button>
        </div>
      )}
    </div>
  )
}
