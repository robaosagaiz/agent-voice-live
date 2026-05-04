#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

USE_TUNNEL=false
for arg in "$@"; do
  case "$arg" in
    --tunnel) USE_TUNNEL=true ;;
    -h|--help)
      echo "Usage: ./run-agent-voice-live.sh [--tunnel]"
      exit 0
      ;;
    *)
      echo "Unknown argument: $arg" >&2
      exit 2
      ;;
  esac
done

PORT="${PORT:-8788}"
HOST="${HOST:-0.0.0.0}"
export PORT HOST

server_pid=""
tunnel_pid=""

cleanup() {
  if [[ -n "${tunnel_pid}" ]] && kill -0 "$tunnel_pid" 2>/dev/null; then
    kill "$tunnel_pid" 2>/dev/null || true
  fi
  if [[ -n "${server_pid}" ]] && kill -0 "$server_pid" 2>/dev/null; then
    kill "$server_pid" 2>/dev/null || true
  fi
}
trap cleanup EXIT INT TERM

lockfile="node_modules/.package-lock.json"
if [[ ! -d node_modules || ! -f "$lockfile" || package.json -nt "$lockfile" || package-lock.json -nt "$lockfile" ]]; then
  npm install
fi

npm run build

echo "Starting Agent Voice Live on http://localhost:${PORT}"
npm run start &
server_pid="$!"

for _ in {1..60}; do
  if curl -fsS "http://127.0.0.1:${PORT}/health" >/dev/null 2>&1; then
    echo "Health check passed: http://127.0.0.1:${PORT}/health"
    break
  fi
  if ! kill -0 "$server_pid" 2>/dev/null; then
    echo "Server exited before health check passed." >&2
    wait "$server_pid"
    exit 1
  fi
  sleep 1
done

if ! curl -fsS "http://127.0.0.1:${PORT}/health" >/dev/null 2>&1; then
  echo "Health check timed out on port ${PORT}." >&2
  exit 1
fi

if [[ "$USE_TUNNEL" == true ]]; then
  if ! command -v cloudflared >/dev/null 2>&1; then
    echo "cloudflared is not installed; running local only at http://localhost:${PORT}"
  else
    mkdir -p logs
    tunnel_log="logs/cloudflared-agent-$(date +%Y%m%d-%H%M%S).log"
    cloudflared tunnel --url "http://localhost:${PORT}" >"$tunnel_log" 2>&1 &
    tunnel_pid="$!"

    public_url=""
    for _ in {1..30}; do
      public_url="$(grep -Eo 'https://[-a-zA-Z0-9.]+\.trycloudflare\.com' "$tunnel_log" | head -n 1 || true)"
      [[ -n "$public_url" ]] && break
      if ! kill -0 "$tunnel_pid" 2>/dev/null; then
        echo "cloudflared exited early. See $tunnel_log" >&2
        break
      fi
      sleep 1
    done

    if [[ -n "$public_url" ]]; then
      echo "Cloudflare tunnel: $public_url"
    else
      echo "Cloudflare tunnel starting; watch $tunnel_log for the public URL."
    fi
  fi
fi

wait "$server_pid"
