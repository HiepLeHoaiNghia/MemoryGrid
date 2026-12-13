#!/usr/bin/env bash
# plan: plans/261116-memory-core-followup/plan.md (Phase 3, approved: APPROVE: build 261116-memory-core-followup)
# routing-override: skipped — user approved direct build of plan 261116 (APPROVE: build 261116-memory-core-followup)
set -euo pipefail

# One shared memory MCP server over HTTP instead of one stdio server per agent session: one process owns the search index,
# so sessions never fight over it.
# Meant to run under launchd (scripts/mcp/install-memory-mcp-launchd.sh) with KeepAlive; clients connect to
# http://127.0.0.1:<port>/mcp. Loopback only: do not widen it.
#
# Settings (environment):
#   MG_MEMORY_VAULT         markdown directory to search, default: this repository
#   MG_MEMORY_EMBED_MODEL   embedding model served by Ollama, default bge-m3; set it to the empty string for keyword-only search
#   MG_MEMORY_HTTP_PORT     default 43818 (free, below the macOS ephemeral range)
#   MG_MEMORY_DATA          where the derived index lives, default ~/.cache/mg-memory/<vault hash>
#   MG_MEMORY_EXTRA_HOST_PORTS  comma list of extra ports a Host header may name, empty by default. Set it on the machine that RUNS the
#                           service when another machine reaches it through an ssh forward on a different port (still loopback only; an
#                           invalid value stops the service). launchd: add it under EnvironmentVariables in the job's plist.
#   NODE_BIN                path to node (needs Node 22.16 or later: node:sqlite with FTS5); looked up if unset
#   MG_MEMORY_DRY_RUN=1     print the command instead of running it

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(dirname "$(dirname "${SCRIPT_DIR}")")"

export MG_MEMORY_VAULT="${MG_MEMORY_VAULT:-${ROOT}}"
export MG_MEMORY_EMBED_MODEL="${MG_MEMORY_EMBED_MODEL-bge-m3}"
export MG_MEMORY_HTTP_PORT="${MG_MEMORY_HTTP_PORT:-43818}"

NODE_BIN="${NODE_BIN:-$(command -v node || true)}"
# launchd starts jobs with a minimal PATH, so look in the usual places too.
if [[ -z "${NODE_BIN}" || ! -x "${NODE_BIN}" ]]; then
  for candidate in /opt/homebrew/bin/node /usr/local/bin/node "${HOME}/.volta/bin/node"; do
    if [[ -x "${candidate}" ]]; then NODE_BIN="${candidate}"; break; fi
  done
fi
if [[ -z "${NODE_BIN}" || ! -x "${NODE_BIN}" ]]; then
  echo "$(date): node not found; install Node 22.16+ or set NODE_BIN" >&2
  exit 1
fi

CMD=("${NODE_BIN}" --no-warnings "${ROOT}/scripts/memory-core/serve.mjs" --transport http --port "${MG_MEMORY_HTTP_PORT}")

if [[ "${MG_MEMORY_DRY_RUN:-}" == "1" ]]; then
  printf 'vault=%s model=%s port=%s\n' "${MG_MEMORY_VAULT}" "${MG_MEMORY_EMBED_MODEL}" "${MG_MEMORY_HTTP_PORT}"
  printf '%q ' "${CMD[@]}"; printf '\n'
  exit 0
fi

exec "${CMD[@]}"
