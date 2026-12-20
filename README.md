# DevMind

DevMind is a personal knowledge workspace for developers. Write Markdown notes,
organize technical references and retrieve them through either literal search
or semantic search powered by Google Gemini embeddings.

**Live application:** [devmind.quangdung.dev](https://devmind.quangdung.dev)

## Features

- **Markdown workspace:** create and edit notes, preview formatted content,
  import individual Markdown files and export notes.
- **Search and discovery:** switch between exact and semantic search, and find
  related notes based on their embeddings.
- **Organization:** group notes into collections, add tags, save favorites and
  optionally request tag/collection suggestions from Gemini.
- **Account security:** password sign-in, optional email verification, Google
  and GitHub OAuth, with explicit linking for existing accounts.
- **Usage controls:** Redis-backed IP abuse limits, per-account sliding-window
  search limits and monthly semantic-search quotas. Bulk Markdown import is
  available to Pro accounts; optional checkout simulation is for demos and does
  not process payments.

## Tech stack

| Area           | Technologies                                                                       |
| -------------- | ---------------------------------------------------------------------------------- |
| Frontend       | React 19, TypeScript, Vite, React Markdown                                         |
| API            | Node.js 24, Express 5, TypeScript                                                  |
| Data           | MongoDB Atlas, Mongoose; Upstash Redis for rate limits and temporary auth state    |
| AI             | Google Gemini, `gemini-embedding-001` with 768-dimensional embeddings              |
| Authentication | HttpOnly cookies, JWT access tokens, refresh sessions, bcrypt, Google/GitHub OAuth |
| Email          | Mailjet HTTPS API                                                                  |
| Testing        | Node.js test runner, Supertest, Playwright                                         |
| Tooling        | pnpm, oxlint, oxfmt, GitHub Actions                                                |
| Deployment     | Azure VM, Docker Compose, Nginx, Cloudflare Tunnel, private GHCR images            |

## Architecture

```mermaid
flowchart LR
    Browser[Browser] -->|HTTPS| Edge[Cloudflare edge]
    Edge -->|Encrypted tunnel| Tunnel
    subgraph VM[Azure VM]
        Tunnel[cloudflared · shared connector]
        subgraph App[DevMind Compose project]
            Nginx[Nginx · React assets] -->|/api| API[Express API]
        end
        Tunnel -->|Private listener and ingress guard| Nginx
    end
    API --> DB[(MongoDB Atlas)]
    API --> Redis[(Upstash Redis)]
    API --> Gemini[Gemini API]
    API --> Mail[Mailjet]
    API --> OAuth[Google and GitHub OAuth]
```

The React client calls relative `/api` URLs. Nginx routes them to Express in
production; Vite proxies them to the local API during development. Routes use
authentication middleware, controllers, focused services and Mongoose models.

### Search and persistence decisions

- **Two retrieval paths:** exact search performs literal, case-insensitive title
  and content matching. Semantic search generates a query embedding and computes
  cosine similarity over the signed-in account's eligible note embeddings in
  Node.js; it does not use a database vector index.
- **Hybrid ranking:** semantic results use cosine similarity plus a small keyword
  bonus (`0.05 × keyword ratio`), then apply a minimum score and a window relative
  to the best match. The API returns up to five results.
- **Content before AI:** note content commits before embedding generation. Vector
  writes check the content revision so an older AI result cannot overwrite a
  newer edit. AI failure leaves the saved note available for reading and exact
  search.
- **Bounded browsing:** the workspace requests 50-note cursor pages; exact-search
  pages return bounded excerpts and fetch full content on selection. Older API
  clients can still request unpaginated responses.
- **Account boundaries:** notes and metadata are scoped to their owner. Session
  cookies use CSRF protection, refresh rotation and revocation; an OAuth email
  collision requires signing in first and explicitly connecting the provider.

## Local setup

### Prerequisites

- Node.js 24 and the pnpm version pinned in [`package.json`](package.json).
- MongoDB and Redis, either local instances or development service endpoints.
- A Google Gemini API key.

### Run the application

Install dependencies from the repository root:

```sh
pnpm install --frozen-lockfile
pnpm --dir server install --frozen-lockfile
pnpm --dir client install --frozen-lockfile
```

Create an ignored `server/.env` with your development settings:

```dotenv
NODE_ENV=development
MONGODB_URI=mongodb://127.0.0.1:27017/devmind
REDIS_URL=redis://127.0.0.1:6379
GEMINI_API_KEY=replace-with-your-development-key
COOKIE_AUTH_ORIGINS=http://localhost:5173
COOKIE_AUTH_JWT_SECRET=replace-with-a-random-jwt-secret-at-least-32-characters
COOKIE_AUTH_CSRF_SECRET=replace-with-a-different-random-csrf-secret-at-least-32-characters
```

Replace the placeholders before starting. Generate each secret independently
with `openssl rand -hex 32`; do not reuse production credentials. Password
registration works without Mailjet when email verification is disabled.

```sh
pnpm dev
```

| Service | Local address         |
| ------- | --------------------- |
| Web     | http://localhost:5173 |
| API     | http://localhost:8080 |

If the API uses another address, set `DEVMIND_DEV_API_ORIGIN` in the Vite process
environment. Include the exact browser origin in `COOKIE_AUTH_ORIGINS`.

### Configuration

| Setting                                             | Purpose                                                    |
| --------------------------------------------------- | ---------------------------------------------------------- |
| `MONGODB_URI`, `REDIS_URL`                          | Database and Redis connections                             |
| `GEMINI_API_KEY`                                    | Embeddings and organization suggestions                    |
| `COOKIE_AUTH_ORIGINS`                               | Exact browser origins allowed to use cookie authentication |
| `COOKIE_AUTH_JWT_SECRET`, `COOKIE_AUTH_CSRF_SECRET` | Distinct backend-only signing secrets                      |
| `EMAIL_VERIFICATION_ENABLED`                        | Enable one-time registration links through Mailjet         |
| `GOOGLE_AUTH_ENABLED`, `GITHUB_AUTH_ENABLED`        | Enable configured OAuth providers                          |

See the [deployment and authentication guide](deploy/azure/README.md) for full
provider variables, callback URLs, token lifetimes and optional demo settings.
Keep secrets out of frontend variables, images, source control and logs.

## API overview

| Method                 | Endpoint                                | Purpose                                                 |
| ---------------------- | --------------------------------------- | ------------------------------------------------------- |
| `GET`                  | `/api/auth/csrf`                        | Obtain a credential or session CSRF proof               |
| `POST`                 | `/api/auth/register`, `/api/auth/login` | Register or sign in with a password                     |
| `GET`                  | `/api/auth/session`                     | Discover the current cookie session                     |
| `POST`                 | `/api/auth/refresh`, `/api/auth/logout` | Rotate or revoke the session                            |
| `GET`                  | `/api/notes?page=true`                  | Browse owned notes with optional tag/collection filters |
| `POST`                 | `/api/notes`                            | Save a note and generate its embedding                  |
| `GET`, `PUT`, `DELETE` | `/api/notes/:id`                        | Read, update or delete an owned note                    |
| `POST`                 | `/api/notes/search`                     | Search with `mode: "exact"` or `mode: "semantic"`       |
| `POST`                 | `/api/notes/suggestions`                | Suggest tags and collections for a draft                |
| `GET`                  | `/api/collections`, `/api/tags`         | Browse owned organization metadata                      |
| `GET`                  | `/api/health`, `/api/ready`             | API liveness and MongoDB/Redis readiness                |

Note and metadata endpoints require authentication. Browser writes also require
the appropriate CSRF proof; cookie credentials alone are insufficient. Route
contracts live in [`server/src/routes`](server/src/routes); provider setup and
security requirements are in the [authentication guide](deploy/azure/README.md#provider-configuration).

## Background note embeddings

Creating or editing note content persists the note and its MongoDB job atomically,
then responds without waiting for Gemini. The existing response shape and
`pending` / `success` / `failed` statuses remain; new content is immediately
available to exact search and becomes eligible for semantic search after indexing.
Bulk Markdown imports follow the same lifecycle.

One background worker runs inside the API process. It coalesces edits to the
latest revision, claims jobs with expiring leases, and retries transient failures
with bounded exponential backoff. Worker metadata is private. Existing unscheduled
pending/failed notes are not automatically backfilled.

See [embedding operations](deploy/azure/README.md#background-embedding-worker)
for limits, recovery, deployment compatibility and the worker-disable switch.

## Testing

```sh
pnpm check                       # Formatting, lint, types, builds and API tests
pnpm --dir client exec playwright install --only-shell chromium
pnpm --dir client test            # Browser regression tests
```

The API suite uses Node.js's test runner, module mocks and Supertest. Some
integration tests are opt-in and require disposable MongoDB/Redis instances;
CI supplies those services for session, ownership and registration tests.
Browser tests cover cookie authentication and workspace interactions. Use
isolated test databases: test suites create and delete records.

## Deployment

Nginx and Express run as separate containers on an Azure VM, behind an existing
Cloudflare Tunnel and a connector-restricted private listener. MongoDB Atlas,
Upstash Redis, Gemini and Mailjet remain external services. The Compose project
has its own network, runtime secrets and resource limits.

The **Azure DevMind** workflow builds and inspects images on GitHub runners,
tests them under production container limits and publishes them privately to
GHCR. Pushes to `main` publish images; deployment requires manual dispatch on
`main`, successful source CI and owner approval in the `azure-devmind`
environment. Public verification failures trigger application rollback.

The [deployment guide](deploy/azure/README.md) covers immutable image releases,
private runtime configuration, database maintenance and recovery. Preserve the
existing signing secrets, session database and provider callbacks when releasing
or rolling back. The Northflank backend and Vercel frontend remain available as
a hosting rollback option.

## Project structure

```text
client/src/        React workspace, Markdown editor and cookie-session client
client/test/       Playwright browser tests
server/src/        Express routes, controllers, services and Mongoose models
server/test/       API, auth, concurrency and service tests
server/scripts/    Deployment smoke and database maintenance commands
deploy/azure/      Container routing, release workflow support and recovery guide
```

## Documentation

- [Deployment, authentication and recovery](deploy/azure/README.md)
- [Database tag-index migration](deploy/azure/README.md#database-maintenance-and-demo-billing)
- [API route definitions](server/src/routes)
- [CI workflow](.github/workflows/ci.yml)

## Contributing

Open an issue for a bug or proposed improvement. Make focused changes on a
feature branch, run `pnpm check`, and open a pull request with the behavior and
validation described. The repository owner reviews and merges changes.
