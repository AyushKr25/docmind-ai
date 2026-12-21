# DocMind AI

[Open the live app](https://docmind-ai-ayush.netlify.app) · [Netlify project](https://app.netlify.com/projects/docmind-ai-ayush)

Ask questions across PDFs, Word documents and text files, then open the numbered citations to check the original passages. DocMind runs as a public web app with separate personal workspaces.

## Try it

1. Open the site and choose **Key dates**. The sample answer cites the launch date on page 2 of the product brief.
2. Click the citation to see the highlighted passage. Check or uncheck sources to change the search scope.
3. For cloud AI, select **Sign in → New to DocMind? Create account**. Use a unique username and a password of 12–128 characters. Save the password securely. There is no email recovery.
4. Upload a file while signed in, select it and ask a question. Try the [sample field notes](examples/field-notes.txt) and ask “When should the instruments be collected?”
5. Search chat history with **Ctrl K**, export a conversation with the download button or open **Documents** to preview, download and remove files. Deleting a document also removes every conversation that used it.

### Where the data goes

| Mode | Search and answers | Storage |
| --- | --- | --- |
| Guest | Keyword search with quoted text. If a compatible browser already has an on-device language model ready, it can synthesize a cited answer. | IndexedDB on that browser. Clearing browser data removes this workspace. |
| Signed in on Netlify | OpenAI embeddings, pgvector cosine search and GPT-4o mini via Netlify AI Gateway | Original files in Netlify Blobs. Parsed text, vector index, chat history and account information in Netlify Database. |
| Local Ollama server | Hashed term vectors with pgvector and Llama 3.2 for generation | PGlite and original files on the local computer. Separate accounts from the hosted site. |

Guest uploads never automatically sync. Upload again after signing in to index the file in the account. Cloud document text is sent to AI Gateway for embeddings. The model receives the question, retrieved passages and limited conversation context. Use guest or local mode for files that must remain on your machine. Do not use this portfolio app for regulated or highly sensitive records.

## How a cloud answer is produced

```mermaid
flowchart LR
  A[Browser] -->|Extract PDF pages, DOCX paragraphs or text| B[Netlify Function]
  B -->|Original file| C[Netlify Blobs]
  B -->|Page-aware chunks| D[AI Gateway embeddings]
  D --> E[(Postgres with pgvector)]
  A -->|Selected sources and question| B
  B -->|Embed question| D
  B -->|Filter by account and document IDs| E
  E -->|Nearest passages| F[AI Gateway chat model]
  F -->|Answer and reference numbers| B
  B -->|Answer with source previews| A
```

The function retrieves five passages and adds coverage for missing documents on broad questions. It validates citation numbers against the retrieved passages before saving the response. Check the underlying sources because a valid citation number cannot guarantee a correct interpretation. When generation fails or a request limit is reached, the interface labels quoted source excerpts explicitly.

## Running locally

Use Node.js 24 and npm. From the repository root run

```sh
npm ci
npm test
npm run build
```

- `npm run dev` launches the Vite frontend for guest development. The cloud routes require a backend.
- `npm run local` builds the app and serves the full local edition at [127.0.0.1:4188](http://127.0.0.1:4188). Have Ollama running on its default loopback port with `llama3.2:3b` installed. Check with `ollama list`. Create a local DocMind account to use the model.
- Local account files and database live in `.docmind-ai` under the local application data directory on Windows or the home directory on other systems. These stay outside Git. Stop the server with Ctrl+C.
- `npm test` applies both SQL migrations to temporary PGlite with pgvector. It tests account isolation, login, logout, upload, retrieval, quotas, source selection, citations and cascading deletion with deterministic AI and file fixtures.

## Netlify deployment

This repository uses manual publishing to avoid consuming credits on every push. Production serves only `dist/`. The repository, local files, deployment state and server source stay outside the static publish directory.

With the Netlify CLI authenticated to the intended **Free** team, link the site and check the selected account before deploying.

```sh
npx netlify-cli link --name docmind-ai-ayush
npx netlify-cli status
npm test
npx netlify-cli deploy --prod
```

Netlify builds the frontend, packages `netlify/functions/workspace.mts`, provisions Postgres and applies migrations from `netlify/database/migrations/`. Keep AI features enabled and let Netlify supply runtime credentials. No personal AI keys are needed. Never commit a database URL, OAuth token, cookie or provider API key. Production is public and preview deploys require Netlify team login.

## Limits and cost controls

- Free hosting has a shared monthly credit allowance. Production deploys, bandwidth, functions, AI usage and database activity draw from it. A team that runs out can have all its projects paused. Keep the team on Free with automatic top-ups disabled.
- DocMind reserves up to **20 cloud uploads or questions per UTC day and 140 per UTC calendar month**, shared across accounts. Failed upstream calls count. Reservations use a Postgres transaction lock. These limits do not measure total Netlify credits or guarantee continuous availability.
- Open **Workspace & usage** for app counters. Check the Netlify team dashboard for billing usage and platform email alerts. Review [Free plan limits](https://docs.netlify.com/manage/billing/billing-for-credit-based-plans/credit-based-pricing-plans/) and [credit monitoring](https://docs.netlify.com/manage/billing/billing-for-credit-based-plans/monitor-usage-for-credit-based-plans/).
- API limit of 24 requests per IP per minute. Ten files per workspace, up to 3 MiB per file, 100 PDF pages, 60,000 characters and 100 chunks. Up to 20 chats with 20 recent exchanges each.
- PDF page numbers come from the file. DOCX and TXT use text references because pagination depends on the viewer. Scanned images require OCR before upload. Encrypted documents are unsupported.

## Security and code map

Account passwords use salted scrypt. Random session identifiers are stored as digests with a seven-day expiry. Session cookies are Secure, HttpOnly and SameSite=Strict. The API accepts same-origin POST requests, checks ownership on data access, parameterizes SQL and serves downloads as attachments. The public site allows registration. Abuse can consume shared resources even without access to someone else's files.

| Path | Responsibility |
| --- | --- |
| `src/main.tsx`, `src/components.tsx` | Workspace, chat, source selection, previews, dialogs, responsive layout |
| `src/files.ts`, `src/core.ts` | Parsing, chunking, matching, citations and guest storage rules |
| `server/router.ts`, `server/account.ts` | Validated API, quotas, account isolation and sessions |
| `server/gateway.ts`, `server/local.ts` | Managed model adapter and optional local server |
| `netlify/` | Serverless entry point, schema and database operations |
| `tests/` | Retrieval and integration tests |
