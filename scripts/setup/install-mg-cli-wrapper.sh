#!/usr/bin/env bash
# plan-exempt — plans/ms-261128-engine-brain-only/plan.md (approved: APPROVE: build ms-261128-engine-brain-only); the first version came from plans/261112-mcp-verify-tools/plan.md.
# living-docs-exempt — machine-wide install script, no docs/features doc for this tooling.
#
# The whole installer of the engine (the brain): put a `mg` command on the PATH and remember which checkout it belongs to.
#   bash scripts/setup/install-mg-cli-wrapper.sh
#
# The command looks for the checkout in this order: the root recorded in ~/.config/memorygrid/root, then ~/MemoryGrid, then a `mg` of the system.
# An existing recorded root that still points at a real checkout is kept (installing from a worktree must not repoint a working machine);
# MG_INSTALL_SET_ROOT=1 repoints it on purpose. MEMORYGRID_AGENT_CONFIG_HOME replaces HOME (the clean-install check uses it).
# This is the same lookup and the same rule the full installer (install-agent-configs.sh, `flow`) uses, so a machine that has both agrees.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
ROOT_DIR="$(cd "${SCRIPT_DIR}/../.." && pwd)"
AGENT_HOME="${MEMORYGRID_AGENT_CONFIG_HOME:-${HOME}}"

LOCAL_BIN="${AGENT_HOME}/.local/bin"
MG_WRAPPER="${LOCAL_BIN}/mg"

mkdir -p "${LOCAL_BIN}"

# Quoted heredoc: nothing below is expanded at install time.
cat > "${MG_WRAPPER}" << 'EOF'
#!/usr/bin/env bash
MG_ROOT_FILE="${XDG_CONFIG_HOME:-$HOME/.config}/memorygrid/root"
MG_RECORDED=""
if [ -f "$MG_ROOT_FILE" ]; then MG_RECORDED="$(head -n 1 "$MG_ROOT_FILE")"; fi
for MG_DIR in "$MG_RECORDED" "$HOME/MemoryGrid"; do
  if [ -n "$MG_DIR" ] && [ -f "$MG_DIR/scripts/mg-cli/mg.mjs" ]; then
    exec node --disable-warning=ExperimentalWarning "$MG_DIR/scripts/mg-cli/mg.mjs" "$@" # the SQLite inside Node prints an "experimental" notice on every run; plan ms-261201-engine-public-ready, D
  fi
done
exec /usr/bin/mg "$@"
EOF

chmod +x "${MG_WRAPPER}"
echo "[setup] mg command installed at ${MG_WRAPPER}"

CFG_DIR="${XDG_CONFIG_HOME:-${AGENT_HOME}/.config}/memorygrid"
ROOT_FILE="${CFG_DIR}/root"
CURRENT=""
if [[ -f "${ROOT_FILE}" ]]; then CURRENT="$(head -n 1 "${ROOT_FILE}")"; fi
if [[ -z "${CURRENT}" || "${CURRENT}" == "${ROOT_DIR}" || "${MG_INSTALL_SET_ROOT:-}" == "1" || ! -f "${CURRENT}/scripts/mg-cli/mg.mjs" ]]; then
  mkdir -p "${CFG_DIR}"
  printf '%s\n' "${ROOT_DIR}" > "${ROOT_FILE}"
  echo "[setup] ${ROOT_FILE} -> ${ROOT_DIR}"
else
  echo "[setup] ${ROOT_FILE} points to ${CURRENT}; keeping it (this checkout is ${ROOT_DIR}). Set MG_INSTALL_SET_ROOT=1 to repoint it."
fi
echo "[setup] resolved target: ${ROOT_DIR}/scripts/mg-cli/mg.mjs"
