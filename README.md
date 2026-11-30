# IdentityHub · NHI Findings → Jira

A proof of concept for **IdentityHub**, a Non-Human Identity (NHI) management platform. Users report identity problems (stale service accounts, overprivileged keys, expiring credentials) as Jira tickets in two ways:

- **from the web UI:** log in, connect Jira, pick a project, fill in a finding, and see the project's recent findings;
- **from scanners and CI/CD pipelines:** a REST endpoint protected by scoped, revocable API keys.

> **Docs**
>
> - [`docs/TECH_SPEC.md`](docs/TECH_SPEC.md): how it works (architecture, security model, API, Jira integration, frontend states).
> - [`docs/DECISIONS.md`](docs/DECISIONS.md): every decision, the alternatives considered, and why; plus the open issues.

| Findings page                                                                                | Show-once API key                                                                 | Stale list                                                                                     |
| -------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| ![Findings page with the report form and the recent findings list](docs/images/findings.png) | ![Dialog showing a new API key once, with a copy button](docs/images/api-key.png) | ![Recent findings kept on screen, marked stale, after a failed refresh](docs/images/stale.png) |

---

## Quick start

**Prerequisites:**

- Node.js **22 or 24 LTS** (`engines`: ≥ 22.12; both are checked in CI; `.nvmrc` pins 24).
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
2. In IdentityHub, open **Jira** in the toolbar and enter:
   - your site (`your-site`, `your-site.atlassian.net` or the full URL);
   - your Atlassian account email;
   - the token.

The token is verified with Jira, encrypted (AES-256-GCM) and never sent back to the browser.

### Jira prerequisites

The project you report into needs three things. If one is missing, the app says so:

| The project needs…                                                                               | If it's missing                                                                     |
| ------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------- |
| A `Task` or another standard issue type (not only Epics and sub-tasks)                           | `422 jira-no-issue-type`, shown next to the project picker                          |
| The **Labels** field on its create screen (the app finds its tickets by the `identityhub` label) | `422 jira-labels-not-allowed`, shown next to the project picker; nothing is created |
| **Create Issues** permission for your Jira account                                               | The project isn't offered in the picker, and a typed key gets "not found"           |

Projects that require extra custom fields on create aren't supported (`422 jira-required-fields` lists them).

### Report findings from a script or CI pipeline

1. Open **Service accounts** in the toolbar, create one, and copy its key: it's shown only once. Keys always expire (30, 90, 180 or 365 days; 90 by default, and the API accepts 1–365). Each account can have 2 active keys, so you can rotate: add a new key, switch the pipeline, revoke the old one.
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

- **Sessions:** server-side, with an opaque `HttpOnly`/`SameSite` cookie, 12 h absolute / 1 h idle timeouts, and logout that takes effect immediately. **CSRF:** a synchronizer token stored in the session; the browser gets it in a readable cookie and sends it back in the `X-XSRF-TOKEN` header, and the server compares it with the session's copy.
- **Hashing:** passwords use argon2id. Session tokens and API keys are stored only as SHA-256 hashes. Jira tokens are encrypted with AES-256-GCM.
- **API keys are managed as non-human identities:** each belongs to a service account and has a scope, a mandatory expiry, last-used tracking, revocation and rotation (at most 2 active keys). Keys carry an `ihk_` prefix so secret scanners can detect them, and are shown once.
- **Strict validation:** unknown fields are rejected, so there's no mass assignment.
- **Input checks:** the Jira site URL must be on `atlassian.net` (prevents SSRF), and the project key is validated before it goes into JQL (prevents injection).
- **Secret redaction:** secrets pasted into a finding (AWS keys, GitHub tokens, private keys, JWTs…) are masked on the server before anything reaches Jira.
- **HTTP hardening:** helmet security headers, rate limiting, and consistent RFC 9457 Problem Details errors that never leak internals.

## Assumptions

The brief leaves these open; each is recorded in [`docs/DECISIONS.md`](docs/DECISIONS.md):

- **Jira Cloud only** (P10). Jira Server / Data Center isn't supported.
- **The reviewer has a Jira Cloud site and an API token** to connect with (a free site is enough).
- **Findings belong to a Jira project, not to a user** (P5/P6): everyone connected to the project sees all of the app's findings in it, including those filed by pipelines.
- **A user is a tenant for now** (T1). There are no organizations or roles; the design keeps the move to organizations to one change.
- **Nobody edits the `identityhub` label by hand.** The recent list is found by that label (A4); removing it hides a ticket, adding it shows one.
- **Structured fields plus optional notes stand in for the brief's free-text "Description"** (P1/P2, P1b): the ticket gets a details table and the notes.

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
2. Alice creates a finding. A snackbar links to the issue, which has a details table and a severity label. After a refresh, Bob sees the finding in his list.
3. Create a service account in the UI and `curl` a finding with its key:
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

**Not built** (decided, with the reason, in [`docs/DECISIONS.md`](docs/DECISIONS.md)):

- **Bonus "NHI Blog Digest":** skipped to keep the core reviewable; the intended design is in [TECH_SPEC §14](docs/TECH_SPEC.md#14-bonus-nhi-blog-digest-not-built).
- **OAuth 2.0 (3LO) Jira connection:** the client is built behind a credential-provider interface for it; today users connect with an API token.
- **Total count in pagination** ("of 27"): design in [TECH_SPEC §6.5](docs/TECH_SPEC.md#65-get-findings).
- **Sorting by severity or status** (only by Created), **organizations and roles**, **several Jira sites per user**, **projects that require custom fields**, **password reset and email verification**.
- **Browser end-to-end tests:** the tests are unit tests plus one HTTP-level suite against a real SQLite database; the UI was checked by hand against a real Jira Cloud site.

**Known limitations** (details and production fixes in [TECH_SPEC §13](docs/TECH_SPEC.md#13-known-limitations) and the open issues in `docs/DECISIONS.md`):

- Idempotency keys never expire and nothing cleans them up; a request that crashes mid-create keeps its key "in progress" (OI1); a retry after a timeout or 5xx can create a duplicate ticket (OI2).
- A revoked Jira token is noticed only when a Jira call fails, then the app asks to reconnect.
- Reconnecting Jira to a different site silently sends existing API keys' tickets there.
- Revoked service accounts and their keys aren't shown anywhere (a read-only history is the planned follow-up), and there's no notification before a key expires (the page shows an "expires in …" chip from 14 days ahead).
- `jira-no-issue-type` doesn't mention a missing Create Issues permission as a possible cause (OI3, not verified live).
- After a server outage, a page whose code hadn't loaded yet won't open until the browser page is reloaded.
- Single instance (SQLite, sessions in the database). How it scales: [TECH_SPEC §12](docs/TECH_SPEC.md#12-scaling-and-evolution).

## How AI was used

_Draft for Maya to edit._

- **What the AI did:** I worked with Claude (Claude Code) as a pair engineer. It discussed design options with me, drafted the docs, wrote the code and tests, and reviewed each step.
- **What I did:** I made every product, security and architecture decision; each one is logged with its alternatives in [`docs/DECISIONS.md`](docs/DECISIONS.md). Before each step the AI sent me a plan and waited for my go-ahead, as set out in [`CLAUDE.md`](CLAUDE.md).
- **How quality was kept:** a separate review pass after every step, with the fixes applied before the commit; decision IDs in the code where a decision explains it; targeted tests on the security-sensitive parts; and live checks against a real Jira Cloud site.
