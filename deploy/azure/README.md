# DevMind deployment and authentication guide

This guide covers releases, recovery, provider configuration and database
maintenance. For product architecture and local setup, see the
[root README](../../README.md).

## Azure services and release workflow

Production is `https://devmind.quangdung.dev`. Nginx and Express run in a
separate Compose project on the existing shared VM. The checked-in
[Compose definition](compose.yaml) caps the API at 192 MiB and Nginx at 24 MiB,
disables container swap and gives DevMind lower CPU/OOM priority than Yume.
The listener is private; the [ingress guard](ingress-guard.sh) admits the
existing tunnel connector. Do not expose the API directly or broaden this guard.

The [Azure DevMind workflow](../../.github/workflows/azure.yml) builds images
on GitHub runners, inspects complete image layers and tests the production
Compose definition against disposable MongoDB/Redis services. Pushes to `main`
publish private GHCR images; they do not deploy the VM. To release a reviewed
commit, manually dispatch **Azure DevMind** on `main` and approve its
`azure-devmind` environment. Deployment requires successful source CI and uses
immutable API/web image digests.

The workflow authenticates to Azure with repository/environment-scoped OIDC.
Runtime secrets remain on the VM; short-lived registry credentials are encrypted
in transit and removed after use. Do not copy secrets into workflow inputs,
frontend variables, images, PR descriptions or logs.

| Path                             | Purpose                                                    |
| -------------------------------- | ---------------------------------------------------------- |
| `/etc/devmind/api.env`           | Private backend runtime environment; root-owned, mode 0600 |
| `/srv/devmind/compose.yaml`      | Reviewed service definition                                |
| `/srv/devmind/release.env`       | Current API/web image digests                              |
| `/srv/devmind/previous.env`      | Previous API/web image digests, when available             |
| `/srv/devmind/bin/deploy`        | Release and rollback entry point                           |
| `/srv/devmind/bin/ingress-guard` | Connector-restricted host ingress                          |

The [deployment script](deploy.sh) checks available memory, serializes releases,
verifies internal frontend/database readiness and compares Yume's container IDs
and start times against its saved baseline. The workflow checks public DevMind
availability and rolls back only when that release fails its own acceptance
checks. Verify Yume separately during cross-application acceptance; a public
Yume probe must not roll back an otherwise healthy DevMind release. Never
restart Yume, recreate the connector, change its ingress rule or run a global
Docker prune as part of a DevMind release.

## Recovery and rollback

Use the installed deployment script through the established private operator
access. To restore the previous digest pair:

```sh
sudo /srv/devmind/bin/deploy --rollback
```

Recovery can use approved images already cached on the VM if GHCR is unavailable.
With no previous release, rollback stops DevMind's API/Nginx and removes its
release reference. It does not change MongoDB, Redis or Yume.

The existing Northflank backend and Vercel frontend remain a hosting rollback
option. Preserve their settings, signing secrets, session database and provider
callbacks. Check code/schema compatibility before switching traffic. Cookies
from the Azure hostname do not transfer to the Vercel hostname; users may need
to sign in again. Never introduce a database migration as an implicit rollback
step. The provider-only account limitations below still apply when disabling
OAuth.

## Cookie and proxy configuration

Set `COOKIE_AUTH_ORIGINS` to exact browser origins. Production requires HTTPS;
local development permits HTTP loopback origins. Do not mix HTTP development
origins with HTTPS production origins in one configuration. Keep
`COOKIE_AUTH_JWT_SECRET` and `COOKIE_AUTH_CSRF_SECRET` distinct, random and at
least 32 characters; preserve existing values during releases. Access lifetime
is controlled by `AUTH_ACCESS_TTL_SECONDS` (default 900); absolute refresh
lifetime by `AUTH_REFRESH_TTL_SECONDS` (default 2592000).

Configure `TRUST_PROXY` for the actual proxy path (one hop for the production
Nginx-to-Express path). Preserve forwarded-header normalization and the private
listener. Request logs must omit OAuth callback query strings, verification
tokens and cookie headers. Liveness `/api/health` is independent of database
readiness; `/api/ready` checks both MongoDB and Redis. SIGTERM/SIGINT close HTTP,
MongoDB and Redis connections with a ten-second shutdown deadline.

## Provider configuration

The following procedures apply when configuring another environment or rotating
provider settings. Keep current working callbacks until rollback no longer needs
them. Provider credentials stay on the backend.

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

## Database maintenance and demo billing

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

## AI organization settings

The editor's **Suggest tags & collection** action sends the draft title, up to
2,400 characters of content, and up to 40 owned tag names and 40 owned collection
names to Gemini. Users choose which suggestions to apply; normal note writes
save them. `GEMINI_SUGGESTION_MODEL` defaults to `gemini-3.1-flash-lite`;
`GEMINI_SUGGESTION_TIMEOUT_MS` defaults to 10000. Requests are limited to ten
per account per hour, with usage tracked separately from semantic search.

## Alternative hosting

For an alternative deployment, Render can run the backend from `server` and
Vercel can build the frontend from `client`. Set `VERCEL_API_ORIGIN` to the
backend's bare HTTPS origin and allow the exact frontend origin in
`COOKIE_AUTH_ORIGINS`. This is not the current Azure deployment path.

To test same-origin API routing in an isolated preview, set
`VERCEL_API_ORIGIN` to the staging Render HTTPS origin without an `/api`
suffix, allow the exact approved preview origin on the backend, and redeploy.

Authentication uses same-origin cookies. Keep the existing cookie secrets and session database during a coordinated rollout so existing sessions can continue. Previously issued bearer tokens are rejected, and users with only a legacy token need to sign in again.

## Deployment acceptance record

The Azure deployment and acceptance record is in
[PR #85](https://github.com/LiLQD/DevMind/pull/85). It distinguishes automated
checks from the owner's normal-browser GitHub OAuth verification. This record
is historical evidence, not a request to repeat production tests during routine
releases. Keep temporary test data separate from real owner accounts and sessions.

## Background embedding worker

The API process runs one embedding call at a time using jobs embedded in note
documents. Note persistence and scheduling are one MongoDB write; no Redis queue,
separate worker container, change stream, heartbeat or new service is required.
The existing 0.5 CPU / 192 MiB container and 96 MiB heap limits remain unchanged.

- Each content revision resets the job to `pending`, attempt zero, available now.
  Metadata-only or identical-content edits leave work unchanged. Rapid edits
  coalesce; intermediate revisions need not be sent to Gemini.
- Atomic claiming reserves an attempt and sets a random lease token and a
  60-second availability deadline. Completion requires the same note, account,
  revision, token and an unexpired lease. Background writes never change note
  timestamps. Deleted notes cannot be recreated by completion.
- Gemini calls have a 20-second abort deadline, with SDK retries disabled.
  Transient errors retry up to five total provider attempts per revision, using
  5/10/20/40-second delays plus up to 20% jitter. Google `RetryInfo` delays are
  honored when supplied by the SDK. Permanent HTTP errors fail promptly.
  Provider failures also briefly pause the local worker to avoid hammering an
  unavailable provider across many notes.
- Queued, claimed and retrying work all retains public status `pending`.
  Successful jobs become `success`; exhausted/permanent failures become `failed`.
  A content edit schedules a fresh attempt budget. Existing vectors remain
  ineligible for semantic search while status is pending or failed.
- SIGTERM/SIGINT stops claiming, drains for up to three seconds, then cancels
  outstanding provider work and attempts to release its lease. The existing
  ten-second process shutdown deadline remains. If release fails or the process
  crashes, the lease expires and work is recovered. Expired final attempts are
  finalized without another provider call.
- Delivery is at least once. A crash after a provider response but before a
  confirmed database completion may repeat the provider call. Fencing prevents
  stale state writes, but cannot guarantee exactly-once provider billing. Usage
  metering is best effort per attempted provider call, including retries.

An indexed look-ahead selects the earliest scheduled job. Empty-queue polling
backs off from approximately two to sixty seconds with jitter, using one indexed
read per idle tick. Local writes coalesce wake-up hints. Scheduled retries and
lease expirations cap the next delay, so a short retry is not extended by idle
backoff. There is no in-memory queue of note contents or unbounded batch fetch.
Other processes' newly queued work can wait up to sixty seconds for discovery.
MongoDB outages back off; durable jobs remain for recovery.

### Release and recovery

`EMBEDDING_WORKER_ENABLED=false` disables processing while HTTP writes continue
persisting durable jobs. Unset or `true` enables the worker. This is an operational
pause switch, not a return to synchronous Gemini calls. When multiple API
processes run, concurrency is one per process; atomic leases coordinate ownership.

The additive `scheduled_embeddings` partial index covers
`embeddingJob.availableAt, _id` only for explicitly scheduled pending jobs.
No TTL index is used: expiration must never delete a note. Normal model
initialization awaits indexes before starting the worker. Environments with
`autoIndex` disabled must provision this index during an approved release before
processing starts. Inspect only index metadata and approved synthetic fixtures;
do not use production credentials for tests.

Existing successful embeddings are preserved. Historical pending/failed notes
without job metadata are not automatically scheduled. No production migration
or backfill is included in the PR. Any historical recovery requires separate
approval because it writes data and can incur provider usage.

Prefer pausing the worker on the new release for an operational rollback: jobs
and notes remain durable and resumable. Do not blindly restore a pre-worker image
while private job metadata exists. Older schemas do not know its projection rules,
and older synchronous writers do not maintain the new job state. An old-image
rollback requires a reviewed compatibility release, or separately approved
quiescing/export/removal of job metadata after stopping all workers. Preserve
note content, revisions, vectors and existing application secrets. Mixed old/new
writers are not a supported rolling-release mode.

### Verification

The existing Node/Supertest suite verifies immediate persistence, coalescing,
competing claims, lease recovery, retry limits, database/provider failures,
deletion, account isolation and response privacy. Socket-free scheduler tests
verify adaptive polling, due retries, provider cooldown and graceful shutdown.
CI reruns the focused embedding suites with disposable MongoDB under the actual
production CPU/memory/heap limits. No real Gemini calls are made by these tests.

## Authenticated search sliding window

`POST /api/notes/search` admits at most 50 requests per authenticated account in
any rolling hour, shared across exact and semantic modes and across IP addresses.
The limiter runs after cookie authentication/CSRF checks and before the search
handler. Account identity comes only from the authenticated session. Admitted
requests consume a slot even if subsequent validation, monthly quota checking or
provider work fails; rejected user-window requests add no record.

The existing general IP limit (200 requests / 15 minutes), search IP limit
(50 / hour) and MongoDB monthly semantic quota remain unchanged. IP protection
runs first, so users behind one IP still share its 50-search allowance. Moving
between IPs no longer resets an account's rolling-hour budget. An IP rejection
never reserves a user slot; a user rejection never reaches the monthly quota or
Gemini. No IP trust/proxy configuration changes are included.

One atomic Lua `EVAL` uses Redis `TIME`, removes scores at or before the exact
window boundary, checks cardinality, and records accepted requests with unique
UUID members. Scores use server microseconds, so equal timestamps do not merge
requests. `ZADD NX` prevents a retransmitted member from changing its score or
extending its lifetime. At most 50 members are stored under
`devmind:rate-limit:user-search:v1:<accountId>`. Accepted new members set a one-hour
TTL rounded up by one millisecond to cover microsecond score precision; rejected
requests never refresh it. Inactive keys expire automatically.
There are no per-request auxiliary keys or background cleanup/polling commands.

A user rejection keeps the existing HTTP 429 JSON shape and sends `Retry-After`
rounded upward from the oldest relevant accepted record's expiry. Its standard
rate-limit headers describe the exhausted user policy. Successful requests retain
the upstream IP-policy headers; these describe the IP budget rather than a
combined allowance. IP rejections retain their existing headers and retry rules.
Redis errors and invalid script replies fail closed through the existing API
error handler, retaining the current 500 response contract. No local fallback
or new Redis retry policy is introduced.

### Upstash compatibility and command consumption

The existing ioredis TCP/TLS client and `REDIS_URL` are reused. Upstash documents
[atomic Lua EVAL, Redis TIME and ioredis support](https://upstash.com/docs/redis/commands/scripting/eval).
The script declares its single key through `KEYS`; request values are arguments,
so the script body stays constant. Direct EVAL uses one network round trip even
after script-cache eviction; it avoids SCRIPT LOAD and NOSCRIPT retry round trips
at the cost of resending the small script body. No Upstash-specific Lua extensions
or additional libraries are required.

One network call is not one metered command. Under Upstash's documented
[billing rules](https://upstash.com/docs/redis/overall/billing), this script costs:

| Outcome                                        | Internal commands                                    | Total including EVAL |
| ---------------------------------------------- | ---------------------------------------------------- | -------------------- |
| New admission                                  | TIME, ZREMRANGEBYSCORE, ZCARD, ZADD, PEXPIRE, ZRANGE | 7                    |
| Rejection                                      | TIME, ZREMRANGEBYSCORE, ZCARD, ZRANGE                | 5                    |
| Existing-member retransmission below the limit | TIME, ZREMRANGEBYSCORE, ZCARD, ZADD, ZRANGE          | 6                    |

These counts are additional to the existing IP limits, temporary auth-state
operations and any replicated-command charges. Do not infer remaining account
quota or cost from the script's single round trip. No provider plan, billing
setting, live command allowance or production key was inspected or modified.

### Verification and rollout

`SEARCH_WINDOW_TEST_REDIS_URL` enables focused regressions against disposable
loopback Redis. CI supplies its existing Redis service and fails if the URL is
missing. Tests use 50 concurrent Redis clients and HTTP workers to verify exact
admission counts, independent accounts, server-clock scoring, equal timestamps,
window-boundary pruning, inactive expiry, stable rejection TTL, response headers,
IP-policy interaction and fail-closed behavior. Existing authenticated API tests
continue verifying exact search and MongoDB monthly semantic boundaries.

The new key namespace is additive and needs no data migration. Existing IP and
monthly counters are neither reset nor copied. Its account windows start empty
when code is deployed; prior accepted search history is not reconstructed. An
old-code rollback stops consulting these additive keys, which expire naturally,
while existing IP and monthly policies remain. This PR performs no deployment or
production Redis writes.
