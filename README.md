# DocMind AI

[Open DocMind AI](https://docmind-ai-ayush.netlify.app) · [Netlify project](https://app.netlify.com/projects/docmind-ai-ayush)

Ask questions about PDFs, Word documents and plain text. Open a numbered citation to check its passage. Anyone with the link can try the guest workspace. Each signed-in account has its own documents and history.

## Quick start

1. Open **Key dates** to find the launch date in the samples. Select the numbered citation to see page 2 of the product brief.
2. For a private cloud workspace, open **Sign in → Continue with Google** or create a username and password. Google sign-in identifies the account and requires no Gmail inbox access. A username and a Google account open separate workspaces. Existing passwords still work. Username accounts have no email recovery.
3. Upload files after signing in to sync them. Guest documents remain in the original browser. Try the [sample field notes](examples/field-notes.txt) and ask “When should the instruments be collected?”
4. Select sources and open **Choose model** in the question box. The default search quotes source passages. Local models and API providers generate answers with citations.
5. Search chats with **Ctrl K** and export with the download button. Open **Documents** to preview, download or remove a file. Removing a file also deletes every conversation that used it.

## Choose how to answer

| Choice | Setup | Where the question goes |
| --- | --- | --- |
| Source search | Default. No key or model. | Guest search runs in the browser. Signed-in search runs on the workspace server. |
| Ollama or LM Studio | Start a local server, then choose **Local model → Find installed models**. Select a chat model and confirm. | The browser sends the prompt to a loopback address on the user's own computer. Signed-in chats and documents still sync to the workspace server. |
| Browser AI | Available under **Local model** when the browser reports a ready on-device language model. | Generation runs in the browser. The same storage rules apply. |
| OpenAI, Anthropic or Google Gemini | Sign in, choose **API key**, select a provider and enter a personal key. List models or enter a compatible chat model ID. | The workspace server forwards that key, question, selected passages and limited chat context to the chosen provider over HTTPS. |

DocMind does not use Netlify AI Gateway for uploads, indexing, model discovery or answers. The app contains no shared model key. Each provider enforces the user's own API limits, permissions and prices. A consumer chat subscription may exclude API requests. See [OpenAI API billing](https://help.openai.com/en/articles/9039756-managing-billing-for-chatgpt-and-the-api-platform) and [Anthropic API billing](https://support.claude.com/en/articles/9876003-why-is-claude-api-usage-billed-separately-from-my-paid-claude-plan).

DocMind keeps a selected key in the current tab's memory. The server handles it transiently on each provider request. The application never writes keys to browser storage, databases, chats or logs. To forget the key, choose **Disconnect**, switch to another provider or search, reload or sign out. Use restricted keys and set spending limits at the provider. Only use a deployment you trust. If an API request fails, the app does not retry automatically or switch to a different provider.

### Local model setup

DocMind shows Ollama download sizes when available and lists smaller models first. A model can need more memory than its download size. Start with a small chat model if loading is slow. Ollama and LM Studio stream text into the conversation. **Stop** cancels generation and restores your question for editing. Only completed replies are saved.

DocMind allows up to ten minutes for the first data, then three minutes between updates. It requests reduced reasoning from Ollama where supported. Active replies can continue past the previous 160-second limit. A memory error, stalled load and interrupted connection each have separate recovery instructions.

- **Ollama** can serve a downloaded chat model on `127.0.0.1:11434`. Verify it appears in `ollama list`. For the live site, add `https://docmind-ai-ayush.netlify.app` to the comma-separated `OLLAMA_ORIGINS` variable. On Windows, edit the user environment variable, quit Ollama from the system tray and reopen it. Preserve any existing allowed origins. Avoid wildcards. See the [Ollama FAQ](https://docs.ollama.com/faq).
- **LM Studio** can serve a loaded chat model on `127.0.0.1:1234` via its OpenAI-compatible interface. This option requires local access without a server token. Enable CORS only while needed, keep the service bound to loopback and avoid browsing untrusted sites while it is enabled. See [LM Studio server settings](https://lmstudio.ai/docs/developer/core/server/settings).
- Allow local network access for the trusted site if prompted. Some browsers block loopback requests from public HTTPS pages. If blocked, use the local edition below. A phone's loopback address points to the phone.
- For documents that must remain on the computer, use **guest mode and a local model** or the local edition with local generation. Clearing browser data removes guest content. Choosing a local model in a signed-in cloud workspace keeps generation local while syncing the files and conversation.

## Retrieval and privacy

The browser extracts text, preserving PDF page numbers. The signed-in backend stores originals in Netlify Blobs. Postgres stores account data, parsed text, chat history and a pgvector index. Each request checks the current account and the selected document IDs.

The app splits pages into passages and builds normalized term-frequency vectors with local code. The ranking favors matching words, so paraphrases with different vocabulary can be missed. Documents from earlier deployments get the new index before their first API answer. The browser runs equivalent ranking for local models. Source search uses sentence-level keyword scoring.

Generated answers use up to five ranked passages plus extra document coverage for broad questions. Recent context is limited to two turns and omitted if the earlier source scope includes a deselected document. Start a new chat to avoid sharing earlier context with a new provider. If a model supplies invalid citation numbers, the app shows matching excerpts. A valid citation number does not ensure the model interpreted the passage correctly.

Google sign-in uses `@netlify/identity`. The function checks the provider and verified Identity subject on the server. It never uses an email supplied by the client to link accounts. Passwords use salted scrypt. Seven-day random session tokens are stored as digests with Secure, HttpOnly and SameSite=Strict cookies. The API checks the request origin, uses parameterized SQL and serves downloads as attachments. Avoid regulated or highly sensitive records.

## Running and testing locally

Use Node.js 24 and npm from the repository root.

```sh
npm ci
npm test
npm run build
npm run local
```

The local edition runs at [127.0.0.1:4188](http://127.0.0.1:4188) with its own username accounts, files and PGlite database under `.docmind-ai` in the local application data directory on Windows or the home directory elsewhere. Google sign-in requires Netlify. Stop the local server with Ctrl+C. For guest frontend development, use `npm run dev`.

Tests apply all SQL migrations in temporary PGlite with pgvector. They verify retrieval, citations, account isolation, session handling, upload, deletion, model routing and quota errors. Simulated Identity and provider responses allow tests to run without real keys or charges.

## Production

Production uses manual publishing to avoid a deployment for every push. Serve only `dist/` as static content. The Netlify CLI packages `netlify/functions/workspace.mts` and applies SQL migrations in `netlify/database/migrations/`. Keep Identity enabled with Google in [Registration and login](https://docs.netlify.com/manage/security/secure-access-to-sites/identity/registration-login/). The default provider configuration requires no personal Google client secret. Never commit credentials.

```sh
npx netlify-cli link --name docmind-ai-ayush
npx netlify-cli status
npm test
npx netlify-cli deploy --prod
```

Check the linked Free team before publishing. Production is public. Preview deploys require team login.

### Limits and costs

- Ten documents per workspace, up to 3 MiB each, 100 pages, 60,000 characters and 100 chunks per file. Encrypted files are unsupported. Scans need OCR first. DOCX and TXT citations use text references.
- Up to 20 chats with 20 recent exchanges each. The hosted API is limited to 24 requests per IP per minute. The previous daily and monthly AI counters are retired.
- Regular hosting, bandwidth, functions, storage, database activity and production deployments can consume the shared Netlify allowance. There is no guaranteed daily number of uploads or questions. Public traffic can exhaust a free plan. Keep automatic top-ups disabled and check the team dashboard and email alerts. See [Free plan limits](https://docs.netlify.com/manage/billing/billing-for-credit-based-plans/credit-based-pricing-plans/) and [credit monitoring](https://docs.netlify.com/manage/billing/billing-for-credit-based-plans/monitor-usage-for-credit-based-plans/).
