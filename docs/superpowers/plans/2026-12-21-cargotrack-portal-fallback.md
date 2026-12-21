# CargoTrack Portal Fallback Implementation Plan

> **For agentic workers:** Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add an isolated, read-only HTTP fallback adapter for the internal CargoTrack ASP portal, disabled by default and never wired to primary sync/routes.

**Architecture:** New `backend/src/integrations/cargotrack-portal/` module with config, Zod types, HTML parser, sanitized logger and native-fetch client. Existing `cargotrack-client.ts` and all routes/services stay untouched. TDD with synthetic HTML fixtures only.

**Tech Stack:** Node 22 native `fetch`, TypeScript 5.x, Express 4 backend workspace, Zod, Vitest.

**Spec:** User task 2026-12-21 (fallback CargoTrack portal read-only + contingency).

## Global Constraints

- Node 22 + TypeScript 5.x strict; native `fetch` only. Zero Puppeteer/Playwright/Chromium/browser automation.
- Read-only: only `POST /appl2.0/agent/whs.asp` and `GET /appl2.0/agent/whs_detail.asp?id=...`.
- Default flag `CARGOTRACK_PORTAL_FALLBACK_ENABLED=false`; disabled must make zero network calls.
- Never hardcode, log, or version real cookies/credentials, HARs, or real HTML with PII.
- Timeout 15s; concurrency 1; minimum 1.5s spacing; max 3 attempts with exponential backoff only for 429/502/503/504.
- 401/403 => `CARGOTRACK_PORTAL_SESSION_EXPIRED`; persistent 429 => `CARGOTRACK_PORTAL_RATE_LIMITED`; missing expected HTML structure => `CARGOTRACK_PORTAL_PARSE_ERROR`.
- Do not modify `backend/src/integrations/cargotrack-client.ts`, sync services, routes, or frontend.
- Branch `feat/cargotrack-portal-fallback`. Tests use synthetic, unreal fixtures only.

## Review Focus

- Real HTML drift: missing headers/labels must error `CARGOTRACK_PORTAL_PARSE_ERROR`, never guess values.
- Cookie/session leak: logs, HAR analyzer output, and errors must never contain `Cookie`, `Authorization`, `Set-Cookie`, CSRF tokens, or full HTML bodies.
- Concurrency/timing: concurrent calls must serialize and honor >=1.5s spacing; retries must not stack beyond 3 attempts.
- Redirects: native fetch must not follow redirects silently to unexpected hosts/auth flows; treat non-OK safely.
- Flag/config failures: disabled or missing cookie must not touch the network.

---

### Task 1: Config, types, logger, parser and client

**Files:**
- Create: `backend/src/integrations/cargotrack-portal/{config.ts,types.ts,logger.ts,parser.ts,client.ts,index.ts}`
- Test: `backend/tests/cargotrack-portal.test.ts`
- Fixtures: `backend/tests/fixtures/cargotrack-portal/{warehouse-list.html,warehouse-detail.html,malformed.html}`

- [ ] Write failing Vitest tests with synthetic fixtures covering list/detail/events/pagination, disabled no fetch, missing cookie no fetch, 401/403, 429/503 retries, timeout, parse error, concurrency/spacing, log redaction.
- [ ] Implement Zod config (`CARGOTRACK_PORTAL_FALLBACK_ENABLED`, `CARGOTRACK_PORTAL_BASE_URL`, `CARGOTRACK_PORTAL_COOKIE`), normalized schemas/result union, sanitized logger, dependency-free HTML table/label parser, and read-only client.
- [ ] Run `npm --workspace backend test -- --run tests/cargotrack-portal.test.ts` and `npm --workspace backend run typecheck`; expect PASS.
- [ ] Commit.

### Task 2: HAR analyzer

**Files:**
- Create: `scripts/analyze-cargotrack-har.mjs`
- Test: add synthetic HAR test to `backend/tests/cargotrack-portal.test.ts` (or separate `cargotrack-har.test.ts`)

- [ ] Write failing test: filters static assets, lists HTML/POST/GET, redacts `Authorization`/`Cookie`/`Set-Cookie`/`X-CSRF-Token`, generates TS/Python template, never copies raw cookies.
- [ ] Implement CLI accepting HAR path, plus exported analyzer helper for tests.
- [ ] Run targeted tests; expect PASS.
- [ ] Commit.

### Task 3: Env/compose/gitignore and documentation

**Files:**
- Modify: `.env.example`, `deploy/coolify/.env.example`, `docker-compose.yml`, `deploy/coolify/docker-compose.yml`, `.gitignore`
- Create: `docs/manuales/cargotrack-portal-fallback.md`
- Test: extend `backend/tests/cargotrack-portal.test.ts` for env template defaults/no secrets and gitignore patterns.

- [ ] Add failing assertions for the three env vars, compose mappings, empty cookie, flag false, and ignore patterns `*.har`, `cookies.json`, `*.cookie`, `storage-state.json`, `har/`, `dumps/`, `*.dump.html`.
- [ ] Update env templates/compose files and `.gitignore`.
- [ ] Write contingency manual: HAR export, manual cookie acquisition, env vars, safe local test, limitations, contingency/rollback, cookie rotation; no secrets.
- [ ] Run targeted tests; expect PASS.
- [ ] Commit.

### Task 4: Verification and review

- [ ] Run backend full suite with `TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55432/paqueteria_erp_test`, `npm --workspace backend run typecheck`, `npm --workspace backend run build`, `node scripts/check-safe-tracked.mjs`.
- [ ] Confirm `cargotrack-client.ts` and frontend untouched; fresh review/fix; merge to `main`, push; deploy only if agreed/needed.
