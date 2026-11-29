# IdentityHub – Decisions, Assumptions & Open Questions

> The living record of every product, architecture and security decision in this project: the questions we started from, what we decided, the alternatives we rejected and why.
> IDs (P = product, T = tenancy, S = security, A = architecture, K = stack, J = Jira, U = UX, B = bonus, D = delivery) are referenced from code comments and `docs/TECH_SPEC.md`.

## Context

Oasis (Cyera) home assignment for a Senior Software Engineer role. Build a runnable PoC where an IdentityHub user logs into the app, connects their Jira workspace, creates "NHI finding" tickets from a form, sees the 10 most recent app-created tickets for a selected project, and where external systems (scanners, CI/CD) can create the same tickets via an API-key-protected REST endpoint. Optional bonus: scheduled "NHI Blog Digest" (latest oasis.security/blog post → AI summary → Jira ticket).

Graders assess: code architecture (UI/backend separation), frontend craft (state mgmt, non-happy paths), **security (multi-tenancy, credential management)**, product thinking (clear errors, every state), scope definition (documented reasoning), architectural knowledge.

Working dir `/home/maya/nhi-management-platform` is empty (greenfield, not a git repo yet).

## Requirements as I read them (literal)

| #   | Requirement                                                                                                                           | Source     |
| --- | ------------------------------------------------------------------------------------------------------------------------------------- | ---------- |
| R1  | App login + logout                                                                                                                    | FR 1       |
| R2  | Secure session management                                                                                                             | FR 1       |
| R3  | Multiple concurrent users without data interference                                                                                   | FR 1       |
| R4  | Connect to Jira **after** app logon (app identity ≠ Jira identity)                                                                    | FR 1       |
| R5  | Select **or type** a Jira project from the connected workspace                                                                        | FR 2       |
| R6  | Form: Title (→ Jira summary), Description                                                                                             | FR 2       |
| R7  | Show 10 most recent tickets **created from this app** in selected project: title + creation time, clickable → Jira issue in new tab   | FR 3       |
| R8  | UI states: Loading = skeleton rows (no spinner); Empty = "no tickets yet, point at the form"; Error = "last list stays, marked stale" | Mockup     |
| R9  | REST endpoint for external systems: REST conventions, API key, proper status codes & messages, input validation                       | FR 4       |
| R10 | Runnable "in the easiest, most frictionless way possible"                                                                             | Tech req   |
| R11 | Submission: compressed project + repo link + setup instructions + assumptions/decisions + what's not done                             | Submission |
| B1  | (Bonus) Blog digest automation, any trigger, no UI                                                                                    | Bonus      |

### Gaps / contradictions spotted between text and mockup

- Mockup has **Severity** column (Critical/High/Medium, sortable) and **Status** column (To Do / In Progress / Done) — the form spec only has Title + Description, and FR3 only requires title + creation time.
- Mockup shows **pagination** ("Rows 1–10 of 27", Previous/Next) and **sorting** (Created ▼, Severity, Status) — FR3 says "the 10 most recent".
- Mockup header "Recent tickets · NHI Findings" + **Refresh** link — implies manual refresh; no mention of auto-refresh.
- Mockup created time is **relative** ("3 minutes ago", "Yesterday").
- Masked key in title "AKIA…7Q2F" — hints that secrets may appear in finding titles/descriptions.

---

## Open Questions

> **Status (2026-11-29):** every question below is resolved in the Decision Log. The exceptions are **B2–B5** (bonus details), which are deferred and will be decided only if the bonus is picked up (B1). This section stays as the record of the original questions.

Legend: ★ = raised by Maya (rephrased). IDs are for referencing answers in the decision log.

### 1. Product / Scope (what are we building, for whom)

- **P1 ★** What constitutes the content of an NHI finding ticket beyond Title and Description? Specifically: should we capture **Severity** (shown in the mockup), NHI type (service account / API key / service principal / …), identity identifier, cloud provider/environment, finding type (stale / overprivileged / expiring), owner, remediation recommendation? Which are required vs optional?
- **P2 ★** What exactly should the created Jira issue contain — which issue type (Task / Bug / custom "NHI Finding"), how Severity is represented (Jira priority vs label vs custom field), labels, and is the description free text or a structured template generated from fields?
- **P3** Recent-tickets view: is it strictly "10 most recent" (per FR3), or do we implement the mockup's **pagination + sorting** (Severity, Created, Status)? Is **Status** in scope?
- **P4 ★** Error state "last list stays, marked stale": confirm interpretation — when a refresh fails, keep showing the previously loaded list with a visible "stale / couldn't refresh at HH:MM – retry" indicator rather than replacing it with an error screen. Sub-questions: what if there is no previous list (first load fails)? Should the stale list survive a page reload (persisted client cache) or only within the session? Does this apply per project?
- **P5** "Created from this app" — does that include tickets created via the **REST API** by external systems, and by the **bonus automation**? (i.e., is "this app" = IdentityHub as a whole?)
- **P6** Is the "recent tickets" list **per user** or **per tenant/workspace**? (If two colleagues share a Jira project, does each see only their own app-created tickets or all of them?)
- **P7** User onboarding: how do users get an account — self sign-up, pre-seeded demo users, or admin-invites? Is password reset / email verification in scope? (Likely out of scope for a PoC – needs confirmation.)
- **P8** After creating a ticket: what's the success UX — toast with link to the issue, form reset, optimistic insertion into the recent list?
- **P9** Should a selected project be **remembered** (per user, across sessions)?
- **P10** Is **Jira Cloud** only in scope, or also Jira Server/Data Center?
- **P11** Which Jira projects/issue types do we support? Projects can have **mandatory custom fields** that would make creation fail — do we handle that (dynamic form from createmeta) or document it as a limitation?
- **P12** Disconnect Jira / switch Jira site — in scope? Multiple Jira sites per user/tenant?

### 2. Multi-tenancy & Identity model

- **T1** What is a **tenant** — an individual user, or an organization with multiple users? Does an org share one Jira connection, or does every user connect their own Jira?
- **T2 ★** "Support multiple concurrent users without data interference" — in which cases can users clash? Candidate clash scenarios to confirm we must handle:
  1. Request-scoped credential leakage (a shared/singleton Jira client holding the "current" user's token) → user A's request runs with user B's credentials. _Main correctness risk._
  2. Cross-tenant data access via IDOR (user A passes user B's connection/project/ticket id).
  3. OAuth **refresh-token rotation race**: two concurrent requests of the same user (or two users sharing an org connection) both refresh → one refresh token becomes invalid → connection breaks.
  4. Same user in multiple tabs/devices: logout in one tab, project switch in another, double-submit of the form → duplicate tickets.
  5. Two users of the same tenant creating tickets simultaneously into the same project (no real conflict in Jira, but list ordering/staleness).
  6. Jira rate limiting (429) caused by one tenant affecting others (shared app-level OAuth client).
     Which of these are in scope to solve vs document?
- **T3** Can a user belong to multiple tenants?
- **T4** Roles: any distinction (admin who manages API keys / Jira connection vs regular member)?

### 3. Security (sessions, credentials, API keys)

- **S1 ★** How should **secure session management** be implemented? Options (pros/cons below, decision needed):

  | Option                                                                                                                               | Pros                                                                                                                                                                | Cons                                                                                                                                                              |
  | ------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
  | **A. Server-side session + opaque session id in `HttpOnly; Secure; SameSite=Lax/Strict` cookie** (session store: DB/Redis/in-memory) | Immediate revocation (logout really logs out); no token in JS reach (XSS can't steal it); simplest mental model; Jira tokens stay server-side keyed by session/user | Stateful – needs a store for multi-instance; needs CSRF protection (SameSite + CSRF token or custom header); cookie handling across ports in dev (proxy fixes it) |
  | **B. Stateless JWT in `HttpOnly` cookie** (short access + refresh rotation)                                                          | Horizontally scalable without session store; standard                                                                                                               | Revocation is hard (need denylist → stateful anyway); more moving parts (rotation, reuse detection); still needs CSRF protection; over-engineered for a PoC       |
  | **C. JWT in `localStorage` + `Authorization` header**                                                                                | No CSRF; easy with Angular interceptors                                                                                                                             | Token exposed to any XSS → session hijack; no real logout; commonly flagged in security reviews – **weak signal for a security-focused company**                  |
  | **D. Delegate login to an IdP (Auth0/Keycloak/Atlassian OAuth as login)**                                                            | Production-grade, MFA etc.                                                                                                                                          | Extra infra/accounts → hurts "frictionless run"; Atlassian-as-login conflicts with "integrate with Jira _after_ logon"                                            |

  Sub-questions: session lifetime / idle timeout? "Remember me"? Concurrent sessions per user allowed?

- **S2** Jira **credential type** – how does a user connect Jira?

  | Option                                                         | Pros                                                                                                  | Cons                                                                                                                                                                                                          |
  | -------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
  | **A. OAuth 2.0 (3LO) via Atlassian Developer Console**         | Correct production pattern; scoped consent; user never pastes secrets; revocable; shows understanding | Requires registering an OAuth app (client id/secret, callback URL) → reviewer must create one to run it (friction!); token refresh + rotating refresh tokens; `cloudId` resolution via `accessible-resources` |
  | **B. User-supplied API token + email + site URL (Basic auth)** | Zero setup for reviewer besides a Jira account; simple                                                | Long-lived, user-wide-privilege secret stored by us (must be encrypted at rest); no scopes; UX of pasting tokens                                                                                              |
  | **C. Support both** (OAuth if configured, API token fallback)  | Frictionless + shows the right design                                                                 | More code/time                                                                                                                                                                                                |

- **S3** Storage of Jira credentials: encrypted at rest (e.g., AES-256-GCM with key from env) — confirm required. Key management for PoC = env var?
- **S4 ★** How do **external systems** (scanners, CI/CD) authenticate and on whose behalf do they create tickets?

  | Option                                                                                                                                                               | Pros                                                                                                        | Cons                                                                                           |
  | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
  | **A. API key issued by a user (personal access key)**, acts as that user with that user's Jira connection                                                            | Simple; reuses user's Jira connection; audit = user                                                         | Ticket breaks if user leaves/disconnects; machine acting as human (ironic for an NHI product); |
  | **B. API key per tenant ("service/integration key"), bound to a tenant-level Jira connection**                                                                       | Matches NHI domain (non-human identity with its own lifecycle); survives user churn; clean tenancy boundary | Needs tenant-level Jira connection concept + someone to own it; more modelling                 |
  | **C. Dedicated "service account" entity per integration** (name, scopes e.g. `tickets:create`, optional default project, expiry, last-used) holding one or more keys | Best practice (least privilege, rotation, per-integration revocation, audit); dogfoods the NHI concept      | Most work; needs key management UI                                                             |
  | **D. Static key(s) in env/config**                                                                                                                                   | Trivial                                                                                                     | No tenancy, no rotation, no revocation – fails the multi-tenancy criterion                     |

  Sub-questions: is key management (create/list/revoke, show-once, hashed storage, prefix for identification, expiry) in UI scope? Is the target project in the request body or bound to the key? Rate limiting? Idempotency key to prevent duplicate tickets on CI retries?

- **S5** Sensitive data in findings (e.g., the masked `AKIA…7Q2F`): should we detect/mask secrets in title/description before sending to Jira?
- **S6** Security hardening expected level: CSRF, helmet/security headers, CORS policy, rate limiting on login, password hashing (argon2/bcrypt), input sanitization, audit log?

### 4. Architecture

- **A1** Monorepo layout: single repo with `frontend/` + `backend/` (+ shared DTO types)? Use a monorepo tool (Nx) or plain npm workspaces?
- **A2** Does the frontend ever call Jira directly, or is the backend a **BFF** that owns all Jira calls and credentials? (Security criteria strongly suggest backend-only.)
- **A3** **Persistence**: is a DB needed (users, sessions, Jira connections, API keys, record of created tickets)? Options: SQLite file (zero infra) vs Postgres in docker-compose vs in-memory (lost on restart).
- **A4 ★** How do we know which tickets were "created from this app"? Options: (a) Jira **label** (e.g., `identityhub`) + JQL query; (b) Jira **issue entity property**; (c) our own DB table of created issue keys, then fetch details from Jira; (d) combination (DB as source of truth for "ours", Jira for live status). Trade-off: labels are user-editable/removable; DB misses tickets if Jira is the source of truth; per-user vs per-tenant filtering (P6).
- **A5** Caching of Jira data server-side (project list, recent tickets) — needed? TTL?
- **A6** Run model: `docker compose up` (one command, no local toolchain) vs `npm install && npm start` vs both?
- **A7** Same-origin serving (backend serves built Angular) vs separate dev servers with proxy — affects cookies/CORS.
- **A8** API design: versioned (`/api/v1/...`)? Separate route namespaces for session-authenticated UI API vs API-key public API? OpenAPI/Swagger docs for the external endpoint?
- **A9** Error model: standard error body (e.g., RFC 9457 Problem Details) used across UI & public API; how to map Jira errors (401/403/404/400 field errors/429) to our responses.

### 5. Tech stack & tooling

- **K1 ★** Stack choice. Candidates given Maya's experience:
  - Angular + **NestJS** (TypeScript end-to-end, shared types, Nest's module/guard/DI model mirrors Angular → easy to keep one repo and one toolchain).
  - Angular + **Java / Spring Boot** (Maya's strongest backend; Spring Security sessions/CSRF out of the box; two toolchains → more friction to run unless dockerized).
    Decision needed. Sub-questions: Angular version (latest, standalone components + signals?), state management (signals/services vs NgRx), UI library (Angular Material vs Tailwind vs custom), ORM (Prisma / TypeORM / Drizzle / JPA).
- **K2** Testing expectations: unit tests (backend services/guards, frontend components/stores)? E2E (Playwright/Cypress)? Contract tests against a mocked Jira?
- **K3** Lint/format, CI pipeline (GitHub Actions) — expected or nice-to-have?
- **K4** Node/Java version pinning; `.env.example`.

### 6. Jira integration (API surface)

- **J1 ★** Which Jira capabilities do we need? Candidate list to confirm:
  1. Auth/identity: OAuth authorize + token + refresh, `accessible-resources` (cloudId), or `GET /myself` to validate API token.
  2. List projects user can create issues in: `GET /rest/api/3/project/search` (paged, searchable – supports "select / write").
  3. Resolve typed project key: `GET /rest/api/3/project/{key}`.
  4. Issue types & required fields for a project: `GET /rest/api/3/issue/createmeta/{projectIdOrKey}/issuetypes[/{issueTypeId}]`.
  5. Create issue: `POST /rest/api/3/issue` (description must be **ADF** in v3, or plain/wiki in v2).
  6. Recent app tickets: `GET/POST /rest/api/3/search/jql` (the new enhanced search; old `/search` is deprecated; token-based paging, **no total count** → affects the mockup's "of 27").
  7. (Optional) Priorities list for severity mapping: `GET /rest/api/3/priority`.
  8. Build browse URL `https://{site}.atlassian.net/browse/{KEY}` for "open in new tab".
- **J2** Jira API v2 vs v3 (plain text vs ADF descriptions)?
- **J3** Behaviour when the Jira connection is revoked/expired mid-session (prompt reconnect, keep stale list)?
- **J4** Handling 429 rate limits / retries with backoff?

### 7. UX / Frontend states

- **U1** Confirm required states for **every** async surface (project picker, create form, recent list, Jira connect): loading / empty / error / success / disabled — or only the recent list per the mockup?
- **U2** Form validation rules: title max length (Jira summary limit is 255), required description? min lengths?
- **U3** Relative time ("3 minutes ago") with absolute on hover?
- **U4** Auto-refresh of recent list after creating a ticket / periodic polling, or manual Refresh only?
- **U5** Responsive/mobile, accessibility (keyboard, ARIA), dark mode — expectations?
- **U6** Design reference: mimic the mockup look closely?

### 8. Bonus – NHI Blog Digest

- **B1** In scope at all? (Priority after core.)
- **B2** Trigger: in-app cron (Nest `@nestjs/schedule`), CLI command, GitHub Action, or manual endpoint?
- **B3** Which Jira credentials/project does the automation use (it runs without a logged-in user — an NHI itself)? Ties to S4.
- **B4** How to fetch "most recent post": RSS feed if available vs HTML scraping; dedupe so the same post isn't ticketed twice.
- **B5** AI provider/model and key (Claude API?); fallback when no key configured.

### 9. Delivery, process & logistics

- **D1** Deadline and time budget (how many hours to invest)?
- **D2** Repo hosting: GitHub public or private (share access)? Commit history granularity (graders may read it)?
- **D3** Documentation set: README (setup, run, architecture diagram), `docs/DECISIONS.md`, `docs/ASSUMPTIONS.md`, "not done / future work"?
- **D4** Does the reviewer need to create their own Jira site / OAuth app to run it, or do we provide a mock-Jira mode for frictionless demo?
- **D5** Do we have a Jira Cloud site already for development (site URL)?
- **D6** Should we document how AI was used (the tip says "use AI properly")?

---

## Assumptions (agreed)

Every assumption was turned into an explicit decision below together with Maya; the "Rationale" column says where an answer was taken from the brief rather than chosen.

## Decision Log

| ID    | Decision                                                                                                                                                                                                                                                                                                              | Alternatives                                                      | Rationale                                                                                                                                                                                                                                                                       | Date       |
| ----- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- |
| K1    | **Angular (frontend) + NestJS (backend)**, TypeScript end-to-end                                                                                                                                                                                                                                                      | Angular + Spring Boot                                             | One toolchain → most frictionless run; shared DTO types; Nest DI/guards/modules mirror Angular; Maya knows both                                                                                                                                                                 | 2026-11-29 |
| S2    | **Jira API token (Basic auth) first**, behind a `JiraCredentialProvider` abstraction; OAuth 2.0 3LO added if time permits, else documented as the production path                                                                                                                                                     | OAuth-only; both fully; token-only                                | Frictionless for the reviewer (no OAuth app registration, no committed client secret); the abstraction keeps the Jira client independent of the auth method so OAuth is an additive change                                                                                      | 2026-11-29 |
| S4    | **Service account per integration** (name, owner, scopes, expiry, last-used, revoke; keys random + prefixed, SHA-256-hashed, shown once). API calls use the **owner's Jira connection**                                                                                                                               | Service account with its own Jira connection; simple personal key | Treats our own API keys as governed NHIs (domain fit); least privilege + rotation. Known limitation: the key stops working if the owner disconnects Jira; production path = dedicated bot Jira connection                                                                       | 2026-11-29 |
| P5/P6 | **Recent tickets = all app-created tickets in the selected Jira project**, whoever created them: any app user, external systems (service accounts) and the bonus automation. Not only "my" tickets                                                                                                                    | Per-user list                                                     | Maya: findings belong to a project, not a user. Users want to see what scanners and CI pipelines reported. Several users can connect to the same Jira project                                                                                                                   | 2026-11-29 |
| T1    | **User = tenant with centralized scoping.** `tenantId` (= userId today) on every row we own, resolved by one `TenantContext` and always applied in repositories. Data that is shared lives **in Jira**, and Jira's permissions decide who sees it, because every Jira call uses the requesting user's own credentials | Explicit 1-user orgs; full orgs                                   | Nothing in _our_ DB needs to be shared in the PoC, since tickets are shared through Jira. Our DB only holds private per-user data (credentials, sessions, service accounts and keys). Centralized scoping keeps a later move to orgs to one change (TenantContext → user.orgId) | 2026-11-29 |

| A3/A6 | **SQLite (file DB) accessed through an ORM, plus one command (`npm start`).** The backend serves the built Angular app on the same origin (no CORS, simple cookies). The scale-out path is documented (see Discussion notes → A3) | Postgres + docker compose; both | Zero infrastructure for the reviewer; small PoC. The ORM keeps moving to Postgres a config + migration change | 2026-11-29 |
| D1 | **Time budget is about 1 day of work** | 2–3 days; a week | Maya's constraint. Effects on scope: OAuth is documented, not built (consistent with S2). The bonus is skipped unless the core is done early. Service-account UI stays minimal (create / list / revoke) | 2026-11-29 |

| S1 | **Server-side session.** An opaque random id in an `HttpOnly; Secure; SameSite=Lax` cookie, with sessions stored in a DB table (SQLite). CSRF protection: SameSite + CSRF token / custom header. Logout deletes the server session | JWT in an HttpOnly cookie; JWT in localStorage | Logout and revocation take effect immediately, and JavaScript can't read the session id (resistant to XSS theft). Simplest secure model. Scale path: session store → Redis | 2026-11-29 |
| P1/P2 | **Title + Severity + structured NHI fields**, rendered into a structured Jira description. Severity → Jira label `severity-<level>`. The API takes the same fields. Exact field list → open question P1b | Templated free text only; title + description only | Maya: a richer ticket is more useful to the person fixing it (see Discussion notes → P1) | 2026-11-29 |

| P1b | **Form and API fields:** Title*, Severity* (critical/high/medium/low), Identity type* (service account / access key / service principal / token / other), Identity identifier* (masked), Finding type* (stale / overprivileged / expiring-expired / unrotated / leaked / orphaned / other), Platform (AWS / GCP / Azure / GitHub / other), Environment (prod / staging / dev), Description (free-text notes). Owner and recommended action are not included | Owner + recommended action as well | Maya's choice; keeps the form focused on identifying the finding. (* = proposed required; to confirm) | 2026-11-29 |
| P3 | **Full mockup list with pagination, 10 rows per page.** Pages are fetched with Jira's `/rest/api/3/search/jql` `nextPageToken`. Previous works from a stack of tokens we've already seen. The **total count ("of 27") is not a priority**: it's documented and built only if time allows | 10 most recent only; FR3 text only | Maya's choice: matches the mockup | 2026-11-29 |
| P7 | **Sign-up (email + password, argon2 hash) + 2 seeded demo users.** No password reset or email verification | Seed only; sign-up only | The reviewer can test isolation immediately, while realistic onboarding still exists | 2026-11-29 |
| P4 | **Stale state:** if a refresh fails, keep the last list for that project with a banner ("Couldn't refresh – showing results from HH:MM · Retry") and dimmed rows. If the first load fails, show an error with Retry. The list is kept in memory only (not across reloads) | Keep it across reloads | Confirmed interpretation | 2026-11-29 |

| P3-sort | **Sort only by Created, server-side** (JQL `ORDER BY created DESC/ASC`), so it's correct across pages. Severity and Status are shown but not sortable | + Status via JQL; severity via Jira Priority | Sorting rows on the client misleads once there's pagination. Jira can't order by label value. Priority isn't on every project's screens (especially team-managed projects). Documented limitation | 2026-11-29 |
| P11 | **Auto-pick the issue type:** `Task` if available, otherwise the first standard (non-subtask) type, found via createmeta. Projects with required custom fields get a clear error naming those fields | User picks the type; dynamic required fields | Fits the 1-day budget; documented limitation and future work | 2026-11-29 |
| D2 | **Private GitHub repo + invite the reviewers**, with meaningful per-feature commits | Public; decide later | Maya's choice | 2026-11-29 |

| A1 | **npm workspaces monorepo:** `apps/web`, `apps/api`, `packages/shared` (DTO types, enums, validation limits) | Nx; two separate folders | Minimal tooling, one source of truth for contracts | 2026-11-29 |
| K1a | **Angular signals-based store services** per feature (explicit status state machines) | NgRx; RxJS BehaviorSubject services | Built into modern Angular; little boilerplate; the loading / empty / error-stale states map directly onto it | 2026-11-29 |
| K1b | **Angular Material for form controls + a custom table and badges** | Fully custom; Tailwind | Accessibility for free on inputs and autocomplete; the list stays visually faithful to the mockup | 2026-11-29 |
| K1c | **Prisma ORM** | TypeORM; Drizzle | Typed client, built-in migrations, SQLite → Postgres by changing the provider | 2026-11-29 |

| A8 | **One resource, two ways to authenticate:** `POST /api/v1/findings` accepts a session cookie (UI, CSRF-checked) **or** an API key (`Authorization: Bearer ihk_…`). A guard resolves the principal (user or service account), and from there one DTO and one service path run. Optional `Idempotency-Key` header. OpenAPI at `/api/docs`. Everything versioned under `/api/v1` | Separate public namespace | One code path, so the UI and the API can't drift apart. Versioning protects external integrators | 2026-11-29 |
| A9 | **RFC 9457 Problem Details** for every error, with field-level `errors[]`. Jira errors are translated into user-meaningful messages | Custom shape | A standard shape, and both the UI and external clients parse errors the same way | 2026-11-29 |
| S3 | **The setup script auto-generates `.env` secrets (encryption key, session secret) on first run if they're missing.** Documented as dev-only; production → KMS/Vault | Fail fast if missing | Frictionless run | 2026-11-29 |

| S6 | **All four hardening items:** helmet (CSP allows inline _styles_ only, because Angular/Material inject them), `@nestjs/throttler` on login, sign-up and the public API, a global ValidationPipe with `whitelist` + `forbidNonWhitelisted`, and sessions with a 12h absolute / 1h idle timeout (multiple sessions per user allowed) | A subset | Security and multi-tenancy are explicitly graded. Strict validation blocks mass-assignment of `tenantId`/`ownerId`. Throttling protects login and the owner's Jira quota. Each item is cheap | 2026-11-29 |
| P8/U4 | **After a create:** a toast with a link to the issue, the form resets, and the list reloads page 1. Otherwise refresh is manual only (no polling) | Polling every 60s | Saves Jira quota and avoids the stale banner flickering | 2026-11-29 |
| P9 | **The last selected project is remembered in localStorage** (in try/catch, works without it) | Stored on the user in the DB; not remembered | A per-browser convenience with no backend cost | 2026-11-29 |
| U2 | **Validation:** Title 1–255, identifier ≤200, description ≤10k. Required: Title, Severity, Identity type, Identifier, Finding type. Optional: Platform, Environment, Description. Shared constants enforced on client and server | — | Jira's summary limit is 255. Required fields carry the minimum a fixer needs | 2026-11-29 |

| J2 | **Jira REST v3. The description is built server-side as ADF:** a "Finding details" table (identity, type, finding type, platform, environment, severity, source) + the free-text notes | v2 plain/wiki text | Consistent with the v3 search/jql endpoint; renders well in Jira | 2026-11-29 |
| S5 | **Server-side secret redaction across all text fields** before anything is sent to Jira (AWS access keys, GitHub tokens, private-key blocks, JWTs → `first4…last4`), for UI and API callers alike. Plus a UI hint | Mask the identifier only; hint only | Jira tickets are widely readable, indexed and emailed. Pasting a leaked key into a ticket spreads the leak | 2026-11-29 |
| K2 | **Targeted unit tests.** Backend: tenant scoping, API-key guard (missing / invalid / revoked / expired), Jira error mapping, ADF builder, redaction, DTO validation. Frontend: recent-list store states. No E2E | One E2E; minimal | Test where a bug would be a security or correctness problem, within the 1-day budget | 2026-11-29 |
| P12 | **One Jira site per user; disconnect deletes the stored credentials** | Several sites | Scope | 2026-11-29 |
| U3/U5 | **Relative time with the absolute time on hover. Keyboard/ARIA basics, laptop-width layout, no dark mode** | — | Scope | 2026-11-29 |
| D3/D6 | **Docs:** README (setup, architecture diagram, trade-offs, not done / future, how AI was used) + `docs/DECISIONS.md` + **`docs/TECH_SPEC.md`** (requested by Maya) | — | The submission asks for decisions, assumptions and what's not done. A tech spec shows the architectural reasoning | 2026-11-29 |
| P10 | **Jira Cloud only** | Server / Data Center | Taken from the brief, not assumed: it points to a free atlassian.com account, i.e., Jira Cloud | 2026-11-29 |
| T3/T4 | **No roles and no multi-tenant membership** | — | Follows from T1 (user = tenant) | 2026-11-29 |

| A7 | **Two separate apps (`apps/web` Angular, `apps/api` Nest), one origin at runtime.** `npm start` builds the UI, and Nest serves it plus `/api/v1` on one port. `npm run dev` runs two processes: the Angular dev server proxies `/api` to Nest | Two runtime services (two ports + CORS, or docker compose + nginx) | Clear code separation between UI and backend. One URL and no CORS; SameSite session cookies work simply. Production path (CDN + separate API) documented | 2026-11-29 |
| D5 | **Maya has a Jira Cloud site**, used for manual end-to-end checks | — | — | 2026-11-29 |
| K3/K4 | **ESLint + Prettier, GitHub Actions CI (lint, test, build), Node 22 LTS pinned** (`.nvmrc` + `engines`) | — | Quality signals visible to reviewers, and a reproducible run | 2026-11-29 |
| B1 | **Bonus only if the core is done early.** Details B2–B5 are decided then; otherwise it's listed under "not done" | Design only; build | 1-day budget; core quality comes first | 2026-11-29 |
| A4 | **Jira label (`identityhub`) + local audit record.** The label drives the shared Recent list: JQL `project = X AND labels = identityhub ORDER BY created DESC`, 10 results, run with the requester's credentials. Our DB also logs every creation per tenant: source (user / service account / automation), issue key, site, project, idempotency key | Label only; entity property; DB only | The label works for every source and every user on the project, and Jira enforces permissions. Entity properties can't be searched with JQL without Forge/Connect. A DB-only list would break P6 or skip Jira's permission checks. The audit record gives us the true source and duplicate protection for CI retries. Known limitation: anyone in Jira can edit labels | 2026-11-29 |

**P3 total count – implementation note (deferred):** `POST /rest/api/3/search/approximate-count` with the same JQL returns an _approximate_ count. Show it as "≈27", run it in parallel with the page fetch, and hide it if it fails, so a count failure never blocks the list.

**Constraints that follow from T1 + P6:**

- Any server-side cache of Jira data must be keyed per **user/connection**, never by project alone. Otherwise a user without Jira access to a project could be served another user's cached results, which would be a cross-tenant leak.
- A project is identified by **Jira site (cloudId / base URL) + project key**. Project key `NHI` on two different Jira sites means two different projects.
- Tickets created through the API run with the service-account owner's Jira connection, so Jira shows that owner as the reporter. The app's own record should store the source (user / service account / automation) for audit.

### Decisions made while writing the spec and implementing

Smaller choices that came up after planning. Each one amends or details an earlier decision and was flagged to Maya when made.

| ID  | Decision                                                                                                                                                                                                                                                                                                                             | Alternatives                                                                         | Rationale                                                                                                                                                                                               | Date       |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- |
| K4a | **Node 24 LTS** in `.nvmrc`; `engines` accepts Node ≥ 22.12. Amends K3/K4 (planned Node 22)                                                                                                                                                                                                                                          | Node 22                                                                              | Node 24 is the current Active LTS (22 is in maintenance), it is what the dev machine runs, and the Nest 12 template targets it                                                                          | 2026-11-29 |
| K3a | **oxlint** (ESLint-compatible rules, type-aware) + Prettier, one config at the repo root for both apps. Amends K3 (planned ESLint)                                                                                                                                                                                                   | ESLint + angular-eslint                                                              | It is the NestJS 12 generator's default, needs no plugin setup and runs in milliseconds; the rules are ESLint's                                                                                         | 2026-11-29 |
| K1d | **Prisma 7.10.1 pinned** with the `better-sqlite3` driver adapter                                                                                                                                                                                                                                                                    | Prisma 8                                                                             | npm's `latest` tag currently points at an 8.0 release candidate; we stay on the newest stable release                                                                                                   | 2026-11-29 |
| K1e | **npm `allowScripts` allowlist** in the root `package.json`: install scripts are allowed only for the native/build packages that need them (Prisma engines, better-sqlite3, argon2, esbuild, Angular's build helpers); `@scarf/scarf` (install telemetry) is denied                                                                  | Allow all scripts                                                                    | npm 11 blocks install scripts by default; an explicit allowlist keeps installs reproducible without running arbitrary package code                                                                      | 2026-11-29 |
| K1f | Removed the `@nestjs/observe` module the Nest 12 template adds                                                                                                                                                                                                                                                                       | Keep it                                                                              | It is a hosted telemetry SaaS that needs sign-up; not wanted in a PoC that handles credentials                                                                                                          | 2026-11-29 |
| S1a | Session cookie gets the `Secure` flag when `NODE_ENV=production`. The generated local `.env` uses `development`, because the reviewer runs on `http://localhost`                                                                                                                                                                     | Always `Secure`                                                                      | Browsers differ on whether they keep `Secure` cookies on plain-http localhost; this keeps the local run reliable. Production must run behind HTTPS with `NODE_ENV=production` (documented)              | 2026-11-29 |
| S1b | Passwords: 12–128 characters, hashed with argon2id                                                                                                                                                                                                                                                                                   | Shorter minimum; complexity rules                                                    | Length is what matters (NIST SP 800-63B); no composition rules                                                                                                                                          | 2026-11-29 |
| D7  | **Docs before code:** README, TECH_SPEC and DECISIONS are written in full before feature implementation continues                                                                                                                                                                                                                    | Write docs at the end                                                                | Maya's request: the design is reviewed as a whole first, and the code follows the spec                                                                                                                  | 2026-11-29 |
| S5a | `POST /findings` returns `redactedSecrets` (count of masked secrets), and the UI mentions it in the success toast                                                                                                                                                                                                                    | Silent redaction                                                                     | Users should know their text was changed before it reached Jira                                                                                                                                         | 2026-11-29 |
| A9a | A Jira token rejected by Jira → **`424 jira-auth-failed`**, not 401                                                                                                                                                                                                                                                                  | 401                                                                                  | The SPA treats 401 as "your IdentityHub session ended" and redirects to login; a broken Jira token is a failed dependency and needs a "Reconnect Jira" prompt instead                                   | 2026-11-29 |
| A9b | Problem Details `type` catalogue and Jira error mapping as listed in TECH_SPEC §6.4 / §7.5 (e.g. `jira-required-fields` → 422, `jira-unavailable` → 502, `jira-timeout` → 504 after 10 s)                                                                                                                                            | Pass Jira errors through                                                             | Stable codes for clients; messages that tell the user what to do                                                                                                                                        | 2026-11-29 |
| S6a | Rate limits: 100 req/min/IP global, 10/min/IP on login and sign-up, 30/min per principal on `POST /findings`. Request body limit 100 kB                                                                                                                                                                                              | Other numbers                                                                        | Generous for normal use, low enough to stop guessing and runaway CI loops                                                                                                                               | 2026-11-29 |
| S4a | Service account = name unique per tenant + scope `findings:create`; created together with its first key; keys optionally expire in 1–365 days; revoking an account revokes all its keys; cross-tenant ids return 404                                                                                                                 | Key without an account; 403 for others' ids                                          | Usable immediately; 404 does not confirm another tenant's record exists                                                                                                                                 | 2026-11-29 |
| A4a | Idempotency: same key + same body → `200` replay; different body → `409 idempotency-key-reused`; still running → `409 idempotency-in-progress`; a FAILED attempt may be retried with the same key                                                                                                                                    | Reject all reuse                                                                     | Matches the common Idempotency-Key semantics; safe CI retries                                                                                                                                           | 2026-11-29 |
| U7  | UI routes: `/` (findings), `/settings/jira`, `/settings/service-accounts`, `/login`, `/signup`. Without a Jira connection the findings page shows a "Connect Jira" call to action instead of the form                                                                                                                                | One page                                                                             | Clear separation of reporting from settings                                                                                                                                                             | 2026-11-29 |
| S1c | `GET /auth/me` re-issues the `XSRF-TOKEN` cookie from the server-side session. Details S1                                                                                                                                                                                                                                            | Leave it; user logs out and in                                                       | If only the CSRF cookie is lost while the session is valid, every write would fail; the SPA calls `me` on startup, so a reload repairs it                                                               | 2026-11-29 |
| P7a | Sign-up with an existing email answers `409 email-taken` ("An account with this email already exists"). Known trade-off: it reveals that an email is registered. Login stays generic ("Wrong email or password") and takes the same time for unknown emails                                                                          | Generic sign-up response                                                             | Clear UX on sign-up; enumeration is slowed by the 10/min/IP limit (S6a). Production could switch to email-based verification                                                                            | 2026-11-29 |
| S6b | Details S6: HSTS and CSP `upgrade-insecure-requests` are sent only when `NODE_ENV=production`; the Swagger UI page (`/api/docs`) gets helmet without a CSP because it needs an inline bootstrap script. Framework errors (unknown route, malformed JSON, body > 100 kB, …) get readable Problem Details titles                       | Same headers everywhere                                                              | HSTS on plain-http localhost would pin `localhost` to HTTPS in the browser for a year; the docs page is static and holds no user data                                                                   | 2026-11-29 |
| S6c | Request bodies are **JSON only** (Nest's default parsers off, JSON parser re-enabled with a 100 kB limit). A body with another content type gets `415 unsupported-media-type`. Details S6                                                                                                                                            | Also accept `application/x-www-form-urlencoded`, and protect login with a CSRF token | HTML forms can't send JSON, so a malicious page can't post our login form cross-site (login CSRF) without a token dance; also replaces misleading "missing field" errors for non-JSON bodies            | 2026-11-29 |
| S4b | `ApiKey` references `ServiceAccount` through a composite foreign key `(serviceAccountId, tenantId)` → `(id, tenantId)`; the principal's tenant is read from the service account. Details S4                                                                                                                                          | Only read `serviceAccount.tenantId` in code                                          | Enforced by the database, so no future write path can create a key in a different tenant than its account; reading from the account as well means the principal is right even if the key row were wrong | 2026-11-29 |
| S4c | API-key requests: the key is checked first (bad key → `401 invalid-api-key`), then the route (no `@AllowApiKey` → 403) and the scope (→ 403). `Bearer` is matched case-insensitively. A request with an `Authorization` header never falls back to the session cookie. `lastUsedAt` is written at most once a minute. Details S4, A8 | Route check first (a bad key on a session-only route got 403)                        | 401 means "these credentials are not valid" and 403 "valid, but not allowed here"; RFC 7235 makes auth schemes case-insensitive; no silent fallback between credential types                            | 2026-11-29 |

## Discussion notes

### S2 – How Jira Cloud authentication works

**API token (Basic auth).** The user creates a token at id.atlassian.com → Security → API tokens. Our backend calls `https://<site>.atlassian.net/rest/api/3/...` with `Authorization: Basic base64(email:token)`. A classic token has **all** of the user's permissions, across all Atlassian products, until it expires or is revoked. To call Jira we need the plaintext token, so we can't hash it; we have to store it encrypted and reversible (e.g., AES-256-GCM with a key from env). Connect flow: a form with site URL, email and token → the backend validates it with `GET /myself` → encrypts and stores it. Revocation happens in Atlassian, and we see it as a 401.

**OAuth 2.0 (3LO, authorization-code grant).** One-time setup: register an app at developer.atlassian.com, set the callback URL, set the scopes (`read:jira-work write:jira-work read:jira-user offline_access`) and get a client_id/secret. Each user then goes through this flow:

1. "Connect Jira" → the backend creates a random `state` tied to the session (CSRF protection) → 302 to `auth.atlassian.com/authorize?...`.
2. The user signs in to Atlassian, picks a site and approves the scopes.
3. Callback with `code` + `state` → the backend checks `state` and exchanges the code (using the client secret) for an **access token (~1h)** and a **refresh token**.
4. `GET api.atlassian.com/oauth/token/accessible-resources` → the sites with their `cloudId`.
5. Calls go to `https://api.atlassian.com/ex/jira/{cloudId}/rest/api/3/...` with a Bearer token.
6. Refresh: you get a new access token and a **new refresh token**, and the old refresh token stops working (rotation). Concurrent refreshes therefore need a per-connection single-flight lock (this is clash case T2.3).

Caveats:

- The client secret must never be committed. So a reviewer running the repo has to register their own Atlassian app.
- That app's distribution/sharing has to be enabled before users other than the owner can consent.

|                            | API token                                | OAuth 3LO                                                        |
| -------------------------- | ---------------------------------------- | ---------------------------------------------------------------- |
| Reviewer setup             | Jira account + token                     | Jira account + register an OAuth app + env vars                  |
| Damage if the secret leaks | Everything the user can do (unscoped)    | Scoped, and the access token lives about 1h                      |
| What we store              | Long-lived secret (encrypted)            | Refresh token (encrypted) plus a short-lived access token        |
| Revocation                 | User deletes the token                   | User revokes the app in their Atlassian account                  |
| Complexity                 | Low                                      | Redirect flow, state/CSRF, refresh rotation and locking, cloudId |
| Production fit             | Fine for internal tools, weak for a SaaS | The standard for a multi-tenant SaaS                             |

Design either way: a `JiraCredentialProvider` abstraction (`getAuthHeaders()`, `getBaseUrl()`), so the Jira client doesn't care which method is used and we can add the other one later.

### T1 – Tenant model

- What the tenant choice decides: who owns the Jira connection, who sees which tickets (P6), and who owns API keys (S4).
- Org-shared Jira connection risk: if members share one admin's credentials, a member can create issues in projects they personally can't access. That is privilege escalation, which makes a per-user Jira connection safer.
- Cheap middle ground: an `Organization` entity exists from day one, and every row carries `tenantId`. Sign-up creates a one-user org, and seed data adds a second org so isolation can be demonstrated. Invites are out of scope.

**Round 2: clarifying the models.**

- "User = tenant" is **not** "everyone in one org". Every user is a separate island. "Everyone in one org" is a different model: single-tenant, i.e., no tenancy at all. That model would fail "no data interference".
- The models, from least to most isolated:
  - **Single-tenant:** everything is global and shared.
  - **User = tenant:** data is keyed by user.
  - **Org = tenant:** data is keyed by org, with sharing rules inside an org.
- **Whether the design can grow depends on how scoping is implemented, not on whether an Org table exists.**
  - If `where userId = …` is scattered across every query, moving to orgs later means touching every query and every authorization check. That is the hard migration Maya is worried about.
  - If scoping is centralized, the move is one change. Centralized means:
    - a `tenantId` column on every tenant-owned row;
    - one `TenantContext` that resolves the tenant from the session or API key;
    - repositories that always filter by it.
  - With centralized scoping, adding orgs later means adding the table and changing what `TenantContext` resolves to (userId → user.orgId). Data migration: `tenantId := new org per user`.
- **Domain reality:** IdentityHub customers are companies, so findings, Jira workspaces and integrations are naturally org-owned. In the PoC this mainly shows up in P6 (who sees which tickets) and in S4 (service-account ownership).
- **A subtlety that links T1 to A4:** suppose we identify "app tickets" only by a Jira label. Then two of our tenants connected to the same Jira project would see each other's app-created tickets. Isolation would then be decided by Jira, not by us. A per-tenant DB record of created issues keeps isolation in our hands.

### S4 – External-system API keys

- Mechanics (same whatever the ownership):
  - 32 random bytes with an identifiable prefix (e.g., `ihk_…`, which secret scanners can detect).
  - Only a SHA-256 hash is stored. Keys are high-entropy, so a slow hash isn't needed, and hashing makes lookup by hash possible.
  - The key is shown once, compared in constant time, and sent as `Authorization: Bearer` / `X-API-Key`.
  - Metadata: name, owner, scopes, expiry, last-used, revoked.
- The real question is **which Jira credentials an API call uses**. A machine has no Jira login of its own. The options:
  - (a) the creator's Jira connection ("acts on behalf of its owner"; if the owner disconnects, the key stops working);
  - (b) a dedicated Jira connection for the integration, e.g., an Atlassian bot account.
- Domain fit: Oasis sells NHI governance. Modelling our own keys as governed NHIs (owner, scopes, expiry, rotation, last-used) shows we understand the domain.

### A3 – How the design scales (for the README "Future" section)

1. **Database:** SQLite → Postgres. The ORM abstracts the provider, so this is a config change plus running migrations. Avoid SQLite-only SQL.
2. **Sessions:** a DB table → Redis, so that several stateless app instances behind a load balancer share them.
3. **App tier:** stateless NestJS instances that scale horizontally. Serve the Angular build from a CDN.
4. **Writes to Jira:** creating tickets through the API moves to a queue with workers (e.g., BullMQ), with retries and backoff on Jira 429/5xx. The idempotency key (A4) makes retries safe. Rate limits per tenant stop one tenant from starving the others.
5. **Secrets:** an encryption key in an env var → KMS/Vault with envelope encryption, plus key rotation.
6. **Tenancy:** user → org through `TenantContext` (T1). Postgres row-level security can be added as defense in depth.
7. **Automation:** the bonus digest runs as a separate worker or scheduled job, not inside the web process.

### S1 – Sessions explained simply

- **Server-side session = a coat-check ticket.**
  - You get a ticket with a random number on it. Your coat (who you are) stays behind the counter.
  - Logout = the clerk throws the coat record away, so the ticket is instantly worthless.
  - Cost: the clerk keeps a list (a session store). With many clerks (servers), they need a shared list (Redis).
- **JWT = a festival wristband with your details printed on it and an official stamp (signature).**
  - Any guard can check the stamp without calling the office (stateless).
  - But you can't take a wristband back. It's valid until it expires. Real logout needs a "banned wristbands" list at every gate, which brings back the shared list.
  - The usual fix: short-lived wristbands plus a refresh mechanism, which means more moving parts.
- **Where the ticket is kept:**
  - **HttpOnly cookie** = a locked pocket. The browser shows it automatically to our site, and page scripts can't open it.
  - **localStorage** = holding it in your hand. Any script on the page, including a malicious injected one (XSS), can take it and use it from anywhere.
- **CSRF:** because the browser shows the cookie automatically, an evil site could make your browser send a request to us. Two fixes:
  - a **SameSite** cookie ("only show it when I'm actually at this venue");
  - a CSRF token or a required custom header.
    localStorage has no CSRF problem, but trades it for XSS token theft, which is worse.
- **External systems don't use sessions.** They send an API key with every request (S4).

### P1 – What a person fixing an NHI finding needs to see

1. **What identity:** name/ID (secrets masked, e.g., `AKIA…7Q2F`); type (service account, access key, service principal, OAuth app, token); platform (AWS / GCP / Azure / GitHub / Okta …); account and environment (prod or staging).
2. **What's wrong:** the finding type (stale/unused, overprivileged, expiring/expired, never rotated, leaked, orphaned/no owner, shared across apps) and the **evidence** ("last used 143 days ago", "has AdministratorAccess", "expires in 6 days").
3. **How bad:** severity and _why_ (prod + admin rights + exposure).
4. **Who:** the owner or responsible team (often unknown for NHIs, which is itself a finding). Also the **consumers**: which workloads use the identity, because rotating or deleting it can break production.
5. **What to do:** the recommended fix (rotate, cut permissions down to least privilege, disable then delete, assign an owner) plus warnings.
6. **Context:** where it was detected (scanner / pipeline / user and run id), when it was detected, a link back to IdentityHub, and a due date / SLA.
