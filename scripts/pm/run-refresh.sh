#!/bin/bash
# plan: plans/261219-pm-preset/plan.md (Phase 2): the one way to run `mg pm refresh` from a hook or a timer.
# living-docs-exempt — shell wrapper of the pm-auto-refresh feature, documented in docs/features/pm/pm-auto-refresh/feature.md.
#
# bash scripts/pm/run-refresh.sh [--local] [--if-stale 6h] ...   (the arguments go to `mg pm refresh --quiet`)
#
# ALWAYS exits 0 and prints nothing: a hook or a timer that breaks or slows the thing it sits in is worse than a missing refresh. A failure goes
# to the log (MG_PM_LOG, default ~/.cache/mg-pm/refresh.log). MG_PM_ROOT picks the vault (default: the checkout this script is in);
# MG_PM_REFRESH=off switches it off; NODE_BIN picks the interpreter.
[ "${MG_PM_REFRESH:-on}" = "off" ] && exit 0
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
INSTALL_ROOT="$(dirname "$(dirname "${SCRIPT_DIR}")")"
ROOT="${MG_PM_ROOT:-${INSTALL_ROOT}}"
LOG="${MG_PM_LOG:-${HOME}/.cache/mg-pm/refresh.log}"
NODE="${NODE_BIN:-$(command -v node 2>/dev/null)}"
[ -z "${NODE}" ] && NODE="$(ls -d "${HOME}"/.nvm/versions/node/*/bin/node 2>/dev/null | tail -n 1)"
[ -x "${NODE}" ] || exit 0
[ -d "${ROOT}" ] || exit 0
mkdir -p "$(dirname "${LOG}")" 2>/dev/null
"${NODE}" --no-warnings "${INSTALL_ROOT}/scripts/mg-cli/mg.mjs" pm refresh --quiet --root="${ROOT}" "$@" >>"${LOG}" 2>&1 || echo "$(date '+%F %T') pm refresh failed (exit $?) in ${ROOT}" >>"${LOG}" 2>/dev/null
exit 0
