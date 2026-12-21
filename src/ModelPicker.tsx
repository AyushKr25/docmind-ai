import { useState } from 'react'
import {
  Check,
  Cpu,
  KeyRound,
  Search,
  LoaderCircle,
  RefreshCw,
  ShieldCheck,
  ChevronRight,
  Unplug,
} from 'lucide-react'
import { external, services, type Provider, type Choice } from './models.ts'
import { localModels } from './device.ts'
import { api } from './client.ts'

const groups = ['Search', 'Local model', 'API key'] as const
const tabs = [Search, Cpu, KeyRound]
const hints = {
  openai: 'e.g. gpt-4o-mini',
  anthropic: 'Enter a Claude model ID',
  gemini: 'Enter a Gemini model ID',
}
export function ModelPicker({
  value,
  apply,
  signed,
  browserAI,
  signIn,
}: {
  value: Choice
  apply: (v: Choice) => void
  signed: boolean
  browserAI: boolean
  signIn: () => void
}) {
  const [p, choose] = useState<Provider>(value.provider)
  const [key, type] = useState('')
  const [model, select] = useState('model' in value ? value.model : '')
  const [list, models] = useState<string[]>(
    'model' in value && !external(value.provider) ? [value.model] : [],
  )
  const [sizes, setSizes] = useState<Record<string, number>>({})
  const [error, warn] = useState('')
  const [busy, setBusy] = useState(false)
  const [replace, setReplace] = useState(false)
  const group = external(p) ? 2 : p === 'search' ? 0 : 1
  const existing = !replace && value.provider === p && 'key' in value
  const secret = existing ? value.key : key.trim()
  function change(provider: Provider) {
    setSizes({})
    choose(provider)
    warn('')
    type('')
    models([])
    select('')
    setReplace(false)
  }
  async function discover() {
    warn('')
    setBusy(true)
    models([])
    try {
      let found: string[] = []
      if (external(p))
        found = (await api<{ models: string[] }>('models', { provider: p, key: secret })).models
      else if (p === 'ollama' || p === 'studio') {
        const items = await localModels(p)
        setSizes(Object.fromEntries(items.map((item) => [item.id, item.bytes ?? 0])))
        found = items.map((item) => item.id)
      }
      if (!found.length) throw Error('No chat models found. Check your provider or local installation.')
      models(found)
      select(found.includes(model) ? model : found[0])
    } catch (e) {
      warn(e instanceof Error ? e.message : 'Unable to list models.')
    } finally {
      setBusy(false)
    }
  }
  function save() {
    if (p === 'search' || p === 'browser') return apply({ provider: p })
    if (!/^[a-zA-Z0-9_.:/@+\-]{1,150}$/.test(model.trim())) return warn('Select or enter a valid model ID.')
    if (external(p)) {
      if (!signed || secret.length < 12) return warn('Enter a valid API key.')
      if (model.trim().includes(secret) || /^(sk-|AIza)/.test(model.trim()))
        return warn('Enter a model ID in the model field.')
      apply({ provider: p, model: model.trim(), key: secret })
    } else apply({ provider: p, model })
  }
  return (
    <div className="choices">
      <div className="tabs">
        {groups.map((name, i) => {
          const Icon = tabs[i]
          return (
            <button
              key={name}
              disabled={busy}
              aria-pressed={group === i}
              onClick={() => {
                if (group !== i) change((['search', 'ollama', 'openai'] as const)[i])
              }}
            >
              <Icon size={16} />
              {name}
            </button>
          )
        })}
      </div>
      {group === 0 ? (
        <div className="model-note">
          <Search />{' '}
          <div>
            <b>Search your sources</b>
            <p>Find and quote matching passages with citations. No model or API key required.</p>
          </div>
        </div>
      ) : (
        <>
          <label>
            {group === 1 ? 'Run on this computer' : 'Your API provider'}
            <select value={p} disabled={busy} onChange={(e) => change(e.target.value as Provider)}>
              {(group === 1
                ? ['ollama', 'studio', ...(browserAI ? ['browser'] : [])]
                : ['openai', 'anthropic', 'gemini']
              ).map((k) => (
                <option key={k} value={k}>
                  {services[k as Provider]}
                </option>
              ))}
            </select>
          </label>
          {p === 'browser' ? (
            <p>Your browser already has an on-device language model available.</p>
          ) : external(p) && !signed ? (
            <>
              <p>
                Sign in to connect a personal provider account. Your API usage and charges follow that
                provider’s terms.
              </p>
              <button className="primary" onClick={signIn}>
                Sign in <ChevronRight size={16} />
              </button>
            </>
          ) : (
            <>
              {external(p) ? (
                <>
                  {existing ? (
                    <button
                      className="saved-key"
                      disabled={busy}
                      onClick={() => {
                        setReplace(true)
                        models([])
                        select('')
                      }}
                    >
                      <ShieldCheck size={17} />
                      Key in memory · Replace
                    </button>
                  ) : (
                    <label>
                      {services[p]} API key
                      <input
                        type="password"
                        value={key}
                        autoComplete="off"
                        maxLength={1024}
                        placeholder="Paste your personal API key"
                        disabled={busy}
                        onChange={(e) => {
                          type(e.target.value)
                          models([])
                          select('')
                          warn('')
                        }}
                      />
                    </label>
                  )}
                  <small>
                    DocMind forwards your key through its server to {services[p]} over HTTPS. It stays in this
                    tab’s memory until you reload, disconnect, switch providers or sign out. Your question,
                    passages and recent chat context go to this provider. Your API plan controls usage and
                    charges. A chat subscription may not cover API calls.
                  </small>
                </>
              ) : (
                <small>
                  Only installed models on this computer are listed. Answers run locally. Signed-in workspaces
                  still sync documents and chats.
                </small>
              )}
              <button
                className="detect"
                disabled={busy || (external(p) && secret.length < 12)}
                onClick={discover}
              >
                {busy ? <LoaderCircle size={16} className="animate-spin" /> : <RefreshCw size={16} />}
                {busy ? 'Loading models…' : external(p) ? 'List available models' : 'Find installed models'}
              </button>
              {list.length > 0 && (
                <label>
                  Available models
                  <select value={list.includes(model) ? model : ''} onChange={(e) => select(e.target.value)}>
                    <option disabled value="">
                      Choose a model
                    </option>
                    {list.map((id) => (
                      <option key={id} value={id}>
                        {id}
                        {sizes[id] ? ' · ' + (sizes[id] / 1e9).toFixed(1) + ' GB' : ''}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {p === 'ollama' && list.length > 0 && (
                <small className="model-size">
                  {sizes[model] >= 10e9 ? 'This large model may take several minutes to load. ' : ''}Smaller
                  models generally start faster. Memory use can differ from download size.
                </small>
              )}
              {external(p) && (
                <label>
                  Chat model ID
                  <input
                    maxLength={150}
                    autoComplete="off"
                    value={model}
                    disabled={busy}
                    onChange={(e) => select(e.target.value)}
                    placeholder={hints[p]}
                  />
                </label>
              )}
              {!external(p) && (
                <details open={!!error}>
                  <summary>Connect {services[p]}</summary>
                  {p === 'ollama' ? (
                    <p>
                      Start Ollama with a local chat model installed. If access is blocked, add this site to{' '}
                      the <code>OLLAMA_ORIGINS</code> environment variable. Use <code>{location.origin}</code>{' '}
                      and fully restart Ollama. Keep the server on 127.0.0.1:11434.
                    </p>
                  ) : (
                    <p>
                      Start the LM Studio server on 127.0.0.1:1234 with a chat model loaded and CORS enabled.
                      Only enable CORS while needed and avoid untrusted websites.
                    </p>
                  )}
                  <p>
                    Allow local network access if your browser asks. Browser restrictions can block HTTPS
                    sites from reaching localhost. The repository also includes a local edition.
                  </p>
                </details>
              )}
            </>
          )}
        </>
      )}
      {error && (
        <p className="warning" role="alert">
          {error}
        </p>
      )}
      {(group !== 2 || signed) && (
        <button
          className="primary"
          disabled={
            busy ||
            (p !== 'search' && p !== 'browser' && !model.trim()) ||
            (external(p) && secret.length < 12)
          }
          onClick={save}
        >
          <Check />
          Use {services[p]}
        </button>
      )}
      {'key' in value && (
        <button className="disconnect" disabled={busy} onClick={() => apply({ provider: 'search' })}>
          <Unplug size={15} />
          Disconnect {services[value.provider]} and forget key
        </button>
      )}
    </div>
  )
}
