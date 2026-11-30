# IdentityHub – NHI → Jira · Technical Specification

> Companion to [`DECISIONS.md`](DECISIONS.md). That document says **what** was decided and **why**; this one says **how** the system works. Decision IDs (e.g. `S1`, `T1`) link the two.
>
> Status: matches the implementation at submission (2026-11-29). It was written before the code and updated whenever the implementation changed something; each such change also has a row in the decision log.

## Contents

1. [Overview](#1-overview)
2. [Architecture](#2-architecture)
3. [Tenancy and identity](#3-tenancy-and-identity)
4. [Security model](#4-security-model)
5. [Data model](#5-data-model)
6. [REST API](#6-rest-api)
7. [Jira integration](#7-jira-integration)
8. [Key flows](#8-key-flows)
9. [Frontend](#9-frontend)
10. [Configuration and running](#10-configuration-and-running)
11. [Testing strategy](#11-testing-strategy)
12. [Scaling and evolution](#12-scaling-and-evolution)
13. [Known limitations](#13-known-limitations)
14. [Bonus: NHI Blog Digest (not built)](#14-bonus-nhi-blog-digest-not-built)

---

## 1. Overview

IdentityHub users discover problems with non-human identities (stale service accounts, overprivileged keys, expiring credentials). This PoC lets them report each problem ("finding") to their Jira workspace:

- **From the UI:** log in, connect Jira, pick a project, fill in a finding form, and see the project's recent findings.
- **From machines:** scanners and CI/CD pipelines call `POST /api/v1/findings` with an API key.

### Goals

- Correct isolation between users ("no data interference", R3).
- Credentials handled the way a security product should handle them.
- Clear behavior in every state, not only on success (loading, empty, error, stale).
- Runs with one command and no external infrastructure.

### Non-goals (PoC)

- Organizations, roles and invites (T1).
- OAuth 2.0 (3LO) for Jira: designed for, not built (S2).
- Jira Server / Data Center (P10). Several Jira sites per user (P12).
- Password reset, email verification, MFA (P7).
- Projects that require extra custom fields on create (P11).

---

## 2. Architecture

### 2.1 Components

```mermaid
flowchart LR
  subgraph Browser
    SPA[Angular SPA<br/>apps/web]
  end
  subgraph CI[Scanners / CI pipelines]
    BOT[HTTP client<br/>+ API key]
  end
  subgraph Server[Node process, one origin]
    STATIC[Static files<br/>built SPA]
    API[NestJS API<br/>/api/v1]
    DB[(SQLite<br/>Prisma)]
  end
  JIRA[Jira Cloud<br/>REST API v3]

  SPA -- "cookie session + CSRF header" --> API
  BOT -- "Authorization: Bearer ihk_…" --> API
  SPA -. loads .-> STATIC
  API --> DB
  API -- "user's own Jira token" --> JIRA
```

- **The SPA never talks to Jira.** The backend is a backend-for-frontend that owns every credential and every Jira call (A2).
- **The UI and the API are separate apps** that share only a contracts package (`packages/shared`: types, enums, validation limits). No runtime logic is shared.

### 2.2 Runtime topology (A7)

| Mode                 | Command       | Processes                                                                                                  |
| -------------------- | ------------- | ---------------------------------------------------------------------------------------------------------- |
| Reviewer / prod-like | `npm start`   | One Node process. Nest serves the built SPA and `/api/v1` on port 3000                                     |
| Development          | `npm run dev` | Angular dev server (`:4200`, proxies `/api` → `:3000`) + Nest in watch mode + shared package in watch mode |

Serving everything from one origin means no CORS configuration and simple `SameSite` cookies.

### 2.3 Repository layout (A1)

```
apps/
  api/                       NestJS backend
    prisma/                  schema, migrations, seed
    src/
      config/                typed env loading (fail fast)
      common/                Problem Details exception + filter, validation pipe
      crypto/                AES-256-GCM, SHA-256, random tokens
      prisma/                Prisma client wrapper
      tenancy/               Principal types, TenantContext (AsyncLocalStorage)
      auth/                  sign-up/login/logout, sessions, CSRF, global AuthGuard
      jira/                  credential providers, JiraClient, error mapping, ADF builder,
                             connection + projects endpoints
      findings/              create + list findings, secret redaction, idempotency/audit
      service-accounts/      machine identities, API keys, key authentication
  web/                       Angular SPA
    src/app/
      core/                  API client, error interceptor, auth store and guards, user-scope reset, icons
      features/auth/         login, sign-up pages
      features/jira/         connection store, connect / status / disconnect
      features/findings/     project picker + store, finding form, recent findings table + store
      features/service-accounts/  store, list, create, show-once key dialog, add / revoke keys
      shared/                form-error helpers, clock; ui/: error banner, confirm dialog, severity badge,
                             status pill, relative-time pipe
packages/
  shared/                    enums, request/response types, validation limits
scripts/setup.mjs            creates .env, runs migrations and seed (idempotent)
docs/                        DECISIONS.md, TECH_SPEC.md, images/ (README screenshots)
apps/web/public/icons/       the SVG icons (U8a)
```

### 2.4 Backend request pipeline

```
request
  → helmet (security headers)
  → cookie-parser
  → JSON body parser          (100 kB limit; no other body formats are parsed)
  → ClsMiddleware             (opens the AsyncLocalStorage context for this request)
  → JsonOnlyMiddleware        (415 for a body that isn't JSON)
  → ThrottlerGuard            (rate limits, global + stricter on credential endpoints)
  → AuthGuard                 (session or API key → Principal → TenantContext; CSRF check)
  → ValidationPipe            (DTO validation; unknown fields rejected)
  → controller → service → tenant-scoped repository / JiraClient
  → ProblemDetailsFilter      (every error rendered as application/problem+json)
```

---

## 3. Tenancy and identity

### 3.1 Model (T1)

- **A tenant is a user.** Every row we own has a `tenantId` column, which equals the user's id today.
- **Data shared between users lives in Jira, not in our database.** When several users connect to the same Jira project, each sees all of the app's findings in it (P5/P6). Jira's own permissions decide visibility, because every Jira call uses the requesting user's own credentials.
- **Our database holds only private, per-tenant data:** sessions, encrypted Jira credentials, service accounts and API keys, and the finding audit log.

### 3.2 Principal

The AuthGuard turns every authenticated request into exactly one `Principal`:

| Kind              | Comes from                    | Carries                                                            |
| ----------------- | ----------------------------- | ------------------------------------------------------------------ |
| `user`            | Session cookie                | `tenantId`, `userId`, `email`, `sessionId`                         |
| `service_account` | `Authorization: Bearer ihk_…` | `tenantId` (the owner's), `serviceAccountId`, `apiKeyId`, `scopes` |

A service account belongs to its owner's tenant. So when an API key creates a finding, the owner's Jira connection is used (S4).

### 3.3 Centralized scoping

- `TenantContext` stores the principal in **AsyncLocalStorage** (`nestjs-cls`). Concurrent requests can't see each other's principal.
- Every tenant-owned table has a **repository** (`ServiceAccountRepository`, `JiraConnectionRepository`, `FindingRecordRepository`). Repositories read `tenantId` from `TenantContext` inside every query. Services and controllers never handle `tenantId`, so scoping can't be forgotten or spoofed through a request body.
- **Lookups by id always include `tenantId`.** Another tenant's id therefore returns **404**, not 403, so we don't confirm the record exists.
- **Authentication lookups are deliberately cross-tenant:** finding a session by its token hash, a user by email at login, and an API key by its hash. No tenant is known yet at that point; the credential itself identifies it. Everything after authentication is tenant-scoped.

### 3.4 Moving to organizations later

1. Add `Organization` and `User.orgId`.
2. Make `TenantContext` resolve `tenantId = user.orgId`.
3. Backfill one organization per existing user and rewrite `tenantId` values.

What that covers, and what it doesn't:

- **Tenant-scoped data** (service accounts, finding records) keeps working through `TenantContext`, with no query changes.
- **Credentials don't.** A Jira connection belongs to a person: with `JiraConnection.tenantId` unique, an org would end up sharing one member's Jira token, which lets members act with permissions they don't have (the privilege-escalation risk in the T1 notes of `DECISIONS.md`). So `JiraConnection` gets a `userId` (unique per user, still carrying `tenantId`) and is looked up by the acting user.
- **Service accounts** no longer have a single owner whose connection they use. They get a `createdByUserId` and either use that user's connection (today's S4 behaviour) or, as the production path, an org-level bot connection (§12 item 7).

Other org-level sharing rules are new features layered on top.

---

## 4. Security model

### 4.1 Threats and mitigations

| Threat                                               | Mitigation                                                                                                                                                                                       | Decision |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------- |
| Session theft through XSS                            | Session id in an `HttpOnly` cookie that JavaScript can't read. CSP via helmet                                                                                                                    | S1, S6   |
| CSRF                                                 | `SameSite=Lax` + a synchronizer token: stored in the session, sent to the browser in a readable cookie, echoed in a header, and compared with the session's copy on every state-changing request | S1       |
| Session fixation                                     | A new session id is issued on every login, and any previous one is deleted                                                                                                                       | S1       |
| Stolen DB → usable sessions or keys                  | Only SHA-256 hashes of session tokens and API keys are stored                                                                                                                                    | S1, S4   |
| Stolen DB → Jira access                              | Jira tokens encrypted with AES-256-GCM. The key lives outside the DB (env var; KMS in production)                                                                                                | S3       |
| Password guessing                                    | argon2id hashes, 10 attempts/min/IP on credential endpoints, the same response and similar timing for unknown email vs wrong password                                                            | S1b, S6  |
| Cross-tenant reads/writes (IDOR)                     | Tenant-scoped repositories; every lookup by id includes `tenantId`                                                                                                                               | T1       |
| Mass assignment (`tenantId` in a body)               | Global ValidationPipe with `whitelist` + `forbidNonWhitelisted`                                                                                                                                  | S6       |
| One user's request running with another's Jira token | A `JiraClient` is built per call from the caller's credentials. No singleton, no shared cache                                                                                                    | T2.1     |
| SSRF through the Jira site URL                       | Site URL must match `https://<name>.atlassian.net`. Fetches don't follow redirects                                                                                                               | §7.1     |
| JQL injection through the project key                | Key must match `^[A-Z][A-Z0-9_]{1,9}$` before going into JQL, and is quoted                                                                                                                      | §7.4     |
| Secrets pasted into findings, spreading through Jira | Server-side redaction of known secret patterns in every text field, before anything is sent                                                                                                      | S5       |
| Abuse of the public API                              | Scoped, revocable, expiring keys. Rate limiting. Idempotency keys stop duplicates from retries                                                                                                   | S4, S6   |
| Leaking internals in errors                          | Unknown errors become a generic 500 Problem Details. The stack trace goes to the server log only                                                                                                 | A9       |

### 4.2 Sessions (S1)

- **Cookie `ih_session`:** 256-bit random token. `HttpOnly`, `SameSite=Lax`, `Path=/`, and `Secure` when `NODE_ENV=production` (S1a).
- **Database row `Session`:** `id = sha256(token)`, `userId`, `csrfToken`, `lastSeenAt`, `expiresAt`.
- **Lifetimes:** 12 h absolute, 1 h idle. `lastSeenAt` is updated at most once a minute. Expired rows are deleted when they're next seen, and every login also deletes all expired or idle sessions.
- **Logout** deletes the row, so the session ends immediately, and clears both cookies.
- **Multiple sessions per user** (several tabs, devices) are allowed.

### 4.3 CSRF

A **synchronizer token**: the server keeps the token in the session and compares the header against that copy. (It is delivered in a cookie, but this isn't the cookie-to-header "double-submit" pattern, because the server never trusts the cookie's value.)

- **Cookie `XSRF-TOKEN`:** readable by JavaScript, holds the session's `csrfToken`. Set at login and sign-up.
- **Angular** automatically copies it into the `X-XSRF-TOKEN` header on state-changing requests. This is the default `HttpClient` XSRF support.
- **AuthGuard** compares the header to the session's stored `csrfToken` in constant time on every non-GET/HEAD/OPTIONS request authenticated by cookie.
- **API-key requests are exempt.** Browsers never attach `Authorization` headers on their own, so these requests can't be forged cross-site.

### 4.4 Jira credentials (S2, S3)

- **Collected once:** the user enters site URL, account email and API token. They're verified with `GET /rest/api/3/myself` before being stored.
- **Stored** as `v1.<iv>.<authTag>.<ciphertext>`: AES-256-GCM with a random 96-bit IV per value. The GCM auth tag detects tampering.
- **Never returned** to the browser. The status endpoint returns only the site, email, Jira display name and last verification time.
- **Disconnect** deletes the row.

### 4.5 API keys (S4)

- **Format:** `ihk_` + 43 base64url characters (256 bits of randomness). The `ihk_` prefix makes leaked keys easy for secret scanners to recognize.
- **Stored:** `sha256(key)` plus a non-secret display prefix (`ihk_` + 8 characters). The plaintext is returned **once**, at creation.
- **Metadata:** `createdAt`, `expiresAt`, `lastUsedAt`, `revokedAt`.
- **Every key expires (S4e):** 90 days unless the caller chooses 1–365; there is no "never". A key that never expires is itself the kind of NHI finding IdentityHub reports.
- **At most 2 active keys per account (S4d):** enough to rotate without downtime; a third gets `409 key-limit-reached`. Revoked and expired keys don't count.
- **Names (S4f):** unique per tenant, also after the account is revoked, so the audit trail stays unambiguous; reusing a revoked account's name gets `409 name-taken`: "You revoked a service account with this name earlier" (S4h).
- **Responses that carry a plaintext key** (`POST /service-accounts`, `POST /service-accounts/:id/keys`) are sent with `Cache-Control: no-store`. The account and its first key are created in one transaction.
- **Rotation:** add a new key, switch the pipeline to it, revoke the old key. Revoking a service account revokes all its keys.
- **Scope:** only `findings:create` exists. Routes opt in to API keys with `@AllowApiKey(scope)`.
- **Check order (S4c):** the key is checked first, so an unknown, revoked or expired key is always `401`, and a valid key is `403` on a route that doesn't accept keys or when it lacks the scope. The `Bearer` scheme is matched case-insensitively (RFC 7235). A request with an `Authorization` header never falls back to the session cookie.
- **Tenant integrity (S4b):** `ApiKey` references its service account through a composite foreign key `(serviceAccountId, tenantId)`, so a key can't belong to a different tenant than its account. The principal's tenant is read from the service account.
- **`lastUsedAt`** is refreshed at most once a minute.
- **Known limitations:**
  - the key uses its owner's Jira connection. If the owner disconnects Jira, calls fail with `409 jira-not-connected`;
  - if the owner reconnects Jira **to a different site**, existing keys silently create their tickets on the new site. Nothing warns the owner or the pipelines.

### 4.6 Secret redaction (S5)

Applied on the server to `title`, `identityIdentifier` and `description`, for UI and API callers alike, before anything is stored or sent to Jira:

| Pattern                                       | Example                                                                                         | Becomes                                               |
| --------------------------------------------- | ----------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| AWS access key id                             | `AKIAIOSFODNN7EXAMPLE`                                                                          | `AKIA…MPLE`                                           |
| AWS secret keys (S5c)                         | `aws_secret_access_key = wJalr…`, `"SecretAccessKey": "wJalr…"`, `AWS_SECRET_ACCESS_KEY=wJalr…` | the name and punctuation kept, the value `[REDACTED]` |
| GitHub tokens                                 | `ghp_…`, `github_pat_…`                                                                         | `ghp_…xxxx`                                           |
| Slack tokens                                  | `xoxb-…`                                                                                        | `xoxb…xxxx`                                           |
| Google API keys                               | `AIza…`                                                                                         | `AIza…xxxx`                                           |
| Atlassian API tokens                          | `ATATT…`                                                                                        | `ATAT…xxxx`                                           |
| IdentityHub API keys                          | `ihk_…`                                                                                         | `ihk_…xxxx`                                           |
| JWTs                                          | `eyJ….eyJ….sig`                                                                                 | `eyJh…xxxx`                                           |
| Private keys (PEM, PGP `… PRIVATE KEY BLOCK`) | `-----BEGIN … PRIVATE KEY----- …`; with no END line, everything to the end of the text          | `[REDACTED PRIVATE KEY]`                              |

- The response includes `redactedSecrets: <count>`, so the UI can say "We masked 1 secret before sending this to Jira" (see §6.4).
- The regexes are linear (no nested quantifiers); a test checks that a 100 kB adversarial input finishes in under 100 ms.
- Redaction is pattern-based, so it reduces the risk but can't remove it. The form also tells users not to paste secrets.

### 4.7 HTTP hardening (S6)

- **helmet** with a Content-Security-Policy:
  - `default-src 'self'`;
  - `style-src 'self' 'unsafe-inline'`, because Angular and Material inject inline styles;
  - no inline scripts.
- **@nestjs/throttler:**
  - global: 100 requests/min/IP;
  - credential endpoints: 10/min/IP;
  - `POST /findings`: 30/min per caller (user or service account). A route guard after `AuthGuard` counts per principal, because the global throttler runs before authentication and only sees the IP (S6e).
- **Request bodies (S6c):** JSON only, up to 100 kB. A body with any other content type gets `415 unsupported-media-type`. Because HTML forms can't send JSON, a malicious page can't submit our login form cross-site (login CSRF).

---

## 5. Data model

SQLite through Prisma 7 (A3, K1c). Schema: `apps/api/prisma/schema.prisma`.

```mermaid
erDiagram
  User ||--o{ Session : has
  User ||--o| JiraConnection : "tenantId = user.id"
  User ||--o{ ServiceAccount : "tenantId = user.id"
  ServiceAccount ||--o{ ApiKey : has
  User ||--o{ FindingRecord : "tenantId = user.id"

  User { string id PK; string email UK; string passwordHash; datetime createdAt }
  Session { string id PK "sha256(token)"; string userId FK; string csrfToken; datetime lastSeenAt; datetime expiresAt }
  JiraConnection { string id PK; string tenantId UK; string siteUrl; string email; string tokenCiphertext; string jiraAccountId; string jiraDisplayName; datetime lastVerifiedAt }
  ServiceAccount { string id PK; string tenantId; string name "unique per tenant"; string scopes; datetime revokedAt }
  ApiKey { string id PK; string tenantId FK "composite FK with serviceAccountId"; string serviceAccountId FK; string prefix; string keyHash UK; datetime expiresAt; datetime lastUsedAt; datetime revokedAt }
  FindingRecord { string id PK; string tenantId; string source; string actorId; string siteUrl; string projectKey; string status; string issueKey; string idempotencyKey "unique per tenant"; string requestHash }
```

**`FindingRecord`** is our audit log of findings sent to Jira (A4):

- **What it records:** who created each finding (`source`: `user`, `service_account` or `automation`, plus `actorId`). Jira itself shows the connection owner as reporter.
- **It also backs `Idempotency-Key` replays.**
- **Status lifecycle:** `PENDING` → `CREATED` or `FAILED`.
- **It does not drive the recent list.** Jira does (§7.4).

---

## 6. REST API

### 6.1 Conventions

- **Base path** `/api/v1` (A8). JSON request and response bodies.
- **Interactive OpenAPI docs** at `/api/docs`. For `POST /findings` and `GET /findings` they list every response status, with the Problem Details schema for errors (a Swagger-only class, `problem-details.schema.ts`); the other endpoints document their requests only.
- **Errors** are `application/problem+json` (A9):
  ```json
  {
    "type": "validation-failed",
    "title": "Some fields are invalid",
    "status": 400,
    "detail": "Fix the highlighted fields and try again.",
    "errors": [
      { "field": "title", "message": "title must be shorter than or equal to 255 characters" }
    ]
  }
  ```
  `type` is a stable code that clients branch on. `title` and `detail` are written for people.
- **Authentication:**
  - **Session:** cookie, plus `X-XSRF-TOKEN` on state-changing requests.
  - **API key:** `Authorization: Bearer ihk_…`, only where noted.

### 6.2 Endpoints

| Method & path                                                     | Auth                                       | Description                                                                                                                                                                                                |
| ----------------------------------------------------------------- | ------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /auth/signup`                                               | public                                     | `{email, password}` → `201 CurrentUser`. Sets the session and XSRF cookies                                                                                                                                 |
| `POST /auth/login`                                                | public                                     | `{email, password}` → `200 CurrentUser`. Sets the cookies                                                                                                                                                  |
| `POST /auth/logout`                                               | public                                     | `204`. Deletes the session, clears the cookies                                                                                                                                                             |
| `GET /auth/me`                                                    | session                                    | `200 CurrentUser`, or `401`                                                                                                                                                                                |
| `GET /jira/connection`                                            | session                                    | `200 JiraConnectionStatus` (`connected: false` when none)                                                                                                                                                  |
| `PUT /jira/connection`                                            | session                                    | `{siteUrl, email, apiToken}` → verified with Jira → `200 JiraConnectionStatus`                                                                                                                             |
| `DELETE /jira/connection`                                         | session                                    | `204`                                                                                                                                                                                                      |
| `GET /jira/projects?query=`                                       | session                                    | `200 JiraProject[]`: projects the user can create issues in (max 50)                                                                                                                                       |
| `GET /jira/projects/:key`                                         | session                                    | `200 JiraProject`. Validates a typed project key (R5): upper-cased first (Jira keys are case-insensitive), and it must be a project the user can create issues in (R5b), else `404 jira-project-not-found` |
| `POST /findings`                                                  | session **or** API key (`findings:create`) | Creates a finding ticket. Optional `Idempotency-Key` header                                                                                                                                                |
| `GET /findings?projectKey=&pageToken=&order=desc\|asc&reconcile=` | session                                    | `200 FindingTicketPage`: app findings in the project, 10 per page                                                                                                                                          |
| `GET /service-accounts`                                           | session                                    | `200 ServiceAccount[]` (active accounts, including revoked keys for history)                                                                                                                               |
| `POST /service-accounts`                                          | session                                    | `{name, expiresInDays?}` (1–365, default 90) → `201 CreatedApiKey` (account + first key, plaintext shown once, `Cache-Control: no-store`); `409 name-taken`                                                |
| `DELETE /service-accounts/:id`                                    | session                                    | `204`. Revokes the account and all its keys                                                                                                                                                                |
| `POST /service-accounts/:id/keys`                                 | session                                    | `{expiresInDays?}` → `201 CreatedApiKey` (`Cache-Control: no-store`); `409 key-limit-reached` at 2 active keys                                                                                             |
| `DELETE /service-accounts/:id/keys/:keyId`                        | session                                    | `204`. Revokes one key                                                                                                                                                                                     |

### 6.3 `POST /findings` request

| Field                | Type                                                                              | Required | Rules                                                      |
| -------------------- | --------------------------------------------------------------------------------- | -------- | ---------------------------------------------------------- |
| `projectKey`         | string                                                                            | ✓        | `^[A-Z][A-Z0-9_]{1,9}$`                                    |
| `title`              | string                                                                            | ✓        | 1–255 characters (Jira summary limit), a single line (U2a) |
| `severity`           | `critical \| high \| medium \| low`                                               | ✓        |                                                            |
| `identityType`       | `service_account \| access_key \| service_principal \| token \| other`            | ✓        |                                                            |
| `identityIdentifier` | string                                                                            | ✓        | 1–200 characters. Redacted if it looks like a secret       |
| `findingType`        | `stale \| overprivileged \| expiring \| unrotated \| leaked \| orphaned \| other` | ✓        |                                                            |
| `platform`           | `aws \| gcp \| azure \| github \| other`                                          |          |                                                            |
| `environment`        | `prod \| staging \| dev`                                                          |          |                                                            |
| `description`        | string                                                                            |          | ≤ 10,000 characters, free-text notes                       |

Example (CI pipeline):

```bash
curl -X POST http://localhost:3000/api/v1/findings \
  -H "Authorization: Bearer $IDENTITYHUB_API_KEY" \
  -H "Idempotency-Key: scan-2026-11-29-run-481-finding-7" \
  -H "Content-Type: application/json" \
  -d '{"projectKey":"NHI","title":"Stale service account: svc-deploy-prod","severity":"high",
       "identityType":"service_account","identityIdentifier":"svc-deploy-prod",
       "findingType":"stale","platform":"aws","environment":"prod",
       "description":"Last used 143 days ago. Owner unknown."}'
```

### 6.4 `POST /findings` responses

| Status | `type`                                               | When                                                                                              |
| ------ | ---------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| `201`  | —                                                    | Created. `{issueKey, issueId, issueUrl, projectKey, replayed: false, redactedSecrets}`            |
| `200`  | —                                                    | Replay of an earlier request with the same `Idempotency-Key` and the same body (`replayed: true`) |
| `400`  | `validation-failed`                                  | Invalid or unknown fields, or an invalid `Idempotency-Key` header (`errors[]` per field)          |
| `401`  | `unauthenticated` / `invalid-api-key`                | No session; or the key is missing, unknown, revoked or expired                                    |
| `403`  | `forbidden` / `csrf-check-failed` / `jira-forbidden` | Key lacks the scope; CSRF mismatch; no Jira permission to create in this project                  |
| `404`  | `jira-project-not-found`                             | Project doesn't exist or isn't visible to the connection                                          |
| `409`  | `jira-not-connected`                                 | The user (or the key's owner) has no Jira connection                                              |
| `409`  | `idempotency-key-reused`                             | Same key, different body                                                                          |
| `409`  | `idempotency-in-progress`                            | Same key, the first request is still running                                                      |
| `422`  | `jira-required-fields`                               | The project requires custom fields this app doesn't fill (listed in `errors[]`) (P11)             |
| `422`  | `jira-labels-not-allowed`                            | The project's create screen has no Labels field; nothing is created (A9e)                         |
| `422`  | `jira-no-issue-type`                                 | The project has no standard issue type (P11a, A9e)                                                |
| `424`  | `jira-auth-failed`                                   | Jira rejected the stored token (revoked or expired). The user must reconnect                      |
| `429`  | `rate-limited` / `jira-rate-limited`                 | Our limit or Jira's. `Retry-After` is forwarded when Jira sends it                                |
| `502`  | `jira-unavailable`                                   | Jira returned 5xx or couldn't be reached                                                          |
| `504`  | `jira-timeout`                                       | Jira didn't answer within 10 s                                                                    |

- **Why 424 and not 401 for a revoked Jira token:** 401 means _our_ authentication failed, and the SPA reacts to 401 by sending the user to the login page. A broken Jira token is a failed dependency, not a broken session.
- **`redactedSecrets`** (S5a) counts the masked secrets; on a replay it is computed again from the body (S5b).

### 6.5 `GET /findings`

- **Parameters:**
  - `projectKey` (required);
  - `pageToken` (from the previous page's `nextPageToken`);
  - `order` (`desc` by default; sorting is by Created only, P3-sort);
  - `reconcile` (optional): the `issueId` of a finding created just now, so Jira includes it even if its search index hasn't caught up yet (R7a). One numeric id.
- **Response:** `{ items: FindingTicket[], nextPageToken? }`. Each `FindingTicket` has `{issueKey, title, severity?, status, statusCategory, createdAt, url}`.
- **A Jira 400 on a plain first page** (neither `pageToken` nor `reconcile`) means the project doesn't exist or isn't visible to the caller, so it is answered `404 jira-project-not-found`. With a `pageToken` or a `reconcile` id it stays `400 jira-rejected` (A9f), because then the token or the id may be the cause.
- **No total count** (P3, deferred). Planned implementation: `POST /rest/api/3/search/approximate-count` with the same JQL, run in parallel with the page fetch and shown as "≈ N". A failure there is ignored.

---

## 7. Jira integration

### 7.1 Credentials and client (S2)

```ts
interface JiraCredentialProvider {
  readonly siteUrl: string; // for browse links
  readonly apiBaseUrl: string; // for REST calls
  authorizationHeader(): Promise<string>;
}
```

- **`ApiTokenCredentialProvider`** (built): `Basic base64(email:token)`. `apiBaseUrl = siteUrl`.
- **`OAuthCredentialProvider`** (future):
  - `apiBaseUrl = https://api.atlassian.com/ex/jira/{cloudId}`, Bearer access token.
  - Refreshes with a per-connection single-flight lock, because refresh tokens rotate (T2.3).
  - Nothing else changes.

**`JiraClient`** is created per call from the provider:

- fetch with a 10 s timeout;
- `redirect: 'error'`, so we never follow a redirect off the validated host;
- every failure becomes a `JiraError` with a `kind`: `http` (with status, body and `Retry-After`), `network`, `timeout` (also while reading the body), or `invalid-response` (a 2xx whose body isn't JSON, e.g. a maintenance or proxy page). The underlying error is kept as `cause` and logged for 5xx answers, without headers or response bodies.

**Site URL input (S2a):** lenient on input, strict on what's stored.

- Accepted: `acme`, `acme.atlassian.net`, or `https://acme.atlassian.net` with or without a trailing slash or path. All of them are stored as `https://acme.atlassian.net`.
- Rejected with `400` before any request is made: `http://`, another domain or a look-alike (`acme.atlassian.net.evil.com`), IP addresses, ports, credentials in the URL, other schemes.
- The stored value must match `^https://[a-z0-9][a-z0-9-]{0,61}\.atlassian\.net$`, so the server only ever calls Jira Cloud hosts (no SSRF).

### 7.2 Jira endpoints used (J1)

| Purpose                | Endpoint                                                                                            |
| ---------------------- | --------------------------------------------------------------------------------------------------- |
| Verify credentials     | `GET /rest/api/3/myself`                                                                            |
| Project picker         | `GET /rest/api/3/project/search?action=create&query=&orderBy=name&maxResults=50`                    |
| Validate a typed key   | `GET /rest/api/3/project/search?keys={KEY}&action=create` (R5b: must be creatable, like the picker) |
| Pick the issue type    | `GET /rest/api/3/issue/createmeta/{key}/issuetypes`                                                 |
| Create the issue       | `POST /rest/api/3/issue`                                                                            |
| Recent findings        | `POST /rest/api/3/search/jql` (enhanced search, token paging)                                       |
| Total count (deferred) | `POST /rest/api/3/search/approximate-count`                                                         |

### 7.3 The issue we create (P1/P2, J2)

```jsonc
{
  "fields": {
    "project": { "key": "NHI" },
    "issuetype": { "id": "<Task, or the first standard type>" },
    "summary": "Stale service account: svc-deploy-prod",
    "labels": ["identityhub", "severity-high"],
    "description": { "type": "doc", "version": 1, "content": [/* ADF, below */] },
  },
}
```

- **Issue type (P11, P11a):** chosen from the types the user may create in the project (`createmeta`). `Task` if the project has it; otherwise the first **standard** type, i.e. `hierarchyLevel` 0 (Bug, Story, a localized "Task"…), never an Epic (level 1) or a subtask (level −1, needs a parent); if there is none, `422` and nothing is sent to Jira.
  - `Task` is matched on `untranslatedName ?? name`, so localized sites still get Task (P11b).
  - Checked live on Maya's site (`KAN`): every type reports both `untranslatedName` and `hierarchyLevel` (Epic 1, Subtask −1, Task 0, Story 0), and Epic comes first in the list.
  - For types that don't report `hierarchyLevel`, `subtask` decides, and a type named Epic is never picked (P11b).
- **Labels:**
  - `identityhub` marks every app-created issue (A4);
  - `severity-<level>` carries severity (P1/P2), because Jira labels can't contain spaces.
- **Description (ADF):**
  1. A paragraph: "Reported via IdentityHub by **\<reporter\>**": the user's IdentityHub email, or `service account "<name>"` for API calls (P2a).
  2. A **"Finding details"** table: Severity, Finding type, Identity type, Identity, Platform, Environment, Source. Rows for missing optional fields are left out.
  3. A **"Notes"** heading with the free-text description, one paragraph per blank-line-separated block (only if a description was given).

  All text goes into ADF text nodes, so nothing the user types is interpreted as markup.

### 7.4 Finding the app's findings (A4, P3)

```
project = "<KEY>" AND labels = "identityhub" ORDER BY created DESC
```

- **The project key is checked against `PROJECT_KEY_PATTERN` before it's inserted**, so JQL injection isn't possible.
- **Query parameters:** `maxResults: 10`; fields `summary, created, status, labels`; `nextPageToken` passed through.
- **Severity** is parsed back from the `severity-*` label. If someone removed the label in Jira, severity is `undefined` and the UI shows "—".
- **Status:** `status.name` plus `statusCategory.key` (`new` / `indeterminate` / `done`), which colors the pill.
- **Runs with the requesting user's own credentials.** Jira's permissions decide what each user sees. Nothing is cached on the server.
- **Read-after-write (R7a), checked live:** Jira's enhanced search can lag behind a create. On Maya's site a just-created ticket was missing from page 1 in 2 of 5 immediate lists. With `reconcile=<issueId>` (sent to Jira as `reconcileIssues`) it was present in 5 of 5. Only the named issue is reconciled; an issue created a moment earlier can still be briefly missing.

### 7.5 Mapping Jira errors (A9, J3, J4)

| Jira result                                                                  | Our response                                                                                                                                                                      |
| ---------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 401                                                                          | `424 jira-auth-failed`: "Jira rejected your saved API token. It may have been revoked or expired. Reconnect Jira."                                                                |
| 403                                                                          | `403 jira-forbidden`: names the project when known, otherwise "Your Jira account isn't allowed to do this"                                                                        |
| 404                                                                          | `404 jira-project-not-found` when a project key is known, otherwise `404 jira-not-found` ("Jira couldn't find what was requested")                                                |
| Typed key with no creatable project (R5b)                                    | `404 jira-project-not-found`: "It doesn't exist, or your Jira account can't create issues in it."                                                                                 |
| 400 from the list search on page 1, without `pageToken` or `reconcile` (A9f) | `404 jira-project-not-found` (the JQL is ours, so the project is the only unknown); with either parameter it stays `400 jira-rejected`                                            |
| 400 with `errors` naming fields we don't send                                | `422 jira-required-fields`: our own title and detail; only the fields we didn't send, with Jira's messages, in `errors[]`                                                         |
| 400, other                                                                   | `400 jira-rejected`: our own title and detail (A9d). Jira's messages go only into `errors[]`; messages without a field use the field `jira`. No `errors[]` if Jira gave no reason |
| 429                                                                          | `429 jira-rate-limited`, `Retry-After` forwarded                                                                                                                                  |
| 5xx / network failure / `invalid-response`                                   | `502 jira-unavailable`                                                                                                                                                            |
| Timeout (10 s)                                                               | `504 jira-timeout`                                                                                                                                                                |

While connecting (`PUT /jira/connection`), the answer from `/myself` means something else:

- 401 or 403 → `400 jira-credentials-invalid`: "Jira didn't accept this email and API token".
- 404 → `400 jira-site-not-found` on the `siteUrl` field. This is what `*.atlassian.net` answers for a site that doesn't exist.
- Outages and timeouts → the general mapping above (502 / 504).

**When a stored token stops working later (J3a):** the connection is kept and every Jira call answers `424 jira-auth-failed`; the UI then shows "Reconnect Jira". Limitations are listed in §13.

**When the stored token can't be decrypted (J3b)**, e.g. because `ENCRYPTION_KEY` changed: a warning is logged (never the ciphertext or token), the connection is kept, and the answer is the same `424 jira-auth-failed`, with "Reconnect Jira in Settings" as the detail.

---

## 8. Key flows

### 8.1 Connect Jira

```mermaid
sequenceDiagram
  participant U as Browser (SPA)
  participant A as API
  participant J as Jira Cloud
  U->>A: PUT /jira/connection {siteUrl, email, apiToken} + X-XSRF-TOKEN
  A->>A: validate siteUrl allowlist + DTO
  A->>J: GET /rest/api/3/myself (Basic auth)
  J-->>A: 200 {accountId, displayName}
  A->>A: encrypt token (AES-256-GCM), upsert JiraConnection for tenant
  A-->>U: 200 {connected, siteUrl, email, jiraDisplayName}
```

### 8.2 Create a finding (UI or API, with idempotency)

```mermaid
sequenceDiagram
  participant C as SPA or CI client
  participant A as API
  participant D as DB
  participant J as Jira Cloud
  C->>A: POST /findings (+ Idempotency-Key?)
  A->>A: AuthGuard → Principal; ValidationPipe; redact secrets
  alt Idempotency-Key given and record exists
    A->>D: find (tenantId, key)
    A-->>C: 200 replay / 409 reused / 409 in progress
  end
  A->>D: insert FindingRecord PENDING (unique per tenant + key)
  A->>D: load + decrypt tenant's JiraConnection
  A->>J: GET createmeta issuetypes → pick type
  A->>J: POST /rest/api/3/issue (ADF + labels)
  J-->>A: 201 {key}
  A->>D: mark CREATED (issueKey)
  A-->>C: 201 {issueKey, issueUrl, replayed:false, redactedSecrets}
  Note over A,D: on Jira error: mark FAILED (same key may retry), map error (§7.5)
```

- **Request hash (A4c):** computed from the normalized, redacted content, so nothing derived from a raw secret is stored. Two bodies that differ only in a masked secret count as the same finding.
- **Idempotency:** a record found as `FAILED` with the same body is reset to `PENDING` and retried. A unique-constraint violation during the insert means another identical request is running, so the answer is `409 idempotency-in-progress`.
- **Without an `Idempotency-Key`**, a record is still written, for audit.
- **Keys never expire in this PoC** (A4b); see §13 for the limitations and the production fix.
- **A retry after an unclear failure can create a duplicate** (open issue OI2): after a timeout, network drop, `invalid-response` or 5xx on `createIssue`, Jira may already have created the issue, but the record is FAILED and a retry creates another one. Clear 4xx failures are not affected.
- **Audit writes never hide the outcome:** if marking the record CREATED fails, the 201 is still returned (a warning with the record id and issue key is logged); if marking it FAILED fails, the original Jira error is still returned.

### 8.3 Recent findings with the stale state

```mermaid
stateDiagram-v2
  [*] --> Loading: select project
  Loading --> Ready: page received (rows > 0)
  Loading --> Empty: page received (0 rows, first page)
  Loading --> Error: failure, no previous rows
  Ready --> Refreshing: refresh / page change / after create
  Refreshing --> Ready: success
  Refreshing --> Stale: failure (keep last rows, banner + retry)
  Stale --> Refreshing: retry
  Error --> Loading: retry
  Ready --> Loading: next / previous page, sort change (skeleton)
  Loading --> Stale: page or sort change failed (previous page restored, P4a)
  Loading --> Idle: project not found / forbidden (picker shows why, P9a)
```

A failed page or sort change returns to the page the user saw, marked stale, so Retry reloads that page (P4a). A `jira-project-not-found` or `jira-forbidden` answer drops the project instead of showing a Retry that can never succeed (P9a).

---

## 9. Frontend

### 9.1 Stack (K1a, K1b)

- Angular 22: standalone components, signals, zoneless change detection.
- Angular Material for form controls, autocomplete, snackbar and dialogs. A custom table and badges match the mockup.
- Typed reactive forms. Validators are built from `@identityhub/shared` `LIMITS`, the enums and `SINGLE_LINE_PATTERN`, so the client and server agree.
- Fonts (Roboto, from an npm package) are self-hosted; icons are nine static SVGs from Google's Material Symbols set in `apps/web/public/icons/`, registered once with `MatIconRegistry` (`core/icons.ts`) and used as `<mat-icon svgIcon="…">` instead of the 4 MB icon font (U8a). Angular's critical-CSS inlining is off, so the production CSP stays `'self'` only (U8, U9). Material 3 with a neutral palette; the findings table follows the mockup (U10).
- `npm run dev` serves the app on `:4200` and proxies `/api` to `:3000` (`apps/web/proxy.conf.json`).

### 9.2 Routes

| Path                         | Guard      | Page                                                        |
| ---------------------------- | ---------- | ----------------------------------------------------------- |
| `/login`, `/signup`          | guest only | Auth forms                                                  |
| `/`                          | auth       | **Findings**: project picker, finding form, recent findings |
| `/settings/jira`             | auth       | Connect / status / disconnect Jira                          |
| `/settings/service-accounts` | auth       | Service accounts and API keys                               |

When Jira isn't connected, the Findings page shows a call to action: "Connect Jira to start reporting findings". It doesn't show a broken form.

### 9.3 State (signals stores)

- **User-scoped stores reset when the user changes** (sign-out, a 401, another user signing in on the same tab): `JiraConnectionStore`, `ProjectStore` and `RecentFindingsStore` (and the service-accounts store) each call `resetOnUserChange()` (`core/user-scope.ts`), an effect that tracks only `auth.user()?.id` (T1a).
- **`AuthStore`:** `user`, `status: unknown | authenticated | anonymous`. It's loaded on startup from `GET /auth/me`. `logout()` never throws: it always ends the session locally and returns whether the server confirmed; if not, the app still goes to `/login` and says the server session may stay active until it expires (S1e).
- **`JiraConnectionStore`:** connection status, plus connect and disconnect.
- **`ProjectStore`:** the selected project. Remembered in `localStorage` per user as `{siteUrl, key, name}`, and only restored for the same Jira site (P9, P9a); reads and writes wrapped in try/catch. When the list reports the project as not found or forbidden, the store forgets it and keeps the reason, which is shown next to the picker with "Pick another project" (P9a).
- **`RecentFindingsStore`:**
  - State: `{ projectKey, order, rows, pageTokens[], pageIndex, nextPageToken, status, refreshing, lastLoadedAt, error }`, with `status` one of `idle | loading | ready | empty | error | stale`.
  - Skeleton rows only when there is nothing to show (first load, page change, sort change); a refresh keeps the rows and shows a thin progress bar (U13).
  - A failed page or sort change restores the previous page as stale (P4a); every successful load moves the shared `Clock` forward (U3a).
  - Implements the state machine in §8.3.
  - "Previous" pops from the stack of page tokens already seen (P3).
  - Only the latest request may update state (a request counter). A slow response for an old project or page can't overwrite a newer one.
  - After a create, page 1 is reloaded with `reconcile=<issueId>` (R7a).
- **`ServiceAccountsStore`:** list, create, add key, revoke key, revoke account; reloads the list after each change and resets on a user change (T1a). It **never stores a plaintext key**: create and add-key return it to the page, which passes it straight to the show-once dialog; when the dialog closes, nothing keeps it (U15).
- **Service-accounts page:** create form (name with the shared pattern, first-key expiry presets 30/90/180/365, default 90, U11); per account a key table with prefix, created, expiry date (+ "expires …" chip within 14 days, U12), last used ("Never" or relative), status (active / expired / revoked) and Revoke; "Add key" opens an expiry menu and is disabled at 2 active keys with "revoke one to add another" (S4d); revoking a key or an account asks for confirmation. `name-taken` is shown on the name field; errors of an account's actions on that account (U14). Times use the shared `Clock` (U3a).
- **Show-once key dialog:** the key in a read-only field with Copy (falls back to selecting the text when the clipboard isn't allowed), "You won't see it again", its expiry and how to send it; Escape and backdrop clicks don't close it, only "I've stored the key" (U15).

### 9.4 UI states (U1)

| Surface          | Loading                              | Empty                                                    | Error                                                                                                                                                                                                                                                                                           | Success                                                                                                                              |
| ---------------- | ------------------------------------ | -------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| Recent findings  | Skeleton rows (no spinner)           | "No findings yet. Use the form to report the first one." | No rows: message + Retry. Rows: rows kept and dimmed, banner "Couldn't refresh – showing results from HH:MM · Retry" (P4). Project no longer available (`jira-project-not-found` / `jira-forbidden`): selection cleared, reason shown at the picker with "Pick another project", no Retry (P9a) | Table + pagination                                                                                                                   |
| Project picker   | Inline progress in the autocomplete  | "No projects you can create issues in"                   | Inline error + retry                                                                                                                                                                                                                                                                            | Options; a typed key is checked on Enter                                                                                             |
| Finding form     | Submit button disabled + "Creating…" | —                                                        | Field errors on the matching fields from Problem Details `errors[]`; other errors in a banner above the form                                                                                                                                                                                    | Snackbar "Created NHI-42 · Open in Jira" (+ "masked N secrets"; "Already created" on a replay), form reset, list reloads page 1 (P8) |
| Jira connect     | Button "Verifying…"                  | Connect form                                             | Mapped message ("Jira didn't accept…")                                                                                                                                                                                                                                                          | Connected card with site and display name                                                                                            |
| Service accounts | Skeleton cards                       | "No service accounts yet" + what they're for             | List error with nothing shown: banner + Retry; a failed reload keeps the accounts, with banner + Retry above them. Create: field error (name) or banner. Add / revoke: banner on that account                                                                                                   | Show-once key dialog; the list reloads                                                                                               |

- **Severity** is a colored badge. **Created** is relative time ("3 minutes ago") with the absolute time on hover (U3). Relative times take `now` from a root `Clock` that ticks once a minute and is moved forward after each list load, so they stay current (U3a).
- **The project picker checks a typed key on Enter only**, not on blur, and ignores the answer if the user picked another project meanwhile. Leaving the field puts the selected project's name back, without calling Jira.
- **Titles open the Jira issue** in a new tab (`target="_blank" rel="noopener noreferrer"`).

### 9.5 HTTP layer

- `withXsrfConfiguration` uses the default `XSRF-TOKEN` cookie and `X-XSRF-TOKEN` header.
- **Error interceptor:**
  - parses Problem Details into a typed `AppError`;
  - on `401` from any call except login, sign-up and `me` → clears `AuthStore` and redirects to `/login?returnUrl=…&reason=session-ended`, which shows "Your session ended";
  - after login, `returnUrl` is followed only if it is a path inside the app (no `//host`, no backslashes, no other scheme), so it can't be used as an open redirect (S1d);
  - `424 jira-auth-failed` → a "Reconnect Jira" banner with a link.
- **Network failures** become an `AppError` of type `network`: "Can't reach IdentityHub. Check your connection."
- **Form errors:** a Problem Details `errors[]` entry goes onto the form control with the same name; entries without a matching control (Jira's own field ids such as `customfield_10010`, or `jira`) are listed in the banner. Problems with the project itself (`jira-labels-not-allowed`, `jira-no-issue-type`, `jira-project-not-found`, `jira-forbidden`) are shown next to the project picker, not as form errors (U14).
- **The finding form keeps one `Idempotency-Key` per finding** (A4d): created on the first submit, reused when the same finding is submitted again (e.g. after a lost response), and dropped after a success, when any field changes, or when the project changes. A replayed answer shows "Already created KAN-17".

### 9.6 Accessibility (U5)

- Every control has a label.
- Errors are linked with `aria-describedby`; snackbars use a live region; the add-key limit text is linked to the disabled button.
- The table uses semantic `<table>` markup. Sortable headers expose `aria-sort`.
- Full keyboard navigation.

---

## 10. Configuration and running

| Variable         | Default (generated)          | Purpose                                |
| ---------------- | ---------------------------- | -------------------------------------- |
| `PORT`           | `3000`                       | HTTP port                              |
| `NODE_ENV`       | `development`                | `production` turns on `Secure` cookies |
| `DATABASE_URL`   | `file:./data/identityhub.db` | SQLite file (relative to `apps/api`)   |
| `ENCRYPTION_KEY` | random 32 bytes (base64)     | AES-256-GCM key for Jira tokens        |

`scripts/setup.mjs` is idempotent:

1. creates the root `.env` with fresh secrets if it's missing (file mode `600`);
2. `prisma generate`;
3. `prisma migrate deploy`;
4. seeds the two demo users.

`npm start` runs setup, then builds everything, then starts the API, which serves the SPA.

---

## 11. Testing strategy (K2)

Unit tests (Vitest in both apps) focus on the places where a bug would be a security or correctness problem:

| Area                  | What's tested                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Tenancy               | Repositories scope every query by the current tenant. Another tenant's service account → 404. No principal → error                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| AuthGuard             | Public routes; missing, expired or idle session → 401; CSRF missing or mismatched → 403; bad key → 401 (even with a valid session cookie, no fallback); valid key on a route without `@AllowApiKey` or without the scope → 403; `bearer` in any case                                                                                                                                                                                                                                                                                                                         |
| API key authenticator | Wrong prefix, unknown, revoked, revoked service account, expired → rejected; valid key → principal with the service account's tenant; `lastUsedAt` refreshed at most once a minute                                                                                                                                                                                                                                                                                                                                                                                           |
| Sessions              | Token hashed at rest; idle and absolute expiry; logout removes the row; expired and idle sessions cleaned up when a session starts                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Crypto                | Encrypt/decrypt round trip; tampered ciphertext rejected; wrong key rejected                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Tenant context        | Concurrent requests never see each other's principal                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Jira error mapping    | Every row of §7.5                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ADF builder           | Table rows, optional fields left out, user text as plain text nodes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Redaction             | Each pattern in §4.6; text without secrets left unchanged; count is correct                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Validation            | Unknown fields rejected (`tenantId` → "Unknown field"); limits enforced with readable messages                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Findings service      | Exact create payload (labels, issue type per P11a, ADF, redaction, reporter); no usable type / required fields / labels not allowed → 422; not connected → 409 with no record; idempotency: replay, different body, in progress, retry after FAILED, concurrent insert; list: exact JQL, mapping, paging, sort order                                                                                                                                                                                                                                                         |
| Findings rate limit   | 30 per minute per caller, counted separately for each user and service account                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Service accounts      | Plaintext returned once and only its hash stored; 90-day default and chosen expiry; list without plaintext or hash; name-taken wording (active and revoked); the service's reaction to the key limit and to an inactive account; unknown ids → 404. The queries themselves (key limit with expired keys, revoke cascade, tenant scoping of the key routes) are tested against the real database in the HTTP test                                                                                                                                                             |
| Frontend              | `RecentFindingsStore`: every state of §8.3 incl. stale after a failed page or sort change, out-of-order answers ignored, token stack, reconcile, project-unavailable hand-off; error interceptor (Problem Details, network, 401 → login, 424 → reconnect banner); auth store and guards incl. the `returnUrl` guard; user-scoped resets; project store (per user and site, storage failures); finding form (validation, one Idempotency-Key per finding, error placement); service-accounts store and page; key status and presets; relative-time pipe, clock, icon registry |

One **HTTP-level test** (`app.http.spec.ts`, supertest) boots the real app, with the same `configureApp` setup as `main.ts`, against a temporary SQLite file with the migrations applied. It covers cookies and their flags, `me` before and after logout, identical login failures, unknown fields, 413, malformed JSON, 415, unknown routes, API keys on a session-only route (403 / 401) and login rate limiting; the Jira connection (CSRF, SSRF, isolation, Retry-After); and findings: create with an API key (201), replay (200) and a reused key (409), CSRF and unknown fields on create, an API key on the list (403), two users of one project seeing the same list through their own tokens, and the 30-per-minute limit; service accounts: the key lifecycle (create with `no-store`, use, `lastUsedAt`, revoke → 401), a rotation key, an expired key → 401, CSRF and validation, another tenant → 404, an API key managing keys → 403, and against the real database: the 2-key limit with an expired key, revoking an account revokes all its keys, tenant scoping of the key routes, a revoked account's name → 409. Jira is stubbed at `fetch`. It is not a browser end-to-end test.

**No test reaches the network (K2a):** a setup file makes `fetch` throw `Unexpected network call in a test` unless the test stubs it, so a forgotten stub fails instead of calling a real host.

Manual end-to-end checks against a real Jira Cloud site are listed in the README.

---

## 12. Scaling and evolution

1. **Database:** SQLite → Postgres. Change the Prisma provider and run migrations. Postgres row-level security can enforce `tenantId` as defense in depth. With several connections, `addKey` must lock the account row (`SELECT … FOR UPDATE`) or run serializable, so two concurrent requests can't both pass the 2-active-key check; today a single SQLite connection runs transactions one at a time, and the worst case would be 3 active keys.
2. **Sessions:** a DB table → Redis, so stateless API instances behind a load balancer can share them.
3. **Frontend:** the SPA moves to a CDN, with the API on its own host. Cookies then need `Domain`/`SameSite` review, or a shared parent domain.
4. **Writes to Jira:** `POST /findings` puts the work on a queue (e.g. BullMQ) and returns `202` with a status URL. Workers retry with backoff on 429/5xx, and idempotency keeps retries safe. Rate limits per tenant stop one tenant from starving the others.
5. **Secrets:** the encryption key moves from an env var to KMS/Vault, with envelope encryption and key rotation (the `v1.` prefix leaves room for new versions).
6. **Jira auth:** add `OAuthCredentialProvider` (3LO) as the default for a SaaS deployment; keep API tokens as a fallback.
7. **Tenancy:** users → organizations (§3.4). Org-owned service accounts with their own Jira bot connection remove the dependency on the owner (S4 limitation).
8. **Observability:** structured logs with a request id; metrics on Jira latency and error rates; an audit-log view built on `FindingRecord`.

---

## 13. Known limitations

- **Labels can be edited by anyone in Jira.** Removing the `identityhub` label hides an issue from the list; adding it shows an issue that wasn't created by the app.
- **Sorting is by Created only.** Severity and Status are shown but not sortable (P3-sort).
- **No total count** in pagination (P3, deferred).
- **Projects that require extra custom fields** can't be used. We return a clear 422 listing the fields (P11).
- **API keys use the owner's Jira connection** (S4). Jira shows the owner as the reporter; our audit log has the real source.
- **One Jira site per user** (P12). **Jira Cloud only** (P10).
- **Redaction is pattern-based** and can miss secrets in unusual formats (S5).
- **Idempotency keys never expire** (A4b). This is not acceptable beyond a PoC:
  - the `FindingRecord` table grows with every key, and nothing cleans it up;
  - a request that crashes while PENDING (server stopped mid-call) keeps its key "in progress" forever (open issue OI1 in `DECISIONS.md`).

  Production path: expire keys after a window (e.g. 24 h) with a scheduled job that clears `idempotencyKey` on older records while keeping the audit row, and treat a PENDING record older than the Jira timeout as FAILED.

- **A retry after an unclear failure can create a duplicate ticket** (open issue OI2). After a timeout, a network drop, an `invalid-response` or a 5xx on `createIssue`, Jira may already have created the issue; the record is FAILED, and a retry with the same key creates a second one. Clear 4xx failures are not affected. Production path: before retrying an unclear record, check Jira for it (e.g. a per-request marker label searched with JQL), or mark such failures UNKNOWN and answer `409 idempotency-outcome-unknown`, together with key expiry.

- **Single-instance deployment** (SQLite, sessions in the DB). See §12 for scaling.
- **Reconnecting Jira to a different site moves existing API keys with it:** their tickets silently go to the new site (§4.5).
- **Revoked service accounts and their keys are not shown anywhere** (S4h). A read-only "Revoked" history section is the planned follow-up.
- **No notification before an API key expires.** The service-accounts page shows an "expires in …" chip from 14 days ahead (U12), but nobody is told unless they open it.
- **A revoked or expired Jira token is only noticed when it's used** (J3a):
  - `GET /jira/connection` never calls Jira, so it keeps saying "connected" until a Jira call fails. The settings page can't warn the user ahead of time.
  - `lastVerifiedAt` is the time of the last successful _connect_, not of the last successful Jira call.
  - Every request made with the broken token still makes one failing call to Jira; the failure isn't remembered.
  - API keys of that user keep getting `424` until the user reconnects, and nobody is notified.

  Production path: on a Jira 401, record `invalidatedAt` on the connection, show "Reconnect needed" in the status, skip Jira calls while it's set, and notify the owner of affected service accounts.

## 14. Bonus: NHI Blog Digest (not built)

Skipped to keep the core reviewable (B1). B2–B5 were never decided; this is the intended design.

- **Why not `POST /findings`:** a digest ticket isn't an NHI finding (no identity type, identifier or finding type, and it needs its own label), a service-account principal always records source `service_account`, and an LLM summary differs between runs, so a post-URL `Idempotency-Key` would answer `409 idempotency-key-reused` instead of a replay.
- **Trigger (B2):** a small separate command, e.g. `npm run digest`, started by cron or a GitHub Action, outside the web process (§12).
- **Credentials (B3):** it runs as a configured user's tenant and reuses `JiraClient`, the ADF builder, secret redaction and `FindingRecord` (source `automation`, `actorId` `"blog-digest"`).
- **Fetching and dedupe (B4):** the blog's RSS feed if it has one, otherwise the latest post from the HTML listing. A `FindingRecord` lookup by the post URL runs before the LLM call, so a known post is skipped without generating a new summary.
- **Summary (B5):** a short summary from an LLM API (e.g. Claude) with a fixed prompt. Without an API key, the ticket gets the post's own excerpt and says no summary was generated.
- **Ticket:** title = the post title; description = the summary plus a link to the post; labels `identityhub` plus a digest label.
