# IdentityHub – NHI findings → Jira (PoC)

Home assignment for a Senior Software Engineer role at Oasis (Cyera), owned by Maya. Budget: about 1 day of work (decision D1).
Reviewers grade **code architecture, frontend craft, security (multi-tenancy, credential management), product thinking (clear errors, every UI state), scope definition (documented reasoning) and architectural knowledge**. Maya has to understand and defend every line, so clarity beats cleverness.

## Working rules (read first)

- **Ask before implementing each portion.** Before writing code for a feature, module, component or other piece of work, stop and send Maya a short plan. Then wait for an explicit go-ahead. The plan covers:
  - what the portion is and which requirement or decision IDs it covers;
  - the files you'll create or change;
  - the approach, plus any open choices it raises (asked as questions, not settled on your own);
  - how you'll test it.

  An approval covers only that portion. Ask again before the next one, even if it seemed implied ("now do the frontend for it" is a new portion). Small fixes inside an approved portion don't need another check-in. If the work drifts outside the agreed plan, stop and ask.

- **Never assume.** When a product, security or architecture choice comes up that `docs/DECISIONS.md` doesn't already settle, stop and ask Maya. Offer options with trade-offs and a recommendation. A small table works well, and so does a plain-language explanation when the topic is new to Maya (Jira auth, sessions, the NHI domain).
- **Log every decision** in `docs/DECISIONS.md`. Choices made during implementation go in the "Decisions made while writing the spec and implementing" table (ID, decision, alternatives, rationale, date). An amendment says which ID it amends, e.g. "Amends K3". If you correct a fact in your own earlier proposal, make the fix and point it out in your reply.
- **Comment sparingly.** Document only functions and methods (when the doc adds something the name doesn't), plus inline comments on lines whose reason isn't obvious. No doc comments on classes, interfaces, properties or constants, no comments that restate the code, and no bare `// decision X` tags. When a decision explains an unclear line, cite its ID inside that comment, e.g. `tenantId: session.user.id, // user = tenant (decision T1)`.
- `docs/DECISIONS.md` is the source of truth for scope. Check it before adding or cutting anything. `docs/TECH_SPEC.md` (D3) is the technical design: architecture, tenancy and security model, data model, REST API (status codes, error types), Jira integration, frontend states and testing strategy. Implement to it, and if the code has to differ, update the spec and log the change in `docs/DECISIONS.md`.
- Commits: small and meaningful, one per feature. Reviewers read the history (D2). Commit only when Maya asks.

## The brief (summary)

1. App login and logout, secure sessions, multiple concurrent users with no data interference, and a Jira connection made _after_ app login.
2. A create-ticket form: pick or type a Jira project, then fill in the finding fields.
3. A recent-tickets view: the app-created tickets in the selected project, with title, creation time and a link that opens the Jira issue in a new tab. The mockup adds Severity and Status columns, pagination, a Refresh link, and states: **Loading = skeleton rows (no spinner)**, **Empty = "no tickets yet" pointing at the form**, **Error = keep the last list and mark it stale**.
4. A REST endpoint for scanners and CI/CD: REST conventions, an API key, correct status codes and messages, input validation.
5. Runs with as little friction as possible. Submission includes setup instructions, decisions, assumptions, and what isn't done.
6. Bonus "NHI Blog Digest" (take the latest oasis.security/blog post, summarize it with AI, create a Jira ticket): **not built** (B1); the intended design is in TECH_SPEC §14.

## Commands

Run from the repo root. Node 24 (`.nvmrc`), engines `>=22.12`. npm workspaces.

```bash
npm install
npm start          # setup → build all → API serves UI + /api/v1 on http://localhost:3000
npm run dev        # setup → shared watch + Nest watch + ng serve
npm test           # builds shared, then vitest in api and web
npm run lint       # oxlint --type-aware (root .oxlintrc.json)
npm run format     # prettier --write .
npm run setup      # idempotent: creates .env with generated secrets, prisma generate, migrate deploy, seed
```

- Single API test: `npm test -w @identityhub/api -- src/path/to/file.spec.ts`.
- New migration: `cd apps/api && npx prisma migrate dev --name <name>`. The Prisma client is generated into `apps/api/src/generated/prisma` (gitignored; never edit it).
- CI (`.github/workflows/ci.yml`) runs `npm ci → setup → format:check → lint → test → build` on Node 22 and 24 (K3d). Keep all of these passing.
- Demo users (seeded, local test values): see `apps/api/prisma/seed.ts`.

## Layout

```
apps/api         NestJS 12 (ESM), Prisma 7 + SQLite (better-sqlite3 adapter), vitest
apps/web         Angular 22, standalone components + signals, Angular Material, vitest
packages/shared  Contracts only: enums, DTO interfaces, validation LIMITS, patterns. No runtime logic.
scripts/setup.mjs  Generates .env secrets + DB on first run (S3)
docs/DECISIONS.md  Every decision, alternative and rationale
```

At runtime there is one origin (A7): `npm start` builds Angular and Nest serves `apps/web/dist/web/browser` plus `/api/v1` on a single port. In dev, `ng serve` proxies `/api` to Nest.

## Architecture invariants (don't break these)

**Tenancy (T1).** User = tenant today (`tenantId = userId`).

- Every row we own carries `tenantId`.
- `TenantContext` (`apps/api/src/tenancy/`, AsyncLocalStorage via nestjs-cls) is the only source of the current principal and tenant. The global `AuthGuard` sets it.
- Repositories read `tenant.tenantId()` themselves and always filter by it. Never take `tenantId` from a request, a DTO or a method parameter. See `service-account.repository.ts` for the pattern. An id from another tenant just returns nothing (no IDOR).
- Shared data (tickets) lives in Jira, and Jira permissions decide who sees it, because every Jira call uses the requesting tenant's own credentials. Never share a Jira client or credentials across requests.
- Any server-side cache of Jira data is keyed per user/connection, never by project alone. A project is identified by site URL + project key.

**Auth (S1, S4, A8).** `AuthGuard` is global. Every route is authenticated unless it's marked `@Public()`.

- Browser: an opaque session token in the `ih_session` cookie (HttpOnly, SameSite=Lax, `Secure` in production; S1a). The DB stores only its SHA-256 hash. Sessions expire after 12h absolute / 1h idle. A state-changing request must send header `x-xsrf-token` matching the session's CSRF token (Angular reads the `XSRF-TOKEN` cookie).
- Machines: `Authorization: Bearer ihk_…` service-account API keys. They're accepted **only** on routes marked `@AllowApiKey(scope)`, and only if the key has that scope. Keys are stored as SHA-256 hashes and shown once.
- `POST /api/v1/findings` is one resource with one DTO and one service path, called by both the UI (session) and machines (API key). It takes an optional `Idempotency-Key` header. Swagger lives at `/api/docs`.

**Errors (A9).** Feature code throws `ProblemException` / the `Problems.*` helpers (`apps/api/src/common/problem.exception.ts`), which produce RFC 9457 Problem Details with field-level `errors[]`.

- `title` and `detail` are written for the end user: say what happened and what to do next.
- Jira errors (401/403/404/400 field errors/429/timeouts) are translated into messages a person can act on. Jira's own messages never become a title or detail; they may appear only in `errors[]` (A9d).

**Validation (S6, U2).** A global ValidationPipe with `whitelist` + `forbidNonWhitelisted`. Limits and enums come from `@identityhub/shared` (`LIMITS`, `SEVERITIES`, …), so the form and the API enforce the same rules. Don't hard-code a limit on either side.

**Credentials and secrets (S2, S3, S5).**

- Jira connects with a user API token (Basic auth) behind the `JiraCredentialProvider` interface. OAuth 3LO is the documented production path and should be additive.
- Tokens are encrypted with AES-256-GCM through `CryptoService`. Never log or return them.
- Only `*.atlassian.net` site URLs are accepted (`JIRA_SITE_PATTERN`, which also blocks SSRF).
- Before anything goes to Jira, the server redacts secrets in all text fields (AWS keys, GitHub tokens, private keys, JWTs → `first4…last4`).
- `.env` is generated and gitignored. Never commit it, and never read its values into chat.

**Jira (J1, J2, A4, P3, P11).**

- Jira Cloud REST v3 only. Descriptions are built server-side as ADF.
- Every created issue gets the label `identityhub` (`APP_LABEL`) and a `severity-<level>` label.
- The recent list uses `/rest/api/3/search/jql` with `project = X AND labels = identityhub ORDER BY created DESC`, 10 per page, paged with `nextPageToken`. "Previous" works from a stack of tokens already seen. Sorting is server-side on Created only.
- Validate a project key against `PROJECT_KEY_PATTERN` before it goes into JQL.
- Issue type: `Task` (matched on `untranslatedName`), otherwise the first type with `hierarchyLevel` 0; never an Epic or a sub-task (P11a, P11b). Projects with required custom fields get a clear error that names those fields.
- `FindingRecord` is our per-tenant audit trail (source: user / service account / automation) and backs idempotent replays.

**Frontend (K1a, K1b, P4, P8, P9, U3, U5).**

- Each feature has a signals-based store service with an explicit status state machine (idle / loading / ready / empty / error / stale). Components stay thin. User-scoped stores reset when the user changes, through `resetOnUserChange()` (T1a).
- Every async surface handles loading, empty, error and disabled states, not just success.
- Recent list:
  - first load shows skeleton rows;
  - a refresh failure keeps the old rows, dimmed, with "Couldn't refresh – showing results from HH:MM · Retry";
  - a first-load failure shows an error with Retry.
- After a create: a snackbar with a link to the issue, the form resets, and page 1 reloads with `reconcile=<issueId>` (R7a). Refresh is otherwise manual.
- The last selected project is kept in localStorage per user and Jira site (P9a), wrapped in try/catch so the app works without it.
- Times are relative, with the absolute time on hover. Keyboard/ARIA basics, laptop-width layout, no dark mode.
- The browser never talks to Jira directly. Everything goes through `/api/v1`.

## Code conventions

- ESM throughout the API and shared package: relative imports end in `.js` (`'./tenant-context.js'`). Use `import type` for type-only imports.
- TypeScript strict. oxlint errors on floating promises, `any`, and `console.log` (`console.warn`/`console.error` are allowed). `*.spec.ts` is excluded from lint.
- Prettier: single quotes, trailing commas, print width 100.
- Nest: one folder per feature (`controller`, `service`, `repository`, `dto`). Data access goes only through tenant-scoped repositories that wrap `PrismaService.client`. Config comes from `loadAppConfig()` / the `APP_CONFIG` token, not from scattered `process.env` reads.
- Comments follow the "Comment sparingly" rule above: function docs and unclear lines only, explaining _why_.
- Tests (K2) are targeted, not exhaustive. Backend: tenant scoping, the API-key guard (missing / invalid / revoked / expired / wrong scope), Jira error mapping, the ADF builder, redaction, DTO validation, plus one HTTP-level suite against a real SQLite file. Frontend: the stores' state machines, the interceptor, guards and forms. No E2E. No test may reach the network: `apps/api/src/test/block-network.ts` makes an unstubbed `fetch` throw (K2a).

## Out of scope (documented, don't build without asking)

The bonus (B1), OAuth 3LO, orgs/roles/multi-membership, password reset and email verification, multiple Jira sites per user, dynamic required custom fields, user-selectable issue type, sorting by Severity/Status, polling, dark mode, Jira Server/Data Center. The approximate total count ("≈27") is deferred (see the note under P3).
