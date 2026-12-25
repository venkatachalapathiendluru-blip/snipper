#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")"

PORT="${PORT:-3000}"

# Kill existing listener on PORT so reruns are clean
if command -v ss >/dev/null 2>&1; then
  pids=$(ss -ltnp "sport = :$PORT" 2>/dev/null | sed -n 's/.*pid=\([0-9]*\).*/\1/p' | sort -u || true)
  if [ -n "${pids}" ]; then
    echo "Stopping existing process on port $PORT: $pids"
    kill $pids 2>/dev/null || true
    sleep 1
    # force kill if still up
    pids2=$(ss -ltnp "sport = :$PORT" 2>/dev/null | sed -n 's/.*pid=\([0-9]*\).*/\1/p' | sort -u || true)
    if [ -n "${pids2}" ]; then
      kill -9 $pids2 2>/dev/null || true
      sleep 1
    fi
  fi
fi

if [ ! -d node_modules ]; then
  if command -v bun >/dev/null 2>&1 && [ -f bun.lock ]; then
    bun install
  else
    npm install
  fi
fi

if [ ! -f .env ] && [ -f .env.example ]; then
  cp .env.example .env
  echo "Created .env from .env.example (fill in required keys as needed)."
fi

export PORT
exec npm run dev
