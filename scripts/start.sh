#!/usr/bin/env bash
# Starts Clean IQ inside the container: updates the database tables, then runs the API server (inside the
# container only, port 4000) and the web dashboard (the public address, port $PORT). If either stops, both stop.
set -euo pipefail

# On Render, the public address is given to us; elsewhere set WEB_ORIGIN yourself.
export WEB_ORIGIN="${WEB_ORIGIN:-${RENDER_EXTERNAL_URL:-http://localhost:3000}}"
WEB_PORT="${PORT:-3000}"

# ENCRYPTION_KEY must be 32 bytes in base64. If the host generated some other random text, turn it into one.
export ENCRYPTION_KEY="$(node -e '
  const k = process.env.ENCRYPTION_KEY || "";
  const ok = Buffer.from(k, "base64").length === 32;
  process.stdout.write(ok ? k : require("crypto").createHash("sha256").update(k).digest("base64"));
')"

cd /app/apps/api
echo "Updating database tables…"
node_modules/.bin/prisma migrate deploy

PORT=4000 node --max-old-space-size=256 dist/main.js &
API_PID=$!

cd /app/apps/web/.next/standalone/apps/web
PORT="$WEB_PORT" HOSTNAME=0.0.0.0 node --max-old-space-size=160 server.js &
WEB_PID=$!

trap 'kill $API_PID $WEB_PID 2>/dev/null || true' TERM INT
wait -n $API_PID $WEB_PID
kill $API_PID $WEB_PID 2>/dev/null || true
exit 1
