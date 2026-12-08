# Stage (pre-prod) + dev side by side on one Mac

## Context
User develops on `pnpm dev` (main checkout, ports 3000/4000) against the same DB/files they use for
real work, so every change risks the working model. Want: a stable **stage** holding all real data,
and **dev** as a separate copy (own DB, own files) for development. Demo env later = same recipe,
not built now.

## Shape
| | Dev (unchanged checkout) | Stage (new) |
|---|---|---|
| Code | `~/Business Management Project` (main, edits live) | git worktree `~/BMP-Stage` on branch `stage`, prod build (`next build`/`next start`, server via tsx no watch) |
| Ports | web 3000, API 4000 | web 3200, API 4200 (3100 = autologin) |
| Postgres | DB `bmp` (becomes the dev copy) | DB `bmp_stage` (copy of today's `bmp`) — same container |
| Redis | `redis://localhost:6379/0` | `redis://localhost:6379/1` (separate BullMQ queues + rate limits) |
| MinIO | bucket `bmp-attachments` | bucket `bmp-attachments-stage` (mirrored copy) |
| Business folders | `~/BMP-Businesses-dev` (rsync copy) | `~/BMP-Businesses` (real, where user drops files) |
| Portal browser profile | `~/.bmp-portal-browser-dev` | `~/.bmp-portal-browser` (keeps SAIL login) |
| Refresh cookie | `refreshToken` | `bmpStageRefresh` (cookies are shared across ports on same host) |
| Secrets | existing | new `ACCESS_TOKEN_SECRET` |

Docker infra (postgres/redis/minio/mailhog) and Ollama stay shared — one container set.

## Changes
1. **Code (1 small edit)** — `apps/web/next.config.mjs` rewrites hardcode `localhost:4000` and
   `localhost:9000`. Read `API_PROXY_URL` (default `http://localhost:4000`) and `S3_ENDPOINT`
   instead, so stage web proxies to 4200. Everything else is already env-driven
   (`apps/server/src/config/env.ts`: ports, DB, Redis, bucket, `BUSINESSES_ROOT_DIR`,
   `PORTAL_BROWSER_DIR`, cookie name).
2. **Dev `.env`** — point `BUSINESSES_ROOT_DIR` at `~/BMP-Businesses-dev`, add
   `PORTAL_BROWSER_DIR=~/.bmp-portal-browser-dev`. (Stops dev's watcher double-ingesting real drops.)
3. **`stage.sh`** (repo root, ~40 lines) with subcommands:
   - `setup` (one-time): `git worktree add ~/BMP-Stage -b stage`, write its `.env` from dev's with
     overrides above, `pnpm install`, `pg_dump bmp | psql bmp_stage` inside the postgres container,
     `ALTER DATABASE bmp_stage SET hnsw.iterative_scan='strict_order'` (not carried by dump — see
     CLAUDE.md gotcha), `mc mirror` bucket, `rsync` business folder to `-dev`, `pnpm db:generate`, build.
   - `start` / `stop`: run stage web + server + worker in background, logs to `~/BMP-Stage/logs/`, pid files.
   - `promote`: backup `bmp_stage` (pg_dump to `~/BMP-Backups/`), `git -C ~/BMP-Stage merge main`,
     `pnpm install`, `pnpm db:migrate`, `pnpm db:seed` (picks up new permissions), build, restart.
4. **Docs** — `docs/staging.md` (ports table, promote flow, demo = same setup with `.env.demo`),
   one line in CLAUDE.md Commands + Gotchas.

## Run order (one-time)
Stop `pnpm dev` briefly during data copy (consistent snapshot) → `./stage.sh setup` → `./stage.sh start`
→ restart `pnpm dev`.

## Verification
- `psql` row counts match between `bmp` and `bmp_stage` (tenders, attachments, boq_items).
- `SHOW hnsw.iterative_scan;` on `bmp_stage` = `strict_order`.
- `mc ls` object count equal across buckets.
- Stage: log in at :3200, open a tender, download an attachment (proves bucket+rewrite), login on
  :3000 in same browser doesn't log stage out (cookie split).
- Dev: create a test tender on :3000, confirm absent on :3200.
- `pnpm typecheck` after next.config edit.

## Not doing now
Demo env (re-run setup with demo name/ports later), launchd auto-start on boot (add if user wants
stage up after reboot without running `./stage.sh start`), separate Docker infra per env.
