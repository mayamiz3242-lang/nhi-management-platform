# IdentityHub · NHI Findings → Jira

A proof of concept for **IdentityHub**, a Non-Human Identity (NHI) management platform. Users report identity problems (stale service accounts, overprivileged keys, expiring credentials) as Jira tickets in two ways:

- **from the web UI:** log in, connect Jira, pick a project, fill in a finding, and see the project's recent findings;
- **from scanners and CI/CD pipelines:** a REST endpoint protected by scoped, revocable API keys.

> **Docs**
>
> - [`docs/TECH_SPEC.md`](docs/TECH_SPEC.md): how it works (architecture, security model, API, Jira integration, frontend states).
> - [`docs/DECISIONS.md`](docs/DECISIONS.md): every decision, the alternatives considered, and why.

---

## Quick start

**Prerequisites:**

- Node.js **24 LTS** (≥ 22.12 works; `.nvmrc` included).
- A Jira Cloud site. A [free one](https://www.atlassian.com/software/jira/free) is enough.

```bash
npm install
```

```bash
npm start
```

Open **http://localhost:3000**.

`npm start` is the only command needed. It:

1. creates a local `.env` with freshly generated secrets (first run only);
2. creates the SQLite database and applies migrations;
3. seeds two demo users;
4. builds the shared package, the API and the web app;
5. starts a single server that serves both the UI and the API.

### Demo users

Two local test accounts are seeded (see `apps/api/prisma/seed.ts`). Use both to see how users are kept apart, and how they share findings when both connect to the same Jira project:

| Email                    | Password              |
| ------------------------ | --------------------- |
| `alice@identityhub.test` | `alice-demo-password` |
| `bob@identityhub.test`   | `bob-demo-password`   |

You can also create an account on the sign-up page.

### Connect Jira

1. Create an API token at **https://id.atlassian.com/manage-profile/security/api-tokens**.
2. In IdentityHub, open **Settings → Jira** and enter:
   - your site URL (`https://<your-site>.atlassian.net`);
   - your Atlassian account email;
   - the token.

The token is verified with Jira, encrypted (AES-256-GCM) and never sent back to the browser.

### Report findings from a script or CI pipeline

1. Open **Settings → Service accounts → New service account** and copy the key. It's shown only once. Keys expire after 90 days unless you choose 1–365 days; each account can have 2 active keys, so you can rotate: create a new key, switch the pipeline, revoke the old one.
2. Call the API:

```bash
curl -X POST http://localhost:3000/api/v1/findings \
  -H "Authorization: Bearer $IDENTITYHUB_API_KEY" \
  -H "Idempotency-Key: pipeline-481-finding-7" \
  -H "Content-Type: application/json" \
  -d '{"projectKey":"NHI","title":"Stale service account: svc-deploy-prod","severity":"high","identityType":"service_account","identityIdentifier":"svc-deploy-prod","findingType":"stale","platform":"aws","environment":"prod","description":"Last used 143 days ago."}'
```

`Idempotency-Key` is optional and scoped per IdentityHub user: two pipelines of the same user that reuse a key will conflict, so build keys from something unique, such as the pipeline run and finding.

Interactive API docs: **http://localhost:3000/api/docs**. Status codes and error types are listed in [TECH_SPEC §6](docs/TECH_SPEC.md#6-rest-api).

---

## Development

```bash
npm run dev
```

Starts three processes:

- the Angular dev server on `:4200` (hot reload; proxies `/api` to the API);
- the API in watch mode on `:3000`;
- the shared package in watch mode.

| Command                           | What it does                                |
| --------------------------------- | ------------------------------------------- |
| `npm test`                        | Unit tests (API + web, Vitest)              |
| `npm run lint`                    | oxlint (type-aware)                         |
| `npm run format` / `format:check` | Prettier                                    |
| `npm run build`                   | Production build of all packages            |
| `npm run setup`                   | (Re)create `.env` if missing, migrate, seed |

To start over with a clean local state, delete `apps/api/data/` and `.env` **together**, then run `npm start`. If you delete or change only `.env`, the stored Jira tokens can no longer be decrypted, and each user has to reconnect Jira.

### Repository layout

```
apps/api           NestJS backend: auth, sessions, tenancy, Jira integration, findings, service accounts
apps/web           Angular SPA (standalone components, signals, Angular Material)
packages/shared    Contracts shared by both: enums, request/response types, validation limits
scripts/setup.mjs  Idempotent local setup
docs/              DECISIONS.md, TECH_SPEC.md
```

---

## Architecture at a glance

```
Browser (Angular) ──cookie session + CSRF──┐
                                          ├──▶ NestJS API (/api/v1) ──▶ SQLite (Prisma)
Scanner / CI ──── Bearer API key ─────────┘          │
                                                     └──▶ Jira Cloud REST v3 (caller's own token)
```

- **The UI never talks to Jira.** The backend owns every credential and every Jira call.
- **A tenant is a user**, and data isolation is enforced in one place. Each request's principal is kept in AsyncLocalStorage, and every repository scopes its queries by it. Findings are shared through Jira itself: two users connected to the same project both see it, and Jira's permissions decide what each one can see. See [TECH_SPEC §3](docs/TECH_SPEC.md#3-tenancy-and-identity).
- **App-created issues** carry the label `identityhub` (plus `severity-<level>`). The recent list is a JQL query by that label, so it includes findings from every user, service account and automation.

### Security highlights

- **Sessions:** server-side, with an opaque `HttpOnly`/`SameSite` cookie, CSRF double-submit, 12 h absolute / 1 h idle timeouts, and logout that takes effect immediately.
- **Hashing:** passwords use argon2id. Session tokens and API keys are stored only as SHA-256 hashes. Jira tokens are encrypted with AES-256-GCM.
- **API keys are managed as non-human identities:** each belongs to a service account and has a scope, an optional expiry, last-used tracking, revocation and rotation. Keys carry an `ihk_` prefix so secret scanners can detect them.
- **Strict validation:** unknown fields are rejected, so there's no mass assignment.
- **Input checks:** the Jira site URL must be on `atlassian.net` (prevents SSRF), and the project key is validated before it goes into JQL (prevents injection).
- **Secret redaction:** secrets pasted into a finding (AWS keys, GitHub tokens, private keys, JWTs…) are masked on the server before anything reaches Jira.
- **HTTP hardening:** helmet security headers, rate limiting, and consistent RFC 9457 Problem Details errors that never leak internals.

## Key decisions (summary)

The full list, with alternatives and reasons, is in [`docs/DECISIONS.md`](docs/DECISIONS.md).

| Topic            | Decision                                                                                                                           |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| Stack            | Angular 22 + NestJS 12 + Prisma 7/SQLite, TypeScript end to end, npm workspaces                                                    |
| Jira auth        | Per-user API token now, behind a `JiraCredentialProvider` interface; OAuth 2.0 (3LO) is the documented production path             |
| Tenancy          | User = tenant with centralized scoping; findings are shared through Jira                                                           |
| External systems | Service accounts with scoped, hashed, expiring, revocable keys; they act through the owner's Jira connection                       |
| Ticket content   | Title, severity, identity type and identifier, finding type, platform, environment, notes, written to Jira as an ADF details table |
| Recent list      | Jira label + JQL, 10 per page, sorted by Created; the last list stays visible (marked stale) if a refresh fails                    |
| Running          | One command, one origin (Nest serves the built SPA)                                                                                |

## Manual end-to-end check

Against a real Jira Cloud site:

1. Log in as Alice and as Bob (two browsers). Connect both to the same Jira project.
2. Alice creates a finding. A toast links to the issue, which has a details table and a severity label. After a refresh, Bob sees the finding in his list.
3. Create a service account and `curl` a finding:
   - it appears in both lists;
   - repeating the call with the same `Idempotency-Key` returns `200 replayed`;
   - a revoked key gets `401`;
   - an invalid body gets `400` with field errors.
4. Bob can't see or revoke Alice's service accounts (`404`). Sending `"tenantId"` in a body gets `400`.
5. Failure paths:
   - Revoke the Jira token at Atlassian → a clear "Reconnect Jira" message.
   - Stop the network and click Refresh → the last list stays, marked stale, with Retry.
6. Put `AKIAIOSFODNN7EXAMPLE` in a description → it appears as `AKIA…MPLE` in Jira.

## Not done / future work

_This section is finalized at submission._ Planned scope cuts so far:

- OAuth 2.0 (3LO) Jira connection: designed for, not built.
- Total count in pagination: design in [TECH_SPEC §6.5](docs/TECH_SPEC.md#65-get-findings).
- Sorting by severity or status; organizations and roles; several Jira sites; projects that require custom fields.
- Duplicate protection after an unclear failure: if Jira times out or fails with a 5xx while creating a ticket, a retry with the same `Idempotency-Key` can create a second ticket (open issue OI2, [TECH_SPEC §13](docs/TECH_SPEC.md#13-known-limitations)).
- Expiry and cleanup of idempotency keys: they're kept forever in this PoC, which a real system can't allow. See [TECH_SPEC §13](docs/TECH_SPEC.md#13-known-limitations).
- A read-only "Revoked" history: revoked service accounts and their keys are currently not shown anywhere.
- A warning when Jira is reconnected to a different site: existing API keys then silently create their tickets on the new site.
- Proactive detection of a revoked Jira token: it's noticed when a Jira call fails (clear "Reconnect Jira" message), not on the settings page ahead of time. See [TECH_SPEC §13](docs/TECH_SPEC.md#13-known-limitations).
- Bonus "NHI Blog Digest": only if time allows.
- How the design scales: see [TECH_SPEC §12](docs/TECH_SPEC.md#12-scaling-and-evolution).

## How AI was used

_Finalized at submission._ The assignment was done together with Claude (Claude Code) acting as a pair engineer:

- Requirements were reviewed first, and every open question was written down and decided explicitly (see `docs/DECISIONS.md`).
- The docs were written before implementation.
- I reviewed and own every design decision and every line of code.
