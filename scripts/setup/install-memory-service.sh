#!/usr/bin/env bash
# plan: plans/ms-261117-bootstrap-memory-service/plan.md (Phase 2, approved: APPROVE: build ms-261117-bootstrap-memory-service)
# routing-override: skipped — user approved direct build of plan ms-261117-bootstrap-memory-service (APPROVE: build ms-261117-bootstrap-memory-service)
# living-docs-exempt — machine setup script; the behaviour is described in docs/features/memory/memory-core/feature.md.
set -euo pipefail

# Sets up the shared memory service (mg-memory, the tier-0 markdown memory) on this machine. Safe to run again.
#
#   install-memory-service.sh [--check] [--pull-model]
#
#   --check        change nothing; report what is present and what is missing
#   --pull-model   run "ollama pull" for the embedding model when it is missing (about 1.2 GB for bge-m3)
#
# Exit codes: 0 done (warnings allowed), 1 a requirement is missing (Node 22.16 or newer, git), 2 the service did not answer in time
# or another program holds its port.
#
# Without Ollama or the model the service still runs on keyword search alone. Installing Ollama and downloading the model is
# the machine owner's decision, so by default this script only says how.
#
# Environment (all optional): MG_MEMORY_HTTP_PORT (43818), MG_MEMORY_EMBED_MODEL (bge-m3), NODE_BIN (node),
# MG_MEMORY_HEALTH_WAIT (seconds to wait for the service, 60), MG_MEMORY_INSTALLER (the launchd installer, for tests).

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(dirname "$(dirname "${SCRIPT_DIR}")")"
PORT="${MG_MEMORY_HTTP_PORT:-43818}"
MODEL="${MG_MEMORY_EMBED_MODEL:-bge-m3}"
NODE_BIN="${NODE_BIN:-node}"
WAIT_SECONDS="${MG_MEMORY_HEALTH_WAIT:-60}"
INSTALLER="${MG_MEMORY_INSTALLER:-${ROOT_DIR}/scripts/mcp/install-memory-mcp-launchd.sh}"
PLIST="${HOME}/Library/LaunchAgents/com.memorygrid.memory-mcp-http.plist"

CHECK=0
PULL=0
for arg in "$@"; do
  case "${arg}" in
    --check) CHECK=1 ;;
    --pull-model) PULL=1 ;;
    -h | --help)
      sed -n '6,19p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'
      exit 0
      ;;
    *)
      echo "usage: $0 [--check] [--pull-model]" >&2
      exit 64
      ;;
  esac
done

say() { echo "[memory-service] $1"; }
warn() { echo "[memory-service] WARN: $1"; }
fail() { echo "[memory-service] ERROR: $1" >&2; exit 1; }

# "none" nothing answers, "other" something answers that is not mg-memory, otherwise the index state (building, refreshing, ready).
service_state() {
  local body
  body="$(curl -s -m 2 "http://127.0.0.1:${PORT}/health" 2>/dev/null || true)"
  [[ -z "${body}" ]] && { echo none; return 0; }
  printf '%s' "${body}" | "${NODE_BIN}" -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{const j=JSON.parse(s);console.log(j.name==="mg-memory"?(j.index||"up"):"other")}catch{console.log("other")}})' 2>/dev/null || echo other
}

# 1. Requirements that make the service impossible, not just worse.
# plan-exempt — plans/ms-261201-engine-public-ready/plan.md (Phase 3, E1): the number is the one in scripts/memory-core/node-min.mjs (node-min.test.mjs keeps them equal).
MIN_NODE="22.16.0"
node_version="$("${NODE_BIN}" -p 'process.versions.node' 2>/dev/null || echo 0.0.0)"
if [[ "$(printf '%s\n%s\n' "${MIN_NODE}" "${node_version}" | sort -V | head -n1)" != "${MIN_NODE}" ]]; then
  fail "Node ${MIN_NODE} or newer is required (node:sqlite with FTS5); found ${node_version} from '${NODE_BIN}'."
fi
command -v git >/dev/null 2>&1 || fail "git is required (the index lists the files git lists)."
say "OK: node ${node_version}, git present"

# 2. Semantic search needs Ollama and the embedding model; without them the service is keyword-only.
if ! command -v ollama >/dev/null 2>&1; then
  warn "Ollama is not installed: the service will run on keyword search only. For semantic search: brew install ollama && ollama pull ${MODEL}"
elif ! ollama list 2>/dev/null | awk 'NR>1 {print $1}' | grep -Eq "^${MODEL}(:|$)"; then
  if [[ "${PULL}" -eq 1 && "${CHECK}" -eq 0 ]]; then
    say "pulling ${MODEL} (a large download)"
    ollama pull "${MODEL}" || warn "could not pull ${MODEL}; the service will run on keyword search only"
  else
    warn "model ${MODEL} is not available in Ollama (or Ollama is not running): keyword search only until: ollama pull ${MODEL}"
  fi
else
  say "OK: Ollama model ${MODEL} present"
fi

# 3. The service itself.
state="$(service_state)"
if [[ "${state}" == "other" ]]; then
  echo "[memory-service] ERROR: port ${PORT} is held by a program that is not mg-memory." >&2
  exit 2
fi

if [[ "${CHECK}" -eq 1 ]]; then
  if [[ "${state}" == "none" ]]; then
    warn "service is not running on 127.0.0.1:${PORT}"
  else
    say "OK: service running on 127.0.0.1:${PORT} (index: ${state})"
  fi
  exit 0
fi

if [[ "${state}" != "none" ]]; then
  say "OK: service already running on 127.0.0.1:${PORT} (index: ${state}); nothing to install"
  exit 0
fi

if [[ "$(uname -s)" == "Darwin" ]]; then
  say "installing the launchd job"
  bash "${INSTALLER}"
else
  say "not macOS: run ${ROOT_DIR}/scripts/mcp/run-memory-mcp-http.sh under your own supervisor (systemd, supervisord, ...)"
  exit 0
fi

# 4. Wait for it; the first index build is slow, so "building" counts as up.
elapsed=0
while [[ "${elapsed}" -lt "${WAIT_SECONDS}" ]]; do
  state="$(service_state)"
  [[ "${state}" != "none" ]] && break
  sleep 1
  elapsed=$((elapsed + 1))
done
case "${state}" in
  none)
    echo "[memory-service] ERROR: the service did not answer on 127.0.0.1:${PORT} within ${WAIT_SECONDS} s; see ${HOME}/Library/Logs/memorygrid/memory-mcp-http.stderr.log" >&2
    exit 2
    ;;
  other)
    echo "[memory-service] ERROR: port ${PORT} is held by a program that is not mg-memory." >&2
    exit 2
    ;;
  *)
    say "OK: service running on 127.0.0.1:${PORT} (index: ${state})"
    ;;
esac
