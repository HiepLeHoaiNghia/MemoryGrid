#!/usr/bin/env bash
# plan: plans/261116-memory-core-followup/plan.md (Phase 3, approved: APPROVE: build 261116-memory-core-followup)
# routing-override: skipped — user approved direct build of plan 261116 (APPROVE: build 261116-memory-core-followup)
set -euo pipefail

# Installs (or removes) the launchd job that keeps the shared memory MCP server running on macOS.
#
#   scripts/mcp/install-memory-mcp-launchd.sh --print       show the job definition, change nothing
#   scripts/mcp/install-memory-mcp-launchd.sh               write ~/Library/LaunchAgents/<label>.plist and load it
#   scripts/mcp/install-memory-mcp-launchd.sh --uninstall   unload it and delete the plist
#
# Run by the machine's owner, on purpose: it starts a background service. The agent tooling never runs it.

LABEL="com.memorygrid.memory-mcp-http"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(dirname "$(dirname "${SCRIPT_DIR}")")"
TEMPLATE="${SCRIPT_DIR}/${LABEL}.plist.template"
AGENTS_DIR="${HOME}/Library/LaunchAgents"
PLIST="${AGENTS_DIR}/${LABEL}.plist"
LOG_DIR="${HOME}/Library/Logs/memorygrid"

render() {
  sed -e "s#__MEMORYGRID_ROOT__#${ROOT}#g" -e "s#__LOG_DIR__#${LOG_DIR}#g" "${TEMPLATE}"
}

case "${1:-}" in
  --print)
    render
    ;;
  --uninstall)
    launchctl unload "${PLIST}" >/dev/null 2>&1 || true
    rm -f "${PLIST}"
    echo "removed ${LABEL}"
    ;;
  "")
    if [[ "$(uname)" != "Darwin" ]]; then echo "launchd exists only on macOS; run scripts/mcp/run-memory-mcp-http.sh under your own supervisor" >&2; exit 1; fi
    mkdir -p "${AGENTS_DIR}" "${LOG_DIR}"
    render > "${PLIST}"
    launchctl unload "${PLIST}" >/dev/null 2>&1 || true
    launchctl load "${PLIST}"
    echo "installed ${LABEL}; logs in ${LOG_DIR}"
    ;;
  *)
    echo "usage: $0 [--print | --uninstall]" >&2
    exit 2
    ;;
esac
