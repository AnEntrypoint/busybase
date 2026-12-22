#!/usr/bin/env bash
set -euo pipefail

binary=$(cd "$(dirname "$1")" && pwd)/$(basename "$1")
port=${2:-54399}
url=http://localhost:$port
work=$(mktemp -d)
export BUSYBASE_HOME=$work/home
cd "$work"

"$binary" serve --port "$port" --dir "$work/data" > server.log 2>&1 &
pid=$!
trap 'kill $pid 2>/dev/null || true' EXIT

for _ in $(seq 1 60); do curl -sf "$url/healthz" >/dev/null && break; sleep 0.5; done
fail() { echo "$1"; cat server.log; exit 1; }
curl -sf "$url/healthz" >/dev/null || fail "The standalone binary does not start outside the repository"
"$binary" insert smoke '{"n":1}' --url "$url" >/dev/null || fail "insert failed"
"$binary" query smoke n=1 --url "$url" --csv | grep -q ',1' || fail "query failed"
curl -sf "$url/studio/" | grep -c adoptUrlToken >/dev/null || fail "The dashboard is not served"
"$binary" test --url "$url" | tail -n 1
echo "Standalone binary works"
