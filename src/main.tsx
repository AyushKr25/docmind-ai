import { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import {
  Plus,
  PanelLeft,
  Search,
  LogOut,
  Files,
  Cloud,
  Paperclip,
  ArrowUp,
  X,
  Moon,
  Sun,
  MessageSquare,
  Check,
  FileUp,
  Download,
  Trash2,
  Monitor,
  UserRound,
  ChartNoAxesColumn,
  LoaderCircle,
  Sparkles,
  Square,
  CircleHelp,
  ChevronDown,
  TriangleAlert,
} from 'lucide-react'
import { excerpts, MAX_FILES, purge, type Chat, type Passage, type Source, type Workspace } from './core.ts'
import {
  guest,
  persist,
  original,
  api,
  workspace,
  download,
  exportChat,
  type Cloud as CloudData,
} from './client.ts'
import {
  Auth,
  Library,
  Modal,
  Preview,
  UsagePanel,
  FileIcon,
  Suggestions,
  Exchange,
  SourceSelector,
} from './components.tsx'
import { parseFile } from './files.ts'
import { local, preview, ready, onDevice } from './device.ts'
import { getSettings, oauthLogin, handleAuthCallback, logout as identityLogout } from '@netlify/identity'
import { type Choice, rank, cited, services } from './models.ts'
import { ModelPicker } from './ModelPicker.tsx'
import { samples } from './samples.ts'
import '@fontsource-variable/inter/index.css'
import './style.css'

type Dialog =
  | 'Sign in'
  | 'Choose model'
  | 'Documents'
  | 'Workspace & usage'
  | 'Search chats'
  | 'Upload documents'
  | 'Source preview'
  | 'Delete document?'
  | 'Delete chat?'

function App() {
  const [work, setWork] = useState<Workspace>({ docs: [], chats: [] })
  const { docs, chats } = work
  const [device, setDevice] = useState(false)
  const [username, setUser] = useState('')
  const [choice, setChoice] = useState<Choice>({ provider: 'search' })
  const [google, setGoogle] = useState(false)
  const hosted = !local && !preview && location.protocol === 'https:'
  const modelName =
    'model' in choice ? choice.model : choice.provider === 'browser' ? services.browser : 'Choose model'
  const [selected, choose] = useState<string[]>([])
  const [current, select] = useState('')
  const [dialog, modal] = useState<Dialog>()
  const [busy, wait] = useState('Loading workspace')
  const [error, alert] = useState('')
  const [pending, setPending] = useState('')
  const [generating, setGenerating] = useState<AbortController>()
  const [partial, setPartial] = useState('')
  const [elapsed, setElapsed] = useState(0)
  const follow = useRef(true)
  const [draft, type] = useState('')
  const [search, searchFor] = useState('')
  const [open, setOpen] = useState(() => innerWidth > 800)
  const [dark, theme] = useState(() => localStorage.getItem('dm-theme') === 'dark')
  const [doc, see] = useState<Source>()
  const [ref, highlight] = useState<Passage>()
  const [remove, removing] = useState<Chat>()
  const [drag, dragging] = useState(false)
  const chat = chats.find((c) => c.id === current)
  const filtered = chats.filter((c) =>
    c.turns.some((t) => (t.question + ' ' + t.text).toLowerCase().includes(search.toLowerCase())),
  )
  const picked = docs.filter((d) => selected.includes(d.id))
  const upload = useRef<HTMLInputElement>(null)
  const input = useRef<HTMLTextAreaElement>(null)
  const log = useRef<HTMLDivElement>(null)
  const lock = useRef(false)
  const show = (d?: Dialog) => {
    if (pending && d) return
    alert('')
    modal(d)
    searchFor('')
  }
  const close = () => {
    if (!busy) show()
  }
  const narrow = () => {
    if (innerWidth <= 800) setOpen(false)
  }
  const start = (id = '') => {
    if (busy) return
    follow.current = true
    select(id)
    type('')
    show()
    narrow()
    if (id) choose(chats.find((c) => c.id === id)?.scope ?? [])
    else choose(docs.map((d) => d.id))
    input.current?.focus()
  }
  const toggle = (id?: string) =>
    choose(
      !id
        ? selected.length === docs.length
          ? []
          : docs.map((d) => d.id)
        : selected.includes(id)
          ? selected.filter((x) => x !== id)
          : [...selected, id],
    )
  const view = (d: Source, p?: Passage) => {
    see(d)
    highlight(p)
    show('Source preview')
  }
  const add = () => show('Upload documents')

  async function run(label: string, fn: () => Promise<void>) {
    if (lock.current) return
    lock.current = true
    wait(label)
    alert('')
    try {
      await fn()
    } catch (e) {
      alert(e instanceof Error ? e.message : 'Please try again.')
    } finally {
      lock.current = false
      wait('')
      setPending('')
      setGenerating(undefined)
      setPartial('')
      setElapsed(0)
    }
  }
  function load(w: Workspace, cloud?: CloudData) {
    setWork({ docs: w.docs, chats: w.chats })
    choose(w.docs.map((d) => d.id))
    setUser(cloud?.username || '')
    setChoice({ provider: 'search' })
    select('')
    type('')
    see(undefined)
    highlight(undefined)
    removing(undefined)
    show()
  }
  useEffect(() => {
    run('Loading workspace', async () => {
      void ready().then(setDevice)
      if (hosted) {
        const started = Number(sessionStorage.getItem('dm-oauth'))
        sessionStorage.removeItem('dm-oauth')
        if (started && Date.now() - started < 900000) {
          try {
            if (new URLSearchParams(location.hash.slice(1)).has('error')) throw Error('Sign-in cancelled')
            const callback = await handleAuthCallback()
            if (callback?.type === 'oauth' && callback.user) {
              await api('google')
              localStorage.setItem('dm-cloud', 'google')
              notifySession()
            } else if (callback) throw Error('Google required')
          } catch {
            window.history.replaceState(null, '', location.pathname)
            await identityLogout().catch(() => {})
            load(await guest())
            alert('Google sign-in could not be completed. Please try again.')
            return
          }
        } else if (location.hash) window.history.replaceState(null, '', location.pathname)
      }
      if (!preview && localStorage.getItem('dm-cloud')) {
        try {
          const w = await workspace()
          load(w, w)
          return
        } catch {
          localStorage.removeItem('dm-cloud')
          load(await guest())
          alert('Could not resume your cloud session. Sign in again.')
          return
        }
      }
      load(await guest())
    })
  }, [])
  useEffect(() => {
    if (dialog === 'Sign in' && hosted && !google)
      void getSettings()
        .then((s) => setGoogle(!!s.providers.google))
        .catch(() => {})
  }, [dialog, hosted, google])
  useEffect(() => {
    const refresh = (e: StorageEvent) => {
      if (e.key === 'dm-session-change') location.reload()
    }
    window.addEventListener('storage', refresh)
    const resume = (e: PageTransitionEvent) => {
      if (e.persisted) location.reload()
    }
    window.addEventListener('pageshow', resume)
    return () => {
      window.removeEventListener('storage', refresh)
      window.removeEventListener('pageshow', resume)
    }
  }, [])
  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark)
    localStorage.setItem('dm-theme', dark ? 'dark' : 'light')
  }, [dark])
  useEffect(() => {
    if (log.current && follow.current) log.current.scrollTop = log.current.scrollHeight
  }, [chat, pending, dialog, partial])
  useEffect(() => {
    if (!generating) return
    const start = Date.now()
    const tick = window.setInterval(() => setElapsed(Math.floor((Date.now() - start) / 1000)), 1000)
    return () => clearInterval(tick)
  }, [generating])
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !dialog) narrow()
      if (!busy && (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        show('Search chats')
      }
      if (!busy && (e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 'o') {
        e.preventDefault()
        start()
      }
    }
    window.addEventListener('keydown', key)
    const mq = matchMedia('(max-width: 800px)')
    const change = () => setOpen(!mq.matches)
    mq.addEventListener('change', change)
    return () => {
      window.removeEventListener('keydown', key)
      mq.removeEventListener('change', change)
    }
  })
  useEffect(() => {
    const el = input.current
    if (el) {
      el.style.height = 'auto'
      el.style.height = Math.min(el.scrollHeight, 144) + 'px'
    }
  }, [draft])
  async function save(w: Workspace) {
    if (!username) await persist(w)
    setWork(w)
  }
  const notifySession = () => localStorage.setItem('dm-session-change', crypto.randomUUID())
  const login = (method: string, data: object) =>
    run('Opening workspace', async () => {
      if (method === 'google') {
        sessionStorage.setItem('dm-oauth', String(Date.now()))
        try {
          oauthLogin('google')
        } catch (e) {
          if (e instanceof Error && e.message === 'Redirecting to OAuth provider') return
          sessionStorage.removeItem('dm-oauth')
          throw Error('Could not start Google sign-in.')
        }
      }
      if (method === 'logout') setChoice({ provider: 'search' })
      await api(method, data)
      if (method === 'logout') {
        const wasGoogle = localStorage.getItem('dm-cloud') === 'google'
        localStorage.removeItem('dm-cloud')
        notifySession()
        if (wasGoogle) await identityLogout().catch(() => {})
        load(await guest())
        return
      }
      localStorage.setItem('dm-cloud', '1')
      notifySession()
      const w = await workspace()
      load(w, w)
      narrow()
    })
  function ingest(files: File[]) {
    if (!files.length) return
    run('Reading documents', async () => {
      if (docs.length + files.length > MAX_FILES)
        throw Error('A workspace holds up to 10 documents. Remove a file before adding more.')
      let next = docs
      for (const file of files) {
        if (next.some((d) => d.name === file.name && !d.sample))
          throw Error('A file named ' + file.name + ' already exists. Rename it or remove the old copy.')
        let d = await parseFile(file)
        if (username) {
          wait('Indexing document')
          const form = new FormData()
          form.set('file', file)
          form.set('pages', JSON.stringify(d.pages))
          const result = await api<{ doc: Source }>('upload', form)
          d = result.doc
        } else await original(d, file)
        next = [d, ...next]
        await save({ docs: next, chats })
        choose((old) => [...old.filter((id) => !docs.find((s) => s.id === id)?.sample), d.id])
      }
      show()
      select('')
      narrow()
      input.current?.focus()
    })
  }
  const deleteDoc = () =>
    run('Removing document', async () => {
      if (!doc) return
      if (username) await api('delete-doc', { id: doc.id })
      else if (!doc.sample) await original(doc)
      const w = purge(work, doc.id)
      await save(w)
      if (!w.chats.some((c) => c.id === current)) select('')
      choose(selected.filter((id) => id !== doc.id))
      show('Documents')
    })
  const deleteChat = () =>
    run('Removing chat', async () => {
      if (!remove) return
      if (username) await api('delete-chat', { id: remove.id })
      await save({ docs, chats: chats.filter((c) => c.id !== remove.id) })
      if (remove.id === current) select('')
      show()
    })
  function send(q: string) {
    const question = q.trim()
    if (!question || busy) return
    if (!picked.length) {
      if (!docs.length) add()
      else alert('Select a source first.')
      return
    }
    run(username ? 'Searching your documents' : 'Finding excerpts', async () => {
      const id = chat?.id || crypto.randomUUID()
      type('')
      follow.current = true
      setPending(question)
      narrow()
      try {
        let next: Chat
        const provider = choice.provider
        let engine: unknown = choice
        let answer
        if (provider === 'ollama' || provider === 'studio' || provider === 'browser') {
          const model = 'model' in choice ? choice.model : 'On-device'
          wait('Asking ' + services[provider])
          const refs = rank(picked, question)
          const prior = chat?.scope.every((id) => selected.includes(id))
            ? chat.turns
                .slice(-2)
                .map((t) => t.question + '\n' + t.text.slice(0, 400))
                .join('\n')
                .slice(-1400)
            : ''
          const controller = new AbortController()
          if (provider !== 'browser') {
            setGenerating(controller)
            wait('Starting ' + model)
          }
          const text = await onDevice(provider, model, question, refs, prior, {
            signal: controller.signal,
            progress: (answer) => {
              wait(answer ? 'Writing answer' : 'Generating answer')
              setPartial(answer)
            },
          })
          if (controller.signal.aborted) {
            type(question)
            return
          }
          setGenerating(undefined)
          wait('Saving answer')
          engine = { provider, model, text }
          if (!username) answer = cited(picked, question, refs, text, services[provider] + ' · ' + model)
        } else if ('key' in choice) {
          if (!username) throw Error('Sign in before connecting your API key.')
          wait('Asking ' + services[provider])
        }
        if (username) {
          const result = await api<{ chat: Chat }>('ask', { question, ids: selected, id, engine })
          next = result.chat
        } else {
          const turn = { question, ...(answer ?? excerpts(picked, question)) }
          next = {
            id,
            scope: [...new Set([...(chat?.scope || []), ...selected])],
            turns: [...(chat?.turns || []), turn].slice(-20),
          }
        }
        await save({ docs, chats: [next, ...chats.filter((c) => c.id !== id)].slice(0, 20) })
        select(id)
      } catch (e) {
        type(question)
        if (e instanceof DOMException && e.name === 'AbortError') return
        throw e
      }
    })
  }
  const history = (list: Chat[]) =>
    list.map((c) => (
      <div className={'history row ' + (c.id === current ? 'active' : '')} key={c.id}>
        <button disabled={!!busy} className="grow min-w-0" onClick={() => start(c.id)}>
          <MessageSquare size={16} />
          <span className="truncate">{c.turns[0].question}</span>
        </button>
        <button
          className="icon del"
          aria-label="Delete chat"
          onClick={() => {
            removing(c)
            show('Delete chat?')
          }}
        >
          <Trash2 size={15} />
        </button>
      </div>
    ))
  const warning = error && (
    <div className="warning" role="alert">
      <TriangleAlert size={17} />
      <span>{error}</span>
      <button aria-label="Dismiss error" className="icon" onClick={() => alert('')}>
        <X />
      </button>
    </div>
  )
  const working = busy && (
    <span className="working">
      <LoaderCircle className="animate-spin" size={17} />
      {busy}…
    </span>
  )
  const inChat = !!(chat || pending)
  const composer = (
    <form
      className="composer"
      onSubmit={(e) => {
        e.preventDefault()
        send(draft)
      }}
    >
      <textarea
        ref={input}
        rows={1}
        readOnly={!!pending}
        aria-label="Question"
        maxLength={600}
        placeholder="Ask a question about your documents…"
        value={draft}
        onChange={(e) => type(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault()
            send(draft)
          }
        }}
      />
      <div className="tools row">
        <button
          type="button"
          title="Attach a document"
          aria-label="Attach a document"
          className="attach icon"
          onClick={add}
        >
          <Paperclip />
        </button>
        <div className="rule" />
        <SourceSelector docs={docs} selected={selected} toggle={toggle} add={add} />
        <button
          type="button"
          className="mode ml-auto"
          disabled={!!busy}
          title={modelName}
          aria-label={
            'Choose model, current mode ' + (choice.provider === 'search' ? services.search : modelName)
          }
          onClick={() => show('Choose model')}
        >
          <Sparkles size={15} />
          <span className="truncate">{modelName}</span>
          <ChevronDown size={14} />
        </button>
        {/* Give Stop a separate DOM node so an abort cannot turn its click into a form submit. */}
        {generating ? (
          <button
            key="stop"
            type="button"
            className="send"
            aria-label="Stop generating"
            title="Stop generating"
            onClick={(e) => {
              e.preventDefault()
              generating.abort()
            }}
          >
            <Square size={14} fill="currentColor" />
          </button>
        ) : (
          <button
            key="send"
            type="submit"
            className="send"
            aria-label="Send question"
            disabled={!!busy || !draft.trim()}
          >
            <ArrowUp size={21} />
          </button>
        )}
      </div>
    </form>
  )
  return (
    <div
      className={'layout ' + (open ? 'open' : '')}
      onDragOver={(e) => {
        e.preventDefault()
        if (e.dataTransfer.types.includes('Files')) dragging(true)
      }}
      onDragLeave={(e) => {
        if (!e.relatedTarget) dragging(false)
      }}
      onDrop={(e) => {
        e.preventDefault()
        dragging(false)
        if (!dialog) ingest(Array.from(e.dataTransfer.files))
      }}
    >
      {open && <button aria-label="Close sidebar" className="veil" onClick={() => setOpen(false)} />}
      <aside>
        <div className="brand">
          <img width="34" src="/mark.svg" alt="" />
          DocMind <span>AI</span>
          <button className="icon ml-auto mobile" aria-label="Hide sidebar" onClick={() => setOpen(false)}>
            <X />
          </button>
        </div>
        <button className="primary new" onClick={() => start()} disabled={!!busy}>
          <Plus />
          New chat
        </button>
        <button className="nav" onClick={() => show('Search chats')}>
          <Search />
          Search chats<kbd className="ml-auto">Ctrl K</kbd>
        </button>
        <button className="nav" onClick={() => show('Documents')}>
          <Files />
          Documents<span className="count ml-auto">{docs.length}</span>
        </button>
        <div className="side-content">
          <div className="label">
            Sources{' '}
            <button className="icon ml-auto" onClick={add} title="Add documents" aria-label="Add documents">
              <Plus size={17} />
            </button>
          </div>
          {docs.map((d) => (
            <div className="source row" key={d.id}>
              <button className="grow min-w-0" title={'View ' + d.name} onClick={() => view(d)}>
                <FileIcon name={d.name} />
                <span className="truncate">{d.name}</span>
              </button>
              <button
                role="checkbox"
                aria-checked={selected.includes(d.id)}
                aria-label={'Select ' + d.name}
                className="check"
                onClick={() => toggle(d.id)}
              >
                {selected.includes(d.id) && <Check size={12} strokeWidth={3} />}
              </button>
            </div>
          ))}
          <button className="upload" onClick={add}>
            <FileUp size={16} />
            Upload documents
          </button>
          <div className="label recent">Recent chats</div>
          {chats.length ? history(chats) : <p className="empty">No chats yet</p>}
        </div>
        <button className="account" onClick={() => show('Workspace & usage')}>
          <span className="avatar">{username ? username[0].toUpperCase() : <UserRound size={18} />}</span>
          <span className="truncate">
            {username || 'Guest workspace'}
            <small>
              {username ? (local ? 'Local workspace' : 'Cloud workspace') : 'Saved on this device'}
            </small>
          </span>
          <ChartNoAxesColumn className="ml-auto" size={18} />
        </button>
      </aside>
      <main>
        <header className="top">
          <button
            className="icon"
            title="Toggle sidebar"
            aria-label="Toggle sidebar"
            onClick={() => setOpen(!open)}
          >
            <PanelLeft />
          </button>
          {!open && <img src="/mark.svg" width={26} alt="DocMind" />}
          <div className="rule" />
          <button className="title min-w-0" onClick={() => show('Search chats')}>
            <span className="truncate">{chat?.turns[0].question || 'New chat'}</span>
            <ChevronDown size={15} />
          </button>
          <div className="row ml-auto right">
            {chat && (
              <button
                className="icon"
                title="Export chat"
                aria-label="Export chat"
                onClick={() => exportChat(chat)}
              >
                <Download />
              </button>
            )}
            <button
              className="icon help"
              title="Workspace & usage"
              aria-label="Workspace and usage"
              onClick={() => show('Workspace & usage')}
            >
              <CircleHelp />
            </button>
            <button
              className="icon"
              aria-label="Toggle dark mode"
              title="Toggle dark mode"
              onClick={() => theme(!dark)}
            >
              {dark ? <Sun /> : <Moon />}
            </button>
            <button
              className="login"
              disabled={!!busy}
              onClick={() =>
                username ? login('logout', {}) : show(preview ? 'Workspace & usage' : 'Sign in')
              }
            >
              {username ? (
                <LogOut size={16} />
              ) : preview || local ? (
                <Monitor size={17} />
              ) : (
                <Cloud size={17} />
              )}
              {username ? 'Sign out' : preview ? 'Preview' : 'Sign in'}
            </button>
          </div>
        </header>
        {inChat ? (
          <>
            <div
              className="thread"
              ref={log}
              aria-live="polite"
              onScroll={(e) => {
                const el = e.currentTarget
                follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 70
              }}
            >
              <div className="column">
                {chat?.turns.map((t, i) => (
                  <Exchange
                    key={i}
                    turn={t}
                    view={(p) => {
                      const d = docs.find((d) => d.id === p.id)
                      if (d) view(d, p)
                    }}
                  />
                ))}
                {pending && (
                  <>
                    <div className="user">{pending}</div>
                    {generating || partial ? (
                      <div className="response streaming" aria-live="off">
                        <div className="row">
                          <img src="/mark.svg" width={26} alt="" />
                          <b>DocMind AI</b>
                          <small className="truncate">
                            {services[choice.provider]} · {modelName}
                          </small>
                        </div>
                        {partial && <div className="answer">{partial}</div>}
                        <div className="generation-status">
                          <LoaderCircle className="animate-spin" size={15} />
                          <span className="truncate">{busy}</span>
                          {generating && (
                            <>
                              <time>
                                {Math.floor(elapsed / 60)}:{String(elapsed % 60).padStart(2, '0')}
                              </time>
                              <button onClick={() => generating.abort()}>Stop</button>
                            </>
                          )}
                        </div>
                        {!partial && elapsed >= 12 && (
                          <small>
                            Large models can take several minutes to load. You can stop and choose a smaller
                            model.
                          </small>
                        )}
                      </div>
                    ) : (
                      working
                    )}
                  </>
                )}
              </div>
            </div>
            <footer className="column">
              {!dialog && warning}
              {composer}
              <small>Check important details against the original sources.</small>
            </footer>
          </>
        ) : (
          <div className="landing">
            <div className="column welcome">
              <div className="art">
                <img src="/book.svg" alt="" />
              </div>
              <h1>
                Ask your <em>documents</em>
              </h1>
              <p>
                {picked.length
                  ? picked.every((d) => d.sample)
                    ? 'Explore the sample files or upload your own to get started.'
                    : choice.provider !== 'search'
                      ? 'Get answers with citations from your selected sources.'
                      : 'Search your sources or choose a model for AI answers.'
                  : docs.length
                    ? 'Choose a source to start your chat.'
                    : 'Upload a PDF, Word document or text file to get started.'}
              </p>
              {!dialog && warning}
              {!dialog && working}
              {composer}
              {picked.length ? (
                <Suggestions docs={picked} send={send} />
              ) : (
                <button className="primary restore" onClick={() => (docs.length ? toggle() : add())}>
                  {docs.length ? 'Select all sources' : 'Upload documents'}
                </button>
              )}
            </div>
          </div>
        )}
      </main>
      {drag && (
        <div className="drop">
          <FileUp />
          Drop to add documents
        </div>
      )}
      <input
        ref={upload}
        hidden
        multiple
        type="file"
        accept=".pdf,.txt,.docx"
        onChange={(e) => {
          ingest(Array.from(e.target.files || []))
          e.target.value = ''
        }}
      />
      {dialog && (
        <Modal title={dialog} close={close}>
          {dialog === 'Sign in' && <Auth google={google} submit={login} busy={!!busy} />}
          {dialog === 'Workspace & usage' && (
            <UsagePanel
              count={docs.length}
              signed={!!username}
              choose={() => show('Choose model')}
              signIn={() => show('Sign in')}
            />
          )}
          {dialog === 'Choose model' && (
            <ModelPicker
              value={choice}
              signed={!!username}
              browserAI={device}
              signIn={() => show('Sign in')}
              apply={(v) => {
                setChoice(v)
                show()
                input.current?.focus()
              }}
            />
          )}
          {dialog === 'Documents' && (
            <>
              <Library
                docs={docs}
                add={add}
                view={view}
                remove={(d) => {
                  see(d)
                  show('Delete document?')
                }}
              />
              {!username && !docs.length && (
                <button
                  className="switch"
                  onClick={() =>
                    run('Restoring samples', async () => {
                      await save({ docs: samples, chats })
                      choose(samples.map((x) => x.id))
                      show()
                    })
                  }
                >
                  Restore sample documents
                </button>
              )}
            </>
          )}
          {dialog === 'Upload documents' && (
            <>
              <button
                disabled={!!busy}
                className="filedrop"
                onDragOver={(e) => {
                  e.preventDefault()
                  e.stopPropagation()
                }}
                onDrop={(e) => {
                  e.preventDefault()
                  e.stopPropagation()
                  dragging(false)
                  ingest(Array.from(e.dataTransfer.files))
                }}
                onClick={() => upload.current?.click()}
              >
                <FileUp size={32} />
                <b>Choose files or drop them here</b>
                <small>PDF, DOCX or TXT · 3 MB per file</small>
              </button>
              <p className="muted">
                Up to 10 files, 100 pages and 60,000 characters per file. Scans need selectable text.
              </p>
              <small>
                {local
                  ? 'Your files stay on your computer.'
                  : preview
                    ? 'Guest files stay in this browser.'
                    : username
                      ? 'Files sync privately to your account. Uploads and indexing use no AI service.'
                      : 'Files stay in this browser. Sign in before uploading for cloud sync.'}
              </small>
            </>
          )}
          {dialog === 'Source preview' && doc && (
            <Preview
              doc={doc}
              passage={ref}
              download={() => run('Preparing download', () => download(doc, !!username))}
            />
          )}
          {dialog === 'Search chats' && (
            <>
              <input
                aria-label="Search conversations"
                placeholder="Search conversations…"
                value={search}
                onChange={(e) => searchFor(e.target.value)}
              />
              <div className="library">
                {filtered.length ? history(filtered) : <p className="muted">No conversations found.</p>}
              </div>
            </>
          )}
          {(dialog === 'Delete document?' || dialog === 'Delete chat?') && (
            <>
              <p className="muted">
                {dialog === 'Delete document?'
                  ? 'This removes ' + doc?.name + ' and every chat that used it.'
                  : 'This permanently removes this conversation.'}
              </p>
              <button
                disabled={!!busy}
                className="primary danger"
                onClick={dialog === 'Delete document?' ? deleteDoc : deleteChat}
              >
                Delete permanently
              </button>
            </>
          )}
          {working}
          {warning}
        </Modal>
      )}
    </div>
  )
}
createRoot(document.getElementById('root')!).render(<App />)
