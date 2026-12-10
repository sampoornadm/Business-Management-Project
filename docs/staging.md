# Stage (pre-prod) beside dev

Stage is the stable copy you work in every day; dev (`pnpm dev`) is where code changes. Both run on
one Mac and share the Docker containers (postgres/redis/minio/mailhog) and Ollama, but no data.

|                   | Dev                                   | Stage                                |
|-------------------|---------------------------------------|--------------------------------------|
| Code              | this checkout, watch mode             | git worktree `~/BMP-Stage` (branch `stage`), production build |
| URL               | http://localhost:3000 (API :4000)     | http://localhost:3200 (API :4200)    |
| Database          | `bmp`                                 | `bmp_stage`                          |
| Redis             | db 0                                  | db 1 (own queues + rate limits)      |
| Files bucket      | `bmp-attachments`                     | `bmp-attachments-stage`              |
| Business folder   | `~/BMP-Businesses-dev`                | `~/BMP-Businesses` (the real one)    |
| Portal profile    | `~/.bmp-portal-browser-dev`           | `~/.bmp-portal-browser`              |
| Login cookie      | `refreshToken`                        | `bmpStageRefresh`                    |

Stage's settings live in `~/BMP-Stage/.env` (dev's `.env` plus the overrides `stage.sh setup` wrote).
Over the LAN, stage is `http://<this Mac's IP>:3200`.

## Commands (run from the dev checkout)

```bash
./stage.sh start     # after a reboot, or after stop
./stage.sh stop
./stage.sh status    # logs: ~/BMP-Stage/.stage/{server,worker,web}.log
./stage.sh promote   # ship what's on main to stage
./stage.sh autostart # start stage at login (off: ./stage.sh autostart off)
```

`promote` backs up `bmp_stage` to `~/BMP-Backups/bmp_stage-<time>.dump` first, then merges `main`
into the `stage` branch, installs, runs migrations and the seed (new permissions), rebuilds and
restarts. Only committed work on `main` reaches stage. To roll back data:
`docker compose exec -T postgres pg_restore -U bmp -d bmp_stage --clean < ~/BMP-Backups/<file>.dump`.

## Notes

- `setup` is one-time and already done. It copied dev's database, bucket and business folder
  (dev keeps running during the copy: `pg_dump` is a consistent snapshot) and set
  `hnsw.iterative_scan` on `bmp_stage`, which `pg_dump` does not carry (see CLAUDE.md).
- Dev's data is now a separate copy: what you create on :3000 never shows on :3200, and the
  other way round. Drop real tender files in `~/BMP-Businesses`; stage's worker picks them up.
- `./stage.sh autostart` installs a launchd login item (`~/Library/LaunchAgents/local.bmp.stage.plist`)
  that runs `start` at login. `start` opens Docker Desktop if it is not running and waits up to
  5 minutes for postgres. The login item points at this checkout's `stage.sh`, so re-run
  `autostart` if the repo moves. Without it, run `./stage.sh start` after a reboot.
- `promote` re-runs the seed, which resets the seeded sample users' roles (`*@bmp.local`) to their
  defaults. Real users are untouched.

## Demo environment (later)

Same recipe with its own names: `STAGE_DIR=~/BMP-Demo STAGE_WEB_PORT=3300 STAGE_API_PORT=4300
STAGE_DB=bmp_demo STAGE_REDIS_DB=2 ./stage.sh setup` — but setup copies dev's data and uses a
branch called `stage` and a `-stage` bucket, so it needs those three made configurable first.
