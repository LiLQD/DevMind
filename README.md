# DevMind

**AI-powered personal knowledge management for developers.**

DevMind is a full-stack note-taking application that uses semantic
search to help you find technical notes by **meaning**, not just by
keywords. It combines vector embeddings powered by Google Gemini with
hybrid scoring to deliver relevant results even when you don't remember
the exact words you used.

**Live application:** [devmind.quangdung.dev](https://devmind.quangdung.dev).

## 🚀 Features

- **Semantic search** -- Find notes by describing what you're looking
  for, even with different phrasing.
- **Hybrid scoring** -- Semantic similarity is the primary ranking
  signal; keyword overlap breaks ties.
- **Collections & tags** -- Organise your knowledge flexibly.
- **Related notes** -- Automatically discover semantically similar
  notes.
- **Embedding status tracking** -- Notes are saved even if AI
  generation fails, providing graceful degradation.
- **Rate limiting** -- Redis-backed rate limiting helps protect the AI
  API from excessive usage.
- **Dark / light theme** -- Choose your preferred workspace look.
- **Keyboard shortcuts** -- `⌘K` to search, `⌘N` for a new note, and
  more.

## 🧰 Tech Stack

Area Technology

---

Frontend React 19 + TypeScript + Vite
Backend Node.js 24 + Express 5 + TypeScript
Database MongoDB (Atlas)
Vector embeddings Google Gemini (`gemini-embedding-001`)
Rate limiting Redis + `express-rate-limit`
Authentication HttpOnly session cookies, CSRF protection, bcrypt, Google and GitHub OAuth
Deployment Azure VM + Docker Compose + Nginx + Cloudflare Tunnel

## 🏗️ Architecture Overview

```text
┌─────────────┐      ┌────────────────┐      ┌─────────────┐
│   Client    │ ──▶ │    Backend     │ ──▶ │   MongoDB   │
│   (React)   │      │ (Node/Express) │      │ (Notes/Users)│
└─────────────┘      └────────────────┘      └─────────────┘
                           │
                           ▼
                    ┌─────────────┐
                    │   Gemini    │
                    │  Embedding  │
                    └─────────────┘
```

The backend is organised into four layers:

1.  **Controller** -- Handles HTTP requests and responses.
2.  **Service** -- Contains business logic and orchestration.
3.  **Repository** -- Provides data abstraction over MongoDB.
4.  **Strategy** -- Abstracts the AI provider, making it easier to swap
    Gemini for OpenAI or another provider.

## 📁 Project Structure

```text
.
├── client/                 # React + Vite frontend
├── server/                 # Node.js + Express backend
├── README.md
└── ...
```

## 📦 Local Development

### Prerequisites

- Node.js 24+ for local development and tests (compiled backend supports Node.js 20+)
- pnpm (use the version pinned in the root `package.json`)
- MongoDB (local or MongoDB Atlas)
- Redis (used for rate limiting)
- A Google Gemini API key

### Backend

```bash
cd server
pnpm install
```

Set the required environment variables in `server/.env`, then start the development
server:

```bash
pnpm run dev
```

The backend starts on `http://localhost:8080`.

### Frontend

In another terminal:

```bash
cd client
pnpm install
```

Run the Vite dev server:

```bash
pnpm run dev
```

The frontend starts on `http://localhost:5173` and proxies `/api` to the
local backend. Set `DEVMIND_DEV_API_ORIGIN` if the backend listens on another
origin. Include the exact Vite origin in the backend’s `COOKIE_AUTH_ORIGINS`.

### AI-assisted note organization

In the note editor, choose **Suggest tags & collection** for a typed draft or
a single imported Markdown file. DevMind sends the draft title, up to 2,400
characters of content, and up to 40 tag names and 40 collection names from
your account to Gemini. You can accept or dismiss individual suggestions or apply them together.
Accepted suggestions are saved through the normal note form.

The backend defaults to Gemini 3.1 Flash-Lite. Set
`GEMINI_SUGGESTION_MODEL` to another Gemini text model that supports
structured JSON for your key. Set `GEMINI_SUGGESTION_TIMEOUT_MS` to change
the default 10,000 ms generation deadline. Each account can request
suggestions up to 10 times per hour. Generation attempts have a separate
internal usage counter and do not use semantic-search quota.

### Existing database tag index migration

After deploying the backend revision with account-scoped tag uniqueness, run
the maintenance command once for each existing database that has the legacy
global tag index. Provide `TAG_INDEX_MIGRATION_MONGODB_URI` explicitly through
the operator environment. The URI must select the intended database.

```sh
node server/scripts/migrate-account-scoped-tag-index.mjs
```

The command verifies the compound unique index on `tags` and drops the legacy
`name_1` index only if its definition matches. Reruns are safe. Tag records,
note references, and unrelated indexes are preserved. Once different accounts
share tag names, a backend rollback must retain the account-scoped schema.

### Mock checkout

For local billing simulation, set `NODE_ENV=development` and
`ENABLE_MOCK_BILLING=true` in the backend environment. Set
`VITE_ENABLE_MOCK_BILLING=true` in `client/.env.local` and restart both dev
servers. Sign in, open **Plan & usage**, and choose **Upgrade to Pro**.

For a hosted demo, set `NODE_ENV=production` and
`ENABLE_PRODUCTION_MOCK_BILLING=true` on the backend. Set
`VITE_ENABLE_MOCK_BILLING=true` in the frontend's production build environment
and redeploy both services. Every signed-in user can simulate a Pro upgrade
and use the Pro semantic-search quota while the backend flag is enabled.
Removing the backend flag disables the mock API and mock Pro access.

## 🔐 Environment Variables

### Backend

---

Variable Description

---

`MONGODB_URI` MongoDB connection string

`COOKIE_AUTH_ORIGINS` Comma-separated browser origins. Use exact HTTPS origins in production and HTTP loopback origins for local development.

`COOKIE_AUTH_JWT_SECRET` Secret used to sign access cookies, at least 32 characters.

`COOKIE_AUTH_CSRF_SECRET` Separate CSRF signing secret, at least 32 characters.

`AUTH_ACCESS_TTL_SECONDS` Access lifetime, defaults to 900.

`AUTH_REFRESH_TTL_SECONDS` Absolute refresh lifetime, defaults to 2592000.

`GEMINI_API_KEY` Google Gemini API key

`REDIS_URL` Redis URL used for rate limiting
-----------------------------------------------------------------------

### Frontend

Variable Description

---

`VERCEL_API_ORIGIN` Backend HTTPS origin for Vercel fallback/preview deployments. The Azure frontend uses Nginx for same-origin `/api` routing and does not need this variable.

> Never commit real API keys, database credentials, JWT secrets, or
> other sensitive environment variables to the repository.

## 🚢 Deployment

### Current production --- Azure

DevMind is live at **https://devmind.quangdung.dev** on the existing Azure VM
alongside Yume. Cloudflare Tunnel forwards this hostname to a private,
connector-restricted listener; Nginx serves React and proxies `/api` to Express
on the same origin. DevMind has its own Compose project, network and secrets.
MongoDB Atlas, Upstash Redis, Gemini and Mailjet remain external services.

The API and Nginx containers are limited to 192 MiB and 24 MiB, with container
swap disabled. Their definitions are in
[`deploy/azure/compose.yaml`](deploy/azure/compose.yaml). Images are built and
inspected in GitHub Actions, not on the VM, and published privately to GHCR.
The **Azure DevMind** workflow builds/publishes on pushes to `main`; a release
requires manual dispatch on `main` and owner approval in the `azure-devmind`
environment. The workflow requires successful source CI, deploys the checked
digests, verifies public DevMind/Yume availability and rolls back DevMind if
public verification fails. A merge does not automatically deploy to the VM.

Runtime secrets stay in `/etc/devmind/api.env`. The reviewed Compose file,
current/previous image digests and deployment script are under `/srv/devmind`.
Use the existing workflow and deployment script for releases and rollback;
never restart Yume or recreate its connector as part of a DevMind release.
No production schema migration was required for this deployment.

Password registration/email verification, note persistence after container
recreation, deletion/logout, embeddings/search and Google OAuth passed
deployment acceptance. GitHub OAuth sign-in was confirmed by the owner in a
normal browser. The existing Northflank backend and
[Vercel frontend](https://dev-mind-nine.vercel.app) remain available for rollback;
preserve their configuration and provider callbacks.

Yume readiness can intermittently return `503` when Neon wakes up and its
connection exceeds Yume's two-second readiness deadline. The investigation
reproduced that timeout without memory/CPU pressure; a failure also predates
DevMind deployment. The Yume timeout adjustment is deferred to a separate
follow-up. No readiness configuration change is included in this deployment.

### Other hosting --- Render / Vercel

For an alternative deployment, Render can run the backend from `server` and
Vercel can build the frontend from `client`. Set `VERCEL_API_ORIGIN` to the
backend's bare HTTPS origin and allow the exact frontend origin in
`COOKIE_AUTH_ORIGINS`. This is not the current Azure deployment path.

To test same-origin API routing in an isolated preview, set
`VERCEL_API_ORIGIN` to the staging Render HTTPS origin without an `/api`
suffix, allow the exact approved preview origin on the backend, and redeploy.

Authentication uses same-origin cookies. Keep the existing cookie secrets and session database during a coordinated rollout so existing sessions can continue. Previously issued bearer tokens are rejected, and users with only a legacy token need to sign in again.

### Optional email verification for password registration

Enable this on the backend to require a one-time email link before creating a password account. The link expires after 15 minutes. Users enter their name and choose a password after opening it. Existing password accounts and Google or GitHub sign-in continue to use their current login flows.

1. Create a Mailjet account, [verify a sending domain](https://dev.mailjet.com/docs/email-api/getting-started/verify-your-domain), and configure SPF and DKIM. Get the API key and secret for the Mailjet account that verified the sender.
2. Configure these variables in the local server's ignored environment file or the deployed backend environment (`/etc/devmind/api.env` on the Azure VM):

   | Variable                        | Value                                                                                                             |
   | ------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
   | `EMAIL_VERIFICATION_ENABLED`    | `true` to require verification for new password accounts. Defaults to disabled.                                   |
   | `EMAIL_VERIFICATION_APP_ORIGIN` | Exact browser origin listed in `COOKIE_AUTH_ORIGINS`. Use `https://devmind.quangdung.dev` for current production. |
   | `MAILJET_API_KEY`               | Mailjet API key. Store only on the backend.                                                                       |
   | `MAILJET_API_SECRET`            | Mailjet API secret. Store only on the backend.                                                                    |
   | `MAILJET_SENDER_EMAIL`          | Sender address on the verified Mailjet domain.                                                                    |

3. Deploy the updated frontend and backend, then enable the flag and redeploy the backend. Check that Redis supports `GETDEL` (Redis 6.2 or later). Register with a test inbox and confirm the link opens DevMind, completes registration once, and lets the new account sign in again. Setting the flag to `false` restores the previous password registration flow.

### Optional Google sign-in

1. Open [Google Auth Platform](https://console.cloud.google.com/auth) in your Google Cloud project. In **Branding**, set the app name to DevMind, provide a support email and developer contact, and configure the public home page, privacy policy, and authorized domains for the deployment. Use a verified, owned custom domain if Google cannot verify the shared Vercel hostname for your branding. The origin in the steps below must then be that custom domain.
2. In **Audience**, choose **External** for personal Google accounts. Keep the app in **Testing** for the first smoke test and add the accounts you intend to test with if Google asks for test users. In **Data Access**, request only `openid`, `email`, and `profile`. Google exempts these basic identity scopes from sensitive-scope verification and the usual test-user restrictions. Review the branding requirements before publishing the production app. [Google publishing and verification requirements](https://developers.google.com/identity/protocols/oauth2/production-readiness/overview)
3. In **Clients**, create a **Web application** OAuth client. Add the exact **Authorized redirect URI** and leave Authorized JavaScript origins empty for this server-side flow. Use separate credentials for development and production.

   | Environment      | Application origin                 | Authorized redirect URI                                     |
   | ---------------- | ---------------------------------- | ----------------------------------------------------------- |
   | Local Vite       | `http://localhost:5173`            | `http://localhost:5173/api/auth/google/callback`            |
   | Azure production | `https://devmind.quangdung.dev`    | `https://devmind.quangdung.dev/api/auth/google/callback`    |
   | Vercel rollback  | `https://dev-mind-nine.vercel.app` | `https://dev-mind-nine.vercel.app/api/auth/google/callback` |

4. Configure the following variables on the backend (`/etc/devmind/api.env` on Azure). For local testing, set them in the server's ignored environment file. For a new environment, keep `GOOGLE_AUTH_ENABLED=false` until its OAuth client is configured.

   | Variable                    | Value                                                                       |
   | --------------------------- | --------------------------------------------------------------------------- |
   | `GOOGLE_AUTH_ENABLED`       | `false` by default. Set to `true` in the configured smoke-test environment. |
   | `GOOGLE_AUTH_CLIENT_ID`     | Web application client ID.                                                  |
   | `GOOGLE_AUTH_CLIENT_SECRET` | Web application client secret. Store on the backend only.                   |
   | `GOOGLE_AUTH_APP_ORIGIN`    | Exact public application origin, also present in `COOKIE_AUTH_ORIGINS`.     |
   | `GOOGLE_AUTH_CALLBACK_URI`  | Exact registered URI from the table for that origin.                        |

5. Deploy through the workflow for the selected environment. On Azure, Nginx forwards the same-origin callback to Express; Google secrets stay on the backend. For Vercel rollback/preview hosting, retain `VERCEL_API_ORIGIN` for its backend rewrite. Use a fixed approved origin for each OAuth client. Keep Google disabled on dynamic preview URLs. Ensure platform access logs, analytics, and error monitoring omit the callback query string and all cookie headers.
6. Before enabling a new production environment, complete a real Google sign-in on the explicitly configured development or staging origin. Check that the browser returns to DevMind and that reload and logout work. Verify MongoDB has the unique partial index on `accounts.identities.google` and that Redis supports `GETDEL` (Redis 6.2 or later). Mongoose builds the additive index on schema initialization. Deployments with automatic index creation disabled must provision this specific index before enabling Google. Publish the production OAuth app when ready, then set `GOOGLE_AUTH_ENABLED=true` on the backend and redeploy.
7. To roll back Google sign-in, set `GOOGLE_AUTH_ENABLED=false` and redeploy the backend. Existing DevMind sessions and password sign-in continue to work. Provider-only accounts need Google enabled again to start a new session.

### Optional GitHub sign-in

Create a GitHub OAuth App for each environment. DevMind requests only `user:email` and uses the numeric GitHub user ID to identify the account. Signing in with an email already used by DevMind requires using the existing sign-in method first, then choosing **Connect GitHub** in **Sign-in methods**.

| Environment      | Homepage URL                       | Authorization callback URL                                  |
| ---------------- | ---------------------------------- | ----------------------------------------------------------- |
| Local Vite       | `http://localhost:5173`            | `http://localhost:5173/api/auth/github/callback`            |
| Azure production | `https://devmind.quangdung.dev`    | `https://devmind.quangdung.dev/api/auth/github/callback`    |
| Vercel rollback  | `https://dev-mind-nine.vercel.app` | `https://dev-mind-nine.vercel.app/api/auth/github/callback` |

Set the following variables in the local server's ignored environment file or in the hosted backend's environment. Add the exact homepage origin to `COOKIE_AUTH_ORIGINS`. Leave the feature disabled until the OAuth App is configured.

| Variable                    | Value                                                         |
| --------------------------- | ------------------------------------------------------------- |
| `GITHUB_AUTH_ENABLED`       | Set to `true` to enable GitHub sign-in. Defaults to disabled. |
| `GITHUB_AUTH_CLIENT_ID`     | OAuth App client ID.                                          |
| `GITHUB_AUTH_CLIENT_SECRET` | OAuth App client secret. Store only on the backend.           |
| `GITHUB_AUTH_APP_ORIGIN`    | Exact homepage origin from the table for the environment.     |
| `GITHUB_AUTH_CALLBACK_URI`  | Exact registered authorization callback URL.                  |

Before enabling GitHub in production, verify Redis supports `GETDEL` and MongoDB has the unique partial index on `accounts.identities.github`. If automatic index creation is disabled, provision that index before enabling the provider. Check that hosted logs omit callback query strings and cookie headers. Smoke-test GitHub sign-in, reload, logout, and explicit linking with an existing account. To roll back, set `GITHUB_AUTH_ENABLED=false` and redeploy the backend. Accounts with GitHub as their only sign-in method need GitHub enabled to start a new session.

## 📡 API Overview

---

Method Endpoint Description

---

`POST` `/api/auth/register` Create a new user

`POST` `/api/auth/login` Sign in and set session cookies

`GET` `/api/notes` List all user notes;
supports tag/collection
filtering

`POST` `/api/notes` Create a new note and
trigger embedding
generation

`GET` `/api/notes/:id` Get a note with related
suggestions

`PUT` `/api/notes/:id` Update a note

`DELETE` `/api/notes/:id` Delete a note

`POST` `/api/notes/search` Perform semantic search
using a
natural-language query

`GET` `/api/collections` List user collections

`GET` `/api/tags` List user tags
-----------------------------------------------------------------------

Full API documentation is available in the source code.

## 🧠 Semantic Search Design

DevMind uses a dual-scoring approach to combine semantic understanding
with useful keyword signals.

### 1. Semantic Score

The query is converted into an embedding using the Gemini embedding
model. Each note also has an embedding.

DevMind calculates the **cosine similarity** between the query embedding
and each note embedding.

A higher semantic score means the note is more semantically related to
the query.

### 2. Keyword Ratio

DevMind also calculates the fraction of meaningful query words that
appear in the note's title or content.

This provides an additional signal when multiple notes have very similar
semantic scores.

### 3. Hybrid Ranking

Semantic similarity remains the **primary ranking signal**.

When several notes have very close semantic scores --- within `0.05` ---
the keyword ratio is used as a tie-breaker.

This keeps search focused on **meaning** while still rewarding useful
keyword overlap.

### Example

A user might search:

> "How do I temporarily save my uncommitted Git changes?"

Even if the user does not remember the exact wording of a note such as
**"Git Stash and Cherry-Pick"**, semantic search can still identify it
as a relevant result.

## 🛡️ Graceful AI Failure Handling

Embedding generation is treated as an enhancement rather than a
requirement for successfully saving a note.

If the Gemini embedding service fails:

1.  The note can still be saved.
2.  Its embedding status is recorded as failed.
3.  The user does not lose the note because of an external AI/API
    failure.
4.  Semantic-search functionality can continue for notes that have valid
    embeddings.

This design allows the core note-taking functionality to degrade
gracefully when the AI service is temporarily unavailable.

## 👥 Contributing

DevMind is a student project, but contributions are welcome.

If you have an improvement:

1.  Fork the repository.
2.  Create a feature branch.
3.  Make your changes.
4.  Commit and push your branch.
5.  Open a pull request.

For bugs or feature ideas, please open an issue.
