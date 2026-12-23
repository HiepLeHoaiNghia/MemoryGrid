// plan-exempt — plans/ms-261201-engine-public-ready/plan.md (Phase 3, H1 and the stdio default): how an agent host is pointed at the memory server.
// living-docs-exempt — module of scripts/memory-core, behaviour described in the plan above and in the engine README.
//
// Measured 2026-12-01: the documented step, `pnpm run mcp:clients:configure`, stopped at its first agent ("configure-codex-mcp.sh" does not exist) and none of
// the three scripts that do exist registers mg-memory anywhere. A person could not connect any agent by following the README. This module says, for a host,
// what to run or paste. It writes nothing itself; `mg memory connect <host> --apply` runs the host's own command for the hosts that have one.
//
// Two ways to connect, and the first is the default (owner's decision 2026-12-02, after the MCP specification and Obsidian Local REST API were read):
//   stdio  the host starts the server itself, one per session. No port, no token, nothing to attack: the host and the server run as the same user.
//   http   one shared service for every session (faster on a large vault); a port is open on 127.0.0.1, so it asks for an access token.
//
// Only two hosts are checked against the host's own documentation, and the table says which and when. For any other host it prints a generic
// block and says in words that the host's file format was not checked: a wrong guess printed as fact is worse than none.
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { clientToken } from './auth-token.mjs';
import { configFile } from './vault-config.mjs';
import { MIN_NODE_TEXT, nodeTooOld } from './node-min.mjs';

export const SERVER_NAME = 'mg-memory';
export const DEFAULT_PORT = 43818;
// The oldest Node the engine runs on is written once, in node-min.mjs.
export const SERVER_PATH = fileURLToPath(new URL('./serve.mjs', import.meta.url)); // the launcher: it checks the Node version, then starts mcp-server.mjs

/** @type {Record<string, {verified: boolean, source: string, title: string}>} */
export const HOSTS = {
  'claude-code': { verified: true, title: 'Claude Code', source: 'code.claude.com/docs/en/mcp: `claude mcp add --transport stdio <name> -- <command> [args]` and `--transport http <name> <url> --header ...`, read 2026-12-02' },
  omp: { verified: true, title: 'omp (oh my pi)', source: 'omp docs mcp-server-tool-authoring.md: /mcp add with `--url` and `--token` for http, `-- <command...>` for a command, read 2026-12-01' },
  codex: { verified: false, title: 'Codex CLI', source: 'not checked' },
  cursor: { verified: false, title: 'Cursor', source: 'not checked' },
  cline: { verified: false, title: 'Cline', source: 'not checked' },
  vscode: { verified: false, title: 'VS Code (Copilot)', source: 'not checked' },
  gemini: { verified: false, title: 'Gemini CLI', source: 'not checked' },
  generic: { verified: false, title: 'any host that reads an `mcpServers` JSON file', source: 'a common shape, not checked against any one host' },
};

export const defaultUrl = (env = process.env) => `http://127.0.0.1:${Number(env.MG_MEMORY_HTTP_PORT || DEFAULT_PORT)}/mcp`;

/** An argument as a shell reads it back: left as it is when it has only safe characters, else in single quotes. The text shown to the person is pasted into a shell
 * (or typed into omp), and a path such as `/Applications/MemoryGrid Engine.app/...` has a space. The arguments `--apply` runs are an array and need no quoting. */
export const shellQuote = (arg) => (/^[A-Za-z0-9_\/.:=@%+,-]+$/.test(arg) ? arg : `'${arg.replaceAll("'", `'\\''`)}'`);


/**
 * @param {{ host: string, transport?: 'stdio' | 'http', url?: string, showToken?: boolean, env?: object, home?: string, nodePath?: string, nodeVersion?: string, serverPath?: string }} opts
 * @returns {{ host: string, transport: string, verified: boolean, source: string, lines: string[], apply: {cmd: string, args: string[]} | null, warnings: string[] }}
 */
export function connectPlan({ host, transport = 'stdio', url, showToken = false, light = false, env = process.env, home, nodePath = process.execPath, nodeVersion = process.versions.node, serverPath = SERVER_PATH } = {}) {
  const info = HOSTS[host];
  if (!info) throw new Error(`unknown host "${host}". Known: ${Object.keys(HOSTS).join(', ')}`);
  if (!['stdio', 'http'].includes(transport)) throw new Error(`transport must be stdio or http, got "${transport}"`);
  return transport === 'http' ? httpPlan({ host, info, url, showToken, env, home }) : stdioPlan({ host, info, env, nodePath, nodeVersion, serverPath, light });
}

function stdioPlan({ host, info, env, nodePath, nodeVersion, serverPath, light }) {
  const warnings = [];
  if (nodeTooOld(nodeVersion)) warnings.push(`this Node is ${nodeVersion}; the engine needs ${MIN_NODE_TEXT} or newer (older builds have no node:sqlite, or no FTS5 in it). The host will start the server with the Node written below: install a newer Node first.`);
  // Without a vaults file or MG_MEMORY_VAULT the server treats the folder the host starts it in as the vault, and a host starts it in the project, not in the notes.
  if (!env.MG_MEMORY_VAULT && !fs.existsSync(configFile(env))) warnings.push(`no vaults file (${configFile(env)}) and no MG_MEMORY_VAULT: the server would treat the folder your agent is started in as your notes. Run \`mg memory init --into <your notes folder>\` first.`);
  const lines = [`Connect ${info.title} to the memory server (it starts one per session; no port, no token)`];
  const command = [nodePath, serverPath, ...(light ? ['--tools', 'light'] : [])]; // plan-exempt — plans/261223-public-pm-ready/plan.md (Phase 4)
  if (host === 'claude-code') {
    lines.push('', `claude mcp add --transport stdio ${SERVER_NAME} -- ${command.map(shellQuote).join(' ')}`, '', 'Add `--scope user` (before the name) to have it in every project, not just this one.');
    return { host, transport: 'stdio', verified: true, source: info.source, lines, apply: { cmd: 'claude', args: ['mcp', 'add', '--transport', 'stdio', SERVER_NAME, '--', ...command] }, warnings };
  }
  if (host === 'omp') {
    lines.push('', 'Inside omp, type:', '', `/mcp add ${SERVER_NAME} -- ${command.map(shellQuote).join(' ')}`);
    return { host, transport: 'stdio', verified: true, source: info.source, lines, apply: null, warnings };
  }
  const block = { mcpServers: { [SERVER_NAME]: { command: nodePath, args: command.slice(1) } } };
  lines.push('', `Not checked against ${info.title}'s own documentation: the file name and the exact keys may differ. This is the common shape:`, '', JSON.stringify(block, null, 2));
  return { host, transport: 'stdio', verified: false, source: info.source, lines, apply: null, warnings };
}

function httpPlan({ host, info, url, showToken, env, home }) {
  const where = url || defaultUrl(env);
  const tok = clientToken(env, home ? { home } : undefined);
  const warnings = [];
  if (!tok.off && !tok.token) warnings.push(`no access token yet: ${tok.file} does not exist. Start the service once (pnpm run memory:service:install, or node scripts/memory-core/serve.mjs --transport http): it creates the file. Until then the host would connect without a token and be refused. If you run the service with MG_MEMORY_AUTH=off, set that here too.`);
  if (tok.off) warnings.push('MG_MEMORY_AUTH=off: no token is asked for, so none is added.');

  // How the token appears in what is printed: by default a reference to the file (nothing secret reaches the terminal, the history or a log); with --show-token the value.
  const hasToken = Boolean(tok.token);
  const shellRef = showToken ? tok.token : tok.source === 'env' ? '$MG_MEMORY_TOKEN' : `$(cat ${tok.file})`;
  const plainRef = showToken ? tok.token : tok.source === 'env' ? '<the value of MG_MEMORY_TOKEN>' : `<the one line in ${tok.file}>`;
  const lines = [`Connect ${info.title} to the shared memory service at ${where} (one service for every session; it asks for an access token)`];

  if (host === 'claude-code') {
    const header = hasToken ? ` --header "Authorization: Bearer ${shellRef}"` : '';
    lines.push('', `claude mcp add --transport http ${SERVER_NAME} ${where}${header}`, '', 'Add `--scope user` to have it in every project, not just this one.');
    return { host, transport: 'http', verified: true, source: info.source, lines, apply: { cmd: 'claude', args: ['mcp', 'add', '--transport', 'http', SERVER_NAME, where, ...(hasToken ? ['--header', `Authorization: Bearer ${tok.token}`] : [])] }, warnings };
  }
  if (host === 'omp') {
    lines.push('', 'Inside omp, type:', '', `/mcp add ${SERVER_NAME} --url ${where}${hasToken ? ` --token ${plainRef}` : ''}`);
    return { host, transport: 'http', verified: true, source: info.source, lines, apply: null, warnings };
  }
  const block = { mcpServers: { [SERVER_NAME]: { type: 'http', url: where, ...(hasToken ? { headers: { Authorization: `Bearer ${plainRef}` } } : {}) } } };
  lines.push('', `Not checked against ${info.title}'s own documentation: the file name and the exact keys may differ. This is the common shape:`, '', JSON.stringify(block, null, 2));
  return { host, transport: 'http', verified: false, source: info.source, lines, apply: null, warnings };
}
