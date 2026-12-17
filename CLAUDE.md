# Business Management Platform (BMP)

ERP for a construction contractor/tendering company, built incrementally per `spec.md`'s 8-phase
roadmap. **All 8 phases are complete and verified**: Foundation, Core Tender Management, BOQ &
Estimation, Procurement, Project Execution, Finance, Reporting & Intelligence, and Production
Readiness. Plans for each phase live in `.claude/plans/` (`phase-1-foundation.md`,
`phase-2-tenders.md`, `phase-3-boq-estimation.md`, `phase-4-procurement.md`,
`phase-5-project-execution.md`, `phase-6-finance.md`, `phase-7-reporting.md`,
`phase-8-production-readiness.md`). Production deployment/environment/backup docs live in `docs/`.

## Stack

Next.js 15 (App Router) + React 19 + TypeScript + TailwindCSS + shadcn/ui + TanStack Query/Table,
Zustand · Express + TypeScript + Prisma + PostgreSQL + Redis + BullMQ · S3-compatible storage
(MinIO in dev) · pnpm + Turborepo monorepo · Docker Compose · GitHub Actions.

## Layout

```
apps/web/         Next.js frontend (App Router, route groups: (auth), (dashboard))
apps/server/      Express API (feature-based modules under src/modules/*)
packages/ui/      Shared shadcn/ui component library (@bmp/ui) — no build step, raw TS source
packages/types/   Shared DTOs + RBAC permission matrix (@bmp/types)
packages/config/  Shared eslint/tsconfig/tailwind presets (@bmp/config)
packages/database/ Prisma schema, migrations, seed (@bmp/database)
```

## Commands

```bash
pnpm dev             # web (:3000) + server (:4000) + BullMQ worker, watch mode
pnpm build / lint / typecheck / test   # across all workspaces via Turborepo
pnpm dev:autologin   # DEV/TEST ONLY: 2nd web instance on 127.0.0.1:3100, auto-signed-in as superadmin (needs API on :4000)
./stage.sh start|stop|status|promote   # stage (pre-prod, real data) on :3200/:4200 — docs/staging.md
pnpm db:migrate      # prisma migrate DEPLOY (uses root .env) — applies existing migrations
pnpm db:migrate:create --name <name>   # authors a new migration as --create-only, then edit its SQL
pnpm db:seed         # idempotent: roles/permissions/sample users from @bmp/types' matrix
docker compose up -d # postgres, redis, minio(+init), mailhog, nginx
```

Seeded users (password: `SEED_USER_PASSWORD` in your local, git-ignored `.env`): `superadmin@bmp.local`, `admin@bmp.local`,
`tender.manager@bmp.local`, `estimator@bmp.local`, `purchase.manager@bmp.local`,
`accounts@bmp.local`, `project.manager@bmp.local`, `viewer@bmp.local`.

## Conventions (follow exactly — every module in this repo does)

**Backend module** (`apps/server/src/modules/<name>/`): `*.repository.ts` (thin Prisma wrapper,
`I<Name>Repository` interface + class), `*.service.ts` (business logic, constructor-injected
repos — plain `new`, no DI container), `*.controller.ts` (thin, `asyncHandler` + `sendSuccess`),
`*.routes.ts` (`authenticateMiddleware` + `requirePermission('resource:action')` + `validate(zod)`
per route, `@openapi` JSDoc for swagger-jsdoc), `*.validation.ts` (Zod), `*.mapper.ts` (entity→DTO,
async when it needs presigned S3 URLs), `*.module.ts` (composition root: wires everything, exports
router + any singleton other modules need — see how `tenders.module.ts` imports
`usersRepository`/`organizationsRepository` etc. from sibling modules to avoid re-instantiating).

**RBAC**: permission keys are `resource:action` strings in `packages/types/src/rbac.ts`
(`ROLE_PERMISSION_MATRIX`). Adding a permission = add the key + assign it to roles there; the seed
script picks it up idempotently — no migration needed. Self-scoped routes (own profile/avatar/
sessions) skip `requirePermission` entirely and check ownership in the service instead.

**Generic infra — reuse, don't fork**: `AttachmentsService` (`modules/attachments/`) is the one file
upload system for every entity (`entityType`/`entityId` columns); it already supports versioned
document slots (`documentType`, `documentGroupId`, `isCurrent`) as used by tender documents.
`AuditService.log(...)` is the one event log for every module — status-history-style views are just
filtered reads of `AuditLog`, not new tables (see `tenders.service.ts#getStatusHistory`).

**Frontend**: TanStack Query hooks in `apps/web/src/hooks/use-*.ts` wrap `apps/web/src/lib/axios.ts`
(auto-refreshes JWT on 401, single in-flight refresh). Pages live under
`apps/web/src/app/(dashboard)/*/page.tsx`; gate UI with `hasPermission(roleName, 'resource:action')`
from `apps/web/src/lib/permissions.ts` (mirrors the same matrix — server is still the real
enforcement point). `packages/ui` components must stay domain-agnostic (no "tender"/"user" strings
in there) so every future module reuses the same DataTable/Form/Tabs/Stepper/MultiSelect/etc.

**Buttons** (one rule set, applied on every page): header actions sit in a single right-aligned
wrapping group — quiet `destructiveOutline` Delete leftmost, `outline` secondary actions, the one
filled primary action rightmost (at most one per header). Filled `destructive` is only for the
confirming button inside a dialog. Full-page forms end in `FormActions` from `@bmp/ui` (sticky
bottom bar: primary first, then Cancel); dialogs put Cancel left of the primary, right-aligned.
Labels are sentence case, verb + noun ("Add expense", "Cancel order" — never a bare "Add"/"Cancel"
for an action that changes data). Icon-only buttons need `aria-label`; `Button` reuses it as the
hover tooltip. Anything that deletes asks first (`AlertDialog` in headers, `confirmAction` in rows).

**Shared look — reuse, don't hand-build** (all in `@bmp/ui` unless noted): every page starts with
`PageHeader` (`title`, `badges`, `description`, `actions`, `back`, children for extra lines) — never
a hand-rolled `<h1>`. Page-level loading is `<PageSkeleton />`. A status is `<StatusBadge status>`
(`apps/web/src/components/status-badge.tsx` — the one status→colour map; add new statuses there) and
any other stored code shown to a person goes through `humanize()`. Money is `formatMoney()` (₹,
lakh/crore grouping, two decimals; `{ whole: true }` drops paise on headline KPI tiles only); counts/
quantities are not money. Charts: `ChartCard` (`@bmp/ui`) for the frame + loading/empty state, and
`CHART_COLORS`/`CHART_AXIS_TICK`/`CHART_TOOLTIP`/`CHART_CURSOR` (`apps/web/src/lib/chart-colors.ts`) plus
`formatMoneyTick` for money axes — no per-file tick/tooltip styles or raw `hsl(var(--…))`. "No value" is
`EMPTY_VALUE`, never a literal dash or a fake 0/0%. "Are you sure?" is
`await confirmAction({...})` (host mounted in the root layout), never `window.confirm`. Dialog
footers carry a `DialogClose` Cancel before the submit button. In-progress labels use the ellipsis
character ("Saving…"), not three dots.

**Money/dates**: tender monetary fields are `Float` in Prisma, not `Decimal` — deliberate, revisit
when Phase 6 (Finance) designs real ledger precision. Numeric form fields are kept as plain strings
in React Hook Form state (converted at submit time) — avoids RHF+zodResolver's 3-generic
input/output typing friction with `.transform()` schemas.

**Testing**: Vitest (not Jest). Unit tests use hand-written fake repositories implementing the
`I<Name>Repository` interface — no mocking framework. Integration tests (`*.integration.spec.ts`)
hit the real Express app via supertest against a real test Postgres (`.env.test`, database
`bmp_test`) — require `docker compose up` + migrations applied to that DB first. Any integration test
that uploads a file needs the `<S3_BUCKET>-test` MinIO bucket (created by `minio-init`, see gotchas).

**Versioned parent+children entities** (`Boq`/`BoqItem`, mirrors `Attachment`): a `groupId` self-
reference where version 1 points at its own id (`groupId = id`), plus `version`/`isCurrent` columns.
"All versions" is always `WHERE groupId = X`; committing a new version marks prior rows not-current
in the same transaction. Nested trees (`BoqItem.parentId`/`children`) are fetched as a flat list
ordered by `sortOrder` and assembled into a tree in the mapper — never a recursive Prisma `include`.
`packages/ui`'s `EditableTreeTable` is the generic component for rendering/editing that shape
(inline-editable cells, row selection, expand/collapse) and is meant to be reused by future
line-item grids (e.g. Purchase Order items), not forked.

**Polymorphic references** (`Payment.entityType`/`entityId` against `Invoice`/`Expense`/
`PurchaseOrder`): same generic-reference convention as `Attachment.entityType`/`entityId` and
`AuditLog.entityType`/`entityId` — an unenforced (no FK) pair of columns rather than three nullable
FK columns or three separate tables. Status fields on the referenced entity (`Invoice.status`,
`Expense.status`) are server-derived by comparing `Σ Payment.amount` for that entity against its
total — never trust a client-sent status, same "recompute on read" rule as BOQ amounts and PO
receiving status.

## Gotchas already solved here (don't rediscover)

- Two environments run on this Mac: **stage** (`~/BMP-Stage` worktree, DB `bmp_stage`, :3200/:4200,
  owns the real `~/BMP-Businesses` and portal profile) holds the user's real data; **dev** (this
  checkout, DB `bmp`, :3000/:4000, `~/BMP-Businesses-dev`) is a disposable copy. Never point dev at
  stage's DB/bucket/folder, and only change stage via `./stage.sh promote`. See `docs/staging.md`.

- Turborepo strips env vars from tasks by default → root `turbo.json` sets `"envMode": "loose"`.
- Don't put `NODE_ENV` in root `.env` — breaks `next build` (needs to self-set `production`).
- `@bmp/types`/`@bmp/ui` are unbuilt raw-TS packages; Next's webpack needs `resolve.extensionAlias`
  (`.js` → also try `.ts`/`.tsx`) — already configured in `apps/web/next.config.mjs`.
- `next/core-web-vitals` (via FlatCompat) clobbers the typescript-eslint parser for every file if
  spread before it — our `packages/config/eslint/nextjs.js` deliberately spreads it *first*.
- Editing `packages/config/tailwind/preset.js` (new color token, etc.) does **not** hot-reload in an
  already-running `next dev` — added a new class using it (e.g. `bg-header`) stays in the DOM but
  resolves to no CSS rule at all (transparent/invisible, no error). `apps/web`'s dev server only
  watches files inside `apps/web` for the Tailwind rebuild trigger; a change in a sibling workspace
  package isn't detected. Restart `next dev` (or the whole `pnpm dev`) after touching the shared
  preset — confirmed by checking `getComputedStyle(el).backgroundColor` in the browser console
  before assuming a Tailwind-driven style change actually landed.
- MinIO's `minio-init` service only creates the dev bucket by default; `docker-compose.yml` now also
  creates `<S3_BUCKET>-test` for integration tests that upload files (BOQ parse, tender documents).
  If a fresh clone's integration tests 500 on upload, re-run `docker compose up -d minio-init`.
- PDF text extraction (`shared/utils/pdf-text.ts#extractPdfText`) shells out to poppler's
  `pdftotext` CLI, not any npm PDF library — `pdf-parse@1.1.4`'s bundled pdf.js build was confirmed
  broken under both `tsx` (production) and vitest, throwing on real PDFs with genuine embedded
  text (three different PDFs, three different internal pdf.js errors), while the identical bytes
  parse fine via plain `node -e require("pdf-parse")` — a loader/bundling incompatibility, not a
  content problem. `pdftotext` sidesteps it entirely since it's a subprocess call, not a Node
  module. Requires `poppler-utils` installed wherever the server/worker actually run: `brew install
  poppler` locally, `apk add poppler-utils` in `apps/server/Dockerfile`'s runner stage (already
  done). If PDF content search / BOQ PDF upload / tender-extraction-from-PDF suddenly all return
  empty text, check `pdftotext` is on `PATH` before suspecting the code.
- Undertaking PDFs are the generated .docx run through LibreOffice (`shared/utils/docx-pdf.ts`
  shells out to `soffice --headless --convert-to pdf`), not a pdfkit redraw like the quotation/RFR
  PDFs — the undertaking's legal text and letterhead live in each business's own
  `templates/undertaking.docx`, so redrawing it in code would fork it from its source. Needs
  LibreOffice wherever the server runs: `brew install --cask libreoffice` locally, `libreoffice-writer`
  plus the font packages in `apps/server/Dockerfile` (without fonts Writer renders boxes instead of
  erroring). Every call passes its own `-env:UserInstallation=` throwaway profile — with the shared
  default one, conversion fails outright while a desktop LibreOffice is open and concurrent requests
  fight over the profile lock. GitHub Actions does **not** install it; the real-conversion
  integration test is `it.skipIf(!HAS_LIBREOFFICE)` and simply skips there.
- Prisma's schema DSL can't express either `CREATE EXTENSION` or an index on an
  `Unsupported("vector(1024)")` column, so it sees the pgvector migration's three
  `*_embeddingVector_hnsw_idx` HNSW indexes as **undeclared drift**. Running plain `prisma migrate
  dev` (not `--create-only`, not `migrate deploy`) therefore hits an interactive prompt offering to
  generate a "corrective" migration — one that would very likely `DROP INDEX` on
  `attachments_embeddingVector_hnsw_idx` / `historical_rates_embeddingVector_hnsw_idx` /
  `items_embeddingVector_hnsw_idx` and silently turn every ANN query back into a full scan. **Cancel
  that prompt** (Ctrl-C / decline); never accept a proposed corrective migration without reading its
  generated SQL first. Use `prisma migrate deploy`, or `migrate dev --create-only` plus hand-written
  SQL, neither of which triggers it.
- pgvector ANN correctness here depends on a **per-database** setting, not just the extension and
  the indexes: `hnsw.iterative_scan = 'strict_order'` (applied by
  `migrations/20260828173000_set_hnsw_iterative_scan`, which uses `current_database()` so it lands
  on whichever DB it's run against). Without it, HNSW hands back only `hnsw.ef_search` (default 40)
  global candidates *before* the query's tenant `WHERE` filter runs, so a tenant whose rows are a
  small slice of the table silently gets fewer results or misses its true best match — no error,
  just "the AI stopped matching things". Any fresh database (new environment, restored backup —
  `ALTER DATABASE ... SET` is not carried by a plain `pg_dump` of table data) needs the migration
  run, and the setting only takes effect on **new** sessions. Verify with `SHOW hnsw.iterative_scan;`
  after reconnecting.
- The Assistant (`modules/assistant/`) turns chat messages into a structured query state and runs it
  as plain business-scoped Prisma reads — **never model-written SQL** (text-to-SQL tools like
  Vanna/Wren/Dataherald were rejected: wrong stack, and a generated query can drop the `businessId`
  predicate or bypass per-kind permissions). Deterministic code owns everything with a closed
  vocabulary — document kind, status, which date, the time phrase (`assistant.dates.ts`, IST default via
  `ASSISTANT_TIMEZONE`, Indian FY), follow-up wording and state merging — because benchmarked against
  `llama3.1:8b`/`qwen3:4b`, small models invent statuses, drop still-valid filters when asked to patch a
  previous query, and one call hung 120s. The LLM only extracts item/party names (schema-constrained via
  Ollama `format`, 15s timeout, heuristic fallback in `assistant.terms.ts`). The client echoes the
  returned `state` on the next message; there is no server session. "Quoted" for a tender = earliest of
  an audit `TENDER_STATUS_CHANGED → SUBMITTED` row and a `QUOTATION` attachment (`quotedAtByTender`); item
  text is matched against **current** BOQ items only (`boq.isCurrent`), like every other BOQ read.
  Tenders live in one business: a superadmin logged into another business correctly sees no matches.
- The SAIL ISP bid fill (`modules/portal-bid/`) drives a Chromium window the **server process** launches
  (`portal/portal-browser.ts`, Playwright `launchPersistentContext`, headed, profile in
  `~/.bmp-portal-browser`). It needs a desktop: from the Docker stack there is no screen, so the buttons
  fail with "Open the portal browser..." there. Chromium comes from `pnpm portal:browser:install`, not
  `pnpm install` — and each `playwright-core` version pins its own Chromium build, so a version bump
  (e.g. Dependabot) breaks the portal buttons until that command is re-run. The `portal:fill`/`portal:action` CLIs are separate processes and still attach over CDP
  (`--cdp`, a Chrome started with `--remote-debugging-port`); they cannot see the server's window.
- Competitor rates (`modules/competitors/`) come from SAIL ISP's **comparative statement**, read out of
  the same server-launched portal window as the bid fill (`portal/comparative-grid.ts`), so the same
  "needs a desktop, not Docker" limit applies. The page is an SAP WebGUI ALV grid in an iframe; cells are
  `td[lsmatrixrowindex][lsmatrixcolindex]` and the grid is **transposed** (one row per field, one column
  per bidder), so values are always read by column — a bidder's cell can be empty. The reader hands the
  parser a plain `string[][]` and refuses a grid smaller than the grid's own `totalRows`/`totalColumns`
  metadata; a statement over ~4000 cells (seen live: 166 of 350+ rows
  loaded) only fetches the rest from SAP when the grid is really scrolled, and the grid has its own
  scrollbar (`scrollTop` does nothing), so the reader sends real mouse-wheel input, falls back to the
  scrollbar arrow button, and requires every cell (`totalRows x totalColumns`) before it returns. A
  failed read saves the page's frames to `~/.bmp-portal-capture/<RFx>/` for diagnosis. The app **never logs in**: a logon form means a 409 telling the user to log in and retry.
  Tender status `PRICE_OPENED` sits between Submitted and Won/Lost: fetching the statement on a Submitted
  tender (tracker's "Price opened" stage, or More → Fetch comparative statement) stores it and moves the
  tender there through `tendersService.changeStatus`; a failed fetch leaves it Submitted. On that first
  read only, a tender where we quoted every item, are not the lowest overall and the basis of
  evaluation is Overall goes straight on to **Lost** (winner = lowest bidder, reason "L4 of 5 at
  price opening"); the owner reopens it (Lost → Price opened) if the order comes to us, and a
  re-read never marks it Lost again. The fetch **never sets Won** — the lowest quote is not always
  who gets the order (MSE price matching) — it only pre-fills the Won form. Only 10-digit tender numbers
  (`isSailRfxNumber`) read from the portal; other tenders can be marked Price opened by hand. "Us" is the
  bid whose quotation reference equals `PortalBid.responseNumber`, else (while no firm is marked yet) the
  bid whose supplier name equals the business name, and from then on any bid of a `Competitor` with
  `isSelf` (also settable by hand on the competitor page). Rank, trend, predicted rate and rate to beat are derived on read, never
  stored; the crown is the lowest overall *quote*, not who was awarded the order.
- MinIO no longer publishes images: `minio/minio` and `minio/mc` on Docker Hub (and quay.io) return
  "pull access denied". Machines that already have them cached keep working, so it only shows on a
  fresh machine. CI and `installer/windows/` use `bitnamilegacy/minio` (frozen, but pullable), which
  creates buckets itself from `MINIO_DEFAULT_BUCKETS`, so there is no `minio-init`. The root
  `docker-compose.yml` still names the old images.
- The server image is Alpine (musl), but `onnxruntime-node` (via `@huggingface/transformers`, the HSN
  classifier) ships glibc-only Linux binaries: a top-level import crashed server and worker at
  startup with `ld-linux-x86-64.so.2: No such file or directory`. `classification.embedder.ts`
  therefore imports it lazily. CI's `docker-build` only builds images, never starts them; run one
  before trusting a Dockerfile change.
- Repeatedly re-running integration tests against the same Redis burns through the login rate
  limiter (`RATE_LIMITS.LOGIN`) and integration tests will start failing with 429s that look like
  real bugs. `docker compose exec redis redis-cli FLUSHALL` before a fresh run if that happens.
- `pnpm --filter @bmp/web dev`, `build`, and `typecheck` all read/write `apps/web/.next` — running
  `build`/`typecheck` while the dev server is up (or running them concurrently via `turbo run`) races
  on that directory and produces bogus `TS6053: File '.next/types/...' not found` errors. Stop the
  dev server (or just run `build` then `typecheck` sequentially, never in the same turbo pipeline)
  before trusting a typecheck failure that only mentions `.next/types`.
- A Radix `<Select value={x}>` only shows its `placeholder` when `value` is `undefined`/`""` —
  seeding it with a sentinel like `"__none__"` that has no matching `<SelectItem>` renders **blank**
  instead (looks broken, no error thrown). Only use the sentinel pattern when you also add a
  `<SelectItem value="__none__">` for it (see the tender-picker selects in `rfqs/new`/
  `purchase-orders/new`); otherwise just bind directly to the empty-string state.
- shadcn `Badge` renders a `<div>` — never nest it inside a `<p>` (invalid HTML → React hydration
  warning). Wrap the label+badge pair in a `<div>` instead.
- `.dockerignore` is **not** `.gitignore` syntax: a bare `node_modules/` only matches a top-level
  path, it does NOT recurse into `packages/*/node_modules` in a monorepo — every pattern needs an
  explicit `**/` prefix (`**/node_modules/`) or nested node_modules dirs get copied into the Docker
  build context and clobber the image's own `pnpm install` output (`prisma generate` failing with
  `MODULE_NOT_FOUND` is the symptom). Also: a Dockerfile's `deps` stage must `COPY` **every**
  workspace member's `package.json` (not just the ones that specific image builds) before `pnpm
  install --frozen-lockfile` — a partial manifest set resolves a different, broken `.pnpm`
  virtual-store layout than the lockfile expects.
- `@bmp/database` (like `@bmp/types`/`@bmp/ui`) is an intentionally unbuilt raw-TS workspace
  package. Production containers must run the server/worker via `tsx` (`apps/server/package.json`'s
  `start`/`worker:start` scripts, and both Dockerfiles' `CMD`), never plain `node dist/index.js` —
  plain `node` can't load the `.ts` files that `import ... from "@bmp/database"` resolves to
  (`Unknown file extension ".ts"`).
- The New Tender page's "extract from document" upload (`tender-extraction.service.ts`) is the
  only part of this app with an LLM dependency — it calls a **local** Ollama instance
  (`OLLAMA_BASE_URL`/`OLLAMA_MODEL`, see `environment-variables.md`), not a hosted API. No key, no
  cost. If Ollama isn't running, the upload returns a clear `ServiceUnavailableError`; every other
  tender-creation path (manual entry, `POST /tenders`) is completely unaffected.
- Ollama **thinking models** (`qwen3:*`, `deepseek-r1:*`, used by AI enrichment) put their entire
  output in a separate `thinking` field and leave `response` **empty** — `generateJson` would then
  always throw "not valid JSON" with no clue why. `ollama.client.ts` always sends `think: false`
  (verified harmless on non-thinking models like `llama3.1`, which ignore it rather than erroring).
- AI enrichment's thresholds are **measured against `bge-m3`, not guessed** — re-measure if you
  change `OLLAMA_EMBED_MODEL`. Its cosine range is compressed and its ranking is not spec-aware:
  "XLPE Cable 4C x16" scores 0.860 against "…x25" (wrong size) but only 0.846 against its own
  paraphrase, 0.843 against "PVC Cable 4C x16" (wrong material), and 0.948 against "…x1.6" (a 10x
  spec difference). qwen3:4b is no better at this — it calls "…x25" the same item even when handed
  that exact pair as a negative example. So a suggested rate requires **all three** of: cosine
  ≥ `AI_MATCH_THRESHOLD` (0.98), identical numeric specs (`sameSpec()`), and a matching unit. Don't
  "helpfully" lower the threshold to catch more matches — the true paraphrase (0.846) and the
  wrong-material trap (0.843) are 0.003 apart and cannot be separated by similarity.
- `docker compose up -d` with no service names starts **everything** in `docker-compose.yml`,
  including the containerized `server`/`web`/`worker`/`nginx` app images — not just the infra
  services (postgres/redis/minio/mailhog). Local day-to-day dev uses `pnpm dev` (tsx/next running
  directly on the host) instead, so running a bare `docker compose up -d` alongside `pnpm dev`
  double-starts the app and both instances race for ports 3000/4000. This also silently breaks the
  Ollama tender-extraction feature: a containerized server can't reach the host's Ollama via
  `localhost` (needs `host.docker.internal`), so it fails with a confusing `SERVICE_UNAVAILABLE`
  even when Ollama is running fine on the host. If you only need infra for `pnpm dev`, run
  `docker compose up -d postgres redis minio minio-init mailhog` instead.
- Adding new `PERMISSION_KEYS`/`ROLE_PERMISSION_MATRIX` entries (e.g. Bills' `bills:create`/
  `bills:read`) requires `pnpm db:seed` on **every existing environment** (dev, staging, prod)
  before non-SUPER_ADMIN roles can actually use the new permission — the seed script is
  idempotent but does not run itself, so a key that only exists in `packages/types/src/rbac.ts`
  is invisible to the database until someone re-runs it. SUPER_ADMIN is unaffected (seeded with a
  wildcard permission, not the matrix), but the sidebar's client-side `hasPermission` check reads
  the static matrix while the server's `requirePermission` middleware reads the DB-backed
  `RolePermission` rows — until the seed runs, the two can disagree: a role sees the nav link but
  the route 403s, which looks like a broken feature rather than an unseeded environment.
- Prisma 7: the connection URL lives in `packages/database/prisma.config.ts` (not `schema.prisma`),
  Prisma no longer loads `.env` itself (the root `db:*` scripts wrap it in `dotenv -e .env`), and
  `PrismaClient` talks to Postgres through `@prisma/adapter-pg` — so any new `new PrismaClient(...)`
  needs `{ adapter: new PrismaPg({ connectionString }) }`. The generated client imports
  `@prisma/client-runtime-utils`, kept as a direct dependency of `@bmp/database` because pnpm doesn't
  hoist it. Unique-violation (P2002) errors carry the constraint name, not `meta.target` —
  `errorHandler.middleware.ts#uniqueViolationTarget` reads both.
- `packages/database/generated/client` (gitignored, `prisma generate` output) can go stale after a
  new model is added to `schema.prisma` and migrated — the DB table exists, `schema.prisma` has the
  model, but the generated client's `PrismaClient` instance simply has no delegate for it
  (`prisma.bill` was `undefined`, e.g.). Every route on that model then 500s with a generic
  "An unexpected error occurred" (`TypeError: Cannot read properties of undefined (reading
  'create')` in the actual stack — server logs go to the `pnpm dev` terminal's stdout, not a file,
  so reproduce via a standalone `tsx` script importing the `*.module.ts` singleton to see it). Fix:
  `pnpm db:generate`; `tsx watch` picks up the new generated files and auto-restarts the server on
  its own. Happened after the Bills feature (Phase 6+) shipped — always re-run `pnpm db:generate`
  after pulling/adding new Prisma models, don't assume `prisma migrate dev` alone regenerated it.
- Docxtemplater's `paragraphLoop: true` (`document-generation.service.ts#fillDocxTemplate`) only
  expands `{{#tag}}...{{/tag}}` into one-repeated-paragraph-per-item when the opening and closing
  tags are each the **sole content of their own paragraph**. Put both tags (and the value, e.g.
  `{{#tag}}{{.}}{{/tag}}`) inside one shared paragraph/run instead, and it silently does an *inline*
  loop — concatenating every array item into one run with **no separator at all**. Shipped once in
  the `rfr.docx` template's pinned-notes section this way; two real values rendered as one glued,
  unreadable string in the generated Word document, and a test asserting `toContain(itemA)` +
  `toContain(itemB)` still passed on the broken output (both substrings really are present — just
  joined). If a template edit needs one paragraph per array item, put `{{#tag}}` alone in its own
  paragraph, the per-item content in the next paragraph, `{{/tag}}` alone in a final paragraph — and
  test for *separation* (e.g. a literal joined-substring must NOT appear), not just presence.
- `mammoth.extractRawText` puts every table **cell** on its own line, destroying row boundaries —
  a real "TnC" Word tender came out as 60-odd orphan lines with no way to tell which description
  belonged to which quantity. `tender-extraction.parser.ts#extractDocxText` therefore goes through
  `convertToHtml` and rebuilds each `<tr>` onto one line with a **tab** between cells
  (`TABLE_CELL_SEPARATOR`), matching the one-row-per-line shape `pdftotext -layout` already gives
  the PDF path, so one downstream parser handles both. Two traps there: convert `<td>`s **before**
  turning `</p>` into newlines (a `<p>` inside a cell otherwise splits the row again), and pass
  `convertImage` — mammoth's default inlines every picture as a base64 data URI, which turned a
  410 KB document into megabytes of prompt noise. Downstream, never `.trim()` a table line before
  splitting it: a leading empty cell is significant, and trimming eats the leading tabs and shifts
  every column left relative to the header row.
- exceljs expands a data-validation's `sqref` into one property per cell **address**. Supplier
  quotation workbooks apply list/decimal validations to whole columns (`sqref="A2:A1048576"`, 21 of
  them in a real file ≈ 22M properties), so `workbook.xlsx.load()` dies with `RangeError: Too many
  properties to enumerate` before any sheet is readable — every xlsx path (BOQ upload, tender
  extraction) 500s on the file. Nothing here reads validations, so load through
  `shared/utils/xlsx.ts#loadWorkbook`, which passes `ignoreNodes: ["dataValidations"]`. That file
  also owns `pickDataWorksheet`: `worksheets[0]` is **not** the data sheet in those workbooks (eight
  hidden/veryHidden template sheets plus a one-column "Instructions" sheet come first), so it takes
  the first *visible* sheet with >= 2 header cells and >= 2 rows — identity for an ordinary
  single-sheet BOQ.
- A git worktree (`git worktree add`) does **not** carry gitignored files like `.env`/`.env.test`
  from the main checkout — a fresh worktree's `apps/server` test run fails almost every file at
  collection time with `Invalid environment configuration: DATABASE_URL: Required...` (etc.) until
  you copy `.env`/`.env.test` into the new worktree root yourself. Separately, running
  `pnpm --filter @bmp/server test` directly (instead of the root `pnpm test`) skips the root
  `dotenv -e .env.test --` wrapping entirely and hits the same error even with the files present —
  use `pnpm exec dotenv -e .env.test -- pnpm exec turbo run test --filter=@bmp/server` (or scope
  further with `pnpm --filter @bmp/server exec vitest run <file>`) to match what the real `pnpm test`
  script does.

## graphify

This project has a knowledge graph at graphify-out/ with god nodes, community structure, and cross-file relationships.

Rules:
- For codebase questions, first run `graphify query "<question>"` when graphify-out/graph.json exists. Use `graphify path "<A>" "<B>"` for relationships and `graphify explain "<concept>"` for focused concepts. These return a scoped subgraph, usually much smaller than GRAPH_REPORT.md or raw grep output.
- If graphify-out/wiki/index.md exists, use it for broad navigation instead of raw source browsing.
- Read graphify-out/GRAPH_REPORT.md only for broad architecture review or when query/path/explain do not surface enough context.
- After modifying code, run `graphify update .` to keep the graph current (AST-only, no API cost).
