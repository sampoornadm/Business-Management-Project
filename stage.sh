#!/usr/bin/env bash
# Stage (pre-prod) environment beside `pnpm dev` on the same Mac. See docs/staging.md.
#
#   ./stage.sh setup     one-time: worktree + .env + copy dev DB/files/bucket into stage + build
#   ./stage.sh start     run stage web (:3200) + API (:4200) + worker in the background
#   ./stage.sh stop
#   ./stage.sh status
#   ./stage.sh promote   back up stage DB, merge main into stage, migrate, seed, rebuild, restart
#   ./stage.sh autostart [on|off]   start stage (and Docker) at login via launchd
#
# Stage shares dev's Docker containers (postgres/redis/minio/mailhog) but nothing inside them:
# own database, own Redis db index, own bucket, own business folder, own refresh cookie.
# Overrides: STAGE_DIR, STAGE_WEB_PORT, STAGE_API_PORT, STAGE_DB, STAGE_REDIS_DB.
set -euo pipefail
DEV_DIR="$(cd "$(dirname "$0")" && pwd)"
STAGE_DIR="${STAGE_DIR:-$HOME/BMP-Stage}"
WEB_PORT="${STAGE_WEB_PORT:-3200}"
API_PORT="${STAGE_API_PORT:-4200}"
DB="${STAGE_DB:-bmp_stage}"
REDIS_DB="${STAGE_REDIS_DB:-1}"
BACKUP_DIR="$HOME/BMP-Backups"
RUN_DIR="$STAGE_DIR/.stage"

env_get() { grep -E "^$1=" "$2" | tail -1 | cut -d= -f2-; }
env_set() { # key value file — replace the line if present, else append
  local tmp; tmp="$(mktemp)"
  grep -vE "^$1=" "$3" > "$tmp" || true
  printf '%s=%s\n' "$1" "$2" >> "$tmp"
  mv "$tmp" "$3"
}
pg() { (cd "$DEV_DIR" && docker compose exec -T postgres "$@"); }
in_stage() { (cd "$STAGE_DIR" && node_modules/.bin/dotenv -e .env -- "$@"); }

build() {
  in_stage pnpm --filter @bmp/database generate
  in_stage pnpm --filter @bmp/web build
}

setup() {
  [ -d "$STAGE_DIR" ] && { echo "$STAGE_DIR already exists; setup is one-time."; exit 1; }
  local pg_user bucket root
  pg_user="$(env_get POSTGRES_USER "$DEV_DIR/.env")"
  bucket="$(env_get S3_BUCKET "$DEV_DIR/.env")"
  root="$(env_get BUSINESSES_ROOT_DIR "$DEV_DIR/.env")"; root="${root/#\~/$HOME}"

  git -C "$DEV_DIR" worktree add "$STAGE_DIR" -b stage main

  # Stage .env = dev .env with its own ports, data stores and secrets.
  cp "$DEV_DIR/.env" "$STAGE_DIR/.env"
  local e="$STAGE_DIR/.env"
  env_set SERVER_PORT "$API_PORT" "$e"
  env_set WEB_PORT "$WEB_PORT" "$e"
  env_set API_PROXY_URL "http://localhost:$API_PORT" "$e"
  env_set WEB_APP_URL "http://localhost:$WEB_PORT" "$e"
  env_set CORS_ORIGIN "http://localhost:$WEB_PORT" "$e"
  env_set DATABASE_URL "$(env_get DATABASE_URL "$e" | sed -E "s#/[^/?]+(\?|$)#/$DB\1#")" "$e"
  env_set REDIS_URL "$(env_get REDIS_URL "$e" | sed -E 's#/[0-9]+$##')/$REDIS_DB" "$e"
  env_set S3_BUCKET "$bucket-stage" "$e"
  env_set REFRESH_TOKEN_COOKIE_NAME bmpStageRefresh "$e"
  env_set ACCESS_TOKEN_SECRET "$(openssl rand -hex 32)" "$e"
  env_set BUSINESSES_ROOT_DIR "$root" "$e"          # stage owns the real folder
  env_set PORTAL_BROWSER_DIR "$HOME/.bmp-portal-browser" "$e"  # and the logged-in portal profile

  # Database: pg_dump is a consistent snapshot, so dev can keep running.
  pg createdb -U "$pg_user" "$DB"
  pg sh -c "pg_dump -U '$pg_user' --no-owner '$(env_get POSTGRES_DB "$DEV_DIR/.env")' | psql -q -v ON_ERROR_STOP=1 -U '$pg_user' '$DB'"
  # Not carried by pg_dump (CLAUDE.md gotcha): without it pgvector search silently misses matches.
  pg psql -U "$pg_user" -c "ALTER DATABASE \"$DB\" SET hnsw.iterative_scan = 'strict_order'"

  # Files: copy the bucket for stage; dev gets its own copy of the business folder.
  (cd "$DEV_DIR" && docker compose run --rm --no-deps --entrypoint sh \
    -e MU="$(env_get MINIO_ROOT_USER "$DEV_DIR/.env")" -e MP="$(env_get MINIO_ROOT_PASSWORD "$DEV_DIR/.env")" minio-init -c \
    "mc alias set local http://minio:9000 \"\$MU\" \"\$MP\" >/dev/null &&
     mc mb --ignore-existing local/$bucket-stage && mc anonymous set none local/$bucket-stage &&
     mc mirror --quiet local/$bucket local/$bucket-stage")
  mkdir -p "$root-dev" && rsync -a "$root/" "$root-dev/"

  (cd "$STAGE_DIR" && pnpm install --frozen-lockfile)
  build
  echo "Stage ready. Point dev at its copies in $DEV_DIR/.env:"
  echo "  BUSINESSES_ROOT_DIR=$root-dev"
  echo "  PORTAL_BROWSER_DIR=$HOME/.bmp-portal-browser-dev"
  echo "Then: ./stage.sh start"
}

start_one() { # name command...
  local name="$1"; shift
  if [ -f "$RUN_DIR/$name.pid" ] && kill -0 "$(cat "$RUN_DIR/$name.pid")" 2>/dev/null; then
    echo "$name already running"; return
  fi
  # Redirect the whole subshell (and exec) so nothing keeps the caller's stdout open.
  (cd "$STAGE_DIR" && exec nohup node_modules/.bin/dotenv -e .env -- "$@") \
    >> "$RUN_DIR/$name.log" 2>&1 < /dev/null &
  echo $! > "$RUN_DIR/$name.pid"
}

wait_for_postgres() { # after login Docker Desktop may not be up yet; containers restart with it
  local i
  for i in $(seq 60); do
    pg pg_isready -q 2>/dev/null && return
    [ "$i" = 1 ] && { docker info >/dev/null 2>&1 || open -ga Docker; echo "waiting for postgres…"; }
    sleep 5
  done
  echo "postgres not ready after 5 minutes"; exit 1
}

start() {
  mkdir -p "$RUN_DIR"
  wait_for_postgres
  start_one server pnpm --filter @bmp/server exec tsx src/index.ts
  start_one worker pnpm --filter @bmp/server exec tsx src/worker.ts
  start_one web pnpm --filter @bmp/web exec next start --port "$WEB_PORT"
  echo "Stage: http://localhost:$WEB_PORT  (logs: $RUN_DIR/*.log)"
}

kill_tree() { local c; for c in $(pgrep -P "$1"); do kill_tree "$c"; done; kill "$1" 2>/dev/null || true; }

stop() {
  local f
  for f in "$RUN_DIR"/*.pid; do
    [ -f "$f" ] || continue
    kill_tree "$(cat "$f")"; rm -f "$f"; echo "stopped $(basename "$f" .pid)"
  done
}

status() {
  local f
  for f in "$RUN_DIR"/*.pid; do
    [ -f "$f" ] || { echo "stage not running"; return; }
    if kill -0 "$(cat "$f")" 2>/dev/null; then echo "$(basename "$f" .pid): running"; else echo "$(basename "$f" .pid): dead (see log)"; fi
  done
}

promote() {
  local pg_user stamp
  pg_user="$(env_get POSTGRES_USER "$STAGE_DIR/.env")"
  stamp="$(date +%Y%m%d-%H%M%S)"
  mkdir -p "$BACKUP_DIR"
  pg pg_dump -U "$pg_user" -Fc "$DB" > "$BACKUP_DIR/$DB-$stamp.dump"
  echo "Backup: $BACKUP_DIR/$DB-$stamp.dump"
  git -C "$STAGE_DIR" merge --no-edit main
  (cd "$STAGE_DIR" && pnpm install --frozen-lockfile)
  stop
  in_stage pnpm --filter @bmp/database migrate:deploy
  in_stage pnpm --filter @bmp/database seed
  build
  start
}

PLIST="$HOME/Library/LaunchAgents/local.bmp.stage.plist"

autostart() { # on|off — launchd login item that runs `start` (and so opens Docker) at login
  launchctl bootout "gui/$(id -u)" "$PLIST" 2>/dev/null || true
  if [ "${1:-on}" = off ]; then rm -f "$PLIST"; echo "autostart off"; return; fi
  mkdir -p "$RUN_DIR"
  # launchd's PATH lacks Homebrew/Docker; the server also needs it for soffice/pdftotext.
  # AbandonProcessGroup: `start` exits after backgrounding, launchd must not kill its children.
  cat > "$PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>local.bmp.stage</string>
  <key>ProgramArguments</key><array><string>$DEV_DIR/stage.sh</string><string>start</string></array>
  <key>EnvironmentVariables</key><dict><key>PATH</key><string>/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin</string></dict>
  <key>RunAtLoad</key><true/>
  <key>AbandonProcessGroup</key><true/>
  <key>StandardOutPath</key><string>$RUN_DIR/autostart.log</string>
  <key>StandardErrorPath</key><string>$RUN_DIR/autostart.log</string>
</dict></plist>
EOF
  plutil -lint -s "$PLIST"
  launchctl bootstrap "gui/$(id -u)" "$PLIST"
  echo "autostart on: $PLIST (log: $RUN_DIR/autostart.log)"
}

case "${1:-}" in
  setup|start|stop|status|promote) "$1" ;;
  autostart) autostart "${2:-on}" ;;
  *) sed -n '2,13p' "$0"; exit 1 ;;
esac
