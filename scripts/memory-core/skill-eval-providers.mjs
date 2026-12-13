// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 11, threshold T15; Phase 20, threshold T36). living-docs-exempt — see the plan.
//
// The three providers the skill eval can ask, chosen as the minimum that covers a person with nothing, a person with a key and a person with a subscription to an agent:
//   ollama  a model on this machine, no key. Ollama is already required by the engine for search by meaning.
//   openai  any server that speaks the OpenAI chat-completions format (OpenAI, OpenRouter, Groq, Together, LM Studio, vLLM, ...): a base URL, a model name and a key.
//   cli     a command the person types (Claude Code's `claude -p`, Codex's `codex exec`, anything that reads a question on stdin and prints an answer): no key here, the command uses its own login and its own plan.
// No tool-calling feature is needed from either: the eval asks the model to WRITE the tool calls it would make (see skill-eval.mjs), so any chat model can be measured.
// A key is sent only over https, or to this machine. Every error text that leaves this file has the key taken out (see scrub).
import { spawn } from 'node:child_process';
import { scrub } from './skill-eval-keys.mjs';

/** Commands to start from, not defaults: each one asks for plain text and tries to turn off the tools, skills, memory and extra settings of that agent, so the answer is the model's and not the agent's. The options are each program's documented ones and were checked to be accepted; that they isolate the agent was not checked (neither CLI was logged in). The person edits them. */
export const CLI_SUGGESTIONS = [
  { name: 'Claude Code', command: 'claude -p --tools "" --disable-slash-commands --setting-sources "" --strict-mcp-config --no-session-persistence --model haiku' },
  { name: 'Codex', command: 'codex exec --sandbox read-only --skip-git-repo-check --ephemeral --ignore-rules -' },
];

export const PROVIDERS = {
  ollama: { needsKey: false, defaultBase: process.env.OLLAMA_HOST ? hostUrl(process.env.OLLAMA_HOST) : 'http://127.0.0.1:11434', label: 'Ollama on this machine (no key)' },
  openai: { needsKey: true, defaultBase: 'https://api.openai.com/v1', label: 'OpenAI-compatible API (needs a key)' },
  cli: { needsKey: false, defaultBase: null, label: 'A command you choose, such as Claude Code or Codex (uses its own login, no key here)', suggestions: CLI_SUGGESTIONS },
};

function hostUrl(h) {
  return /^https?:\/\//.test(h) ? h.replace(/\/+$/, '') : `http://${h.replace(/\/+$/, '')}`;
}

const LOOPBACK = /^(localhost|127\.\d+\.\d+\.\d+|\[?::1\]?)$/;
const MAX_TOKENS = 500;

/** The base URL as it will be used; refuses a scheme that is not http(s) and cleartext http to anything but this machine when a key goes along. */
export function checkBase(kind, baseUrl) {
  let url;
  try {
    url = new URL(baseUrl);
  } catch {
    throw new Error(`"${baseUrl}" is not an address`);
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new Error('the address must start with http:// or https://');
  if (PROVIDERS[kind].needsKey && url.protocol === 'http:' && !LOOPBACK.test(url.hostname)) throw new Error('a key is never sent over plain http to another machine: use an https:// address');
  if (url.username || url.password) throw new Error('put the key in the key field, not in the address');
  return baseUrl.replace(/\/+$/, '');
}

/** One question to one model: the answer text. `fetchImpl` is a test seam. */
export async function chat({ kind, baseUrl, model, key, system, user, command, timeoutMs, fetchImpl = fetch, spawnImpl = spawn }) {
  if (kind === 'cli') return chatCli({ command, system, user, timeoutMs, spawnImpl });
  timeoutMs ??= 120_000;
  if (!PROVIDERS[kind]) throw new Error(`unknown provider "${kind}" (${Object.keys(PROVIDERS).join(', ')})`);
  if (PROVIDERS[kind].needsKey && !key) throw new Error(`the ${kind} provider needs a key: store one with "mg skill key set ${kind}"`);
  const base = checkBase(kind, baseUrl);
  const messages = [{ role: 'system', content: system }, { role: 'user', content: user }];
  const call = kind === 'ollama'
    ? { url: `${base}/api/chat`, headers: {}, body: { model, messages, stream: false, options: { temperature: 0, num_predict: MAX_TOKENS } } }
    : { url: `${base}/chat/completions`, headers: { Authorization: `Bearer ${key}` }, body: { model, messages, temperature: 0, max_tokens: MAX_TOKENS } };
  let res;
  try {
    res = await fetchImpl(call.url, { method: 'POST', headers: { 'content-type': 'application/json', ...call.headers }, body: JSON.stringify(call.body), signal: AbortSignal.timeout(timeoutMs) });
  } catch (e) {
    throw new Error(scrub(e.name === 'TimeoutError' ? `no answer within ${Math.round(timeoutMs / 1000)} s` : `cannot reach ${new URL(call.url).host}: ${e.cause?.code ?? e.message}`, key));
  }
  const text = await res.text();
  if (!res.ok) throw new Error(scrub(`HTTP ${res.status}: ${text.replace(/\s+/g, ' ').slice(0, 200)}`, key));
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error('the server answered with something that is not JSON');
  }
  const answer = kind === 'ollama' ? json?.message?.content : json?.choices?.[0]?.message?.content;
  if (typeof answer !== 'string' || !answer.trim()) throw new Error('the model answered with no text');
  return scrub(answer, key);
}

// ---------------------------------------------------------------- cli: a command the person typed

export const CLI_TIMEOUT_MS = 180_000;
const CLI_MAX_OUTPUT = 1_000_000;
const CLI_STDERR_KEEP = 4_000;

/**
 * The words of a command line, split the way a shell splits quotes and backslashes but WITHOUT a shell: `;`, `&&`, `|`, `$(...)` and `>` stay ordinary characters of a word, so only the
 * first word is ever started. Single quotes keep everything; double quotes keep everything but `\\` and `\"`; outside quotes a backslash keeps the next character.
 */
export function splitCommand(text) {
  const words = [];
  let word = '';
  let inWord = false;
  let quote = null;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quote === "'") {
      if (c === "'") quote = null;
      else word += c;
    } else if (quote === '"') {
      if (c === '"') quote = null;
      else if (c === '\\' && (text[i + 1] === '"' || text[i + 1] === '\\')) word += text[++i];
      else word += c;
    } else if (c === "'" || c === '"') {
      quote = c;
      inWord = true;
    } else if (c === '\\') {
      if (i + 1 >= text.length) throw new Error('the command ends with a backslash');
      word += text[++i];
      inWord = true;
    } else if (/\s/.test(c)) {
      if (inWord) words.push(word);
      word = '';
      inWord = false;
    } else {
      word += c;
      inWord = true;
    }
  }
  if (quote) throw new Error(`the command has a ${quote} quote that is never closed`);
  if (inWord) words.push(word);
  if (words.length === 0) throw new Error('the command is empty: write the program and its options, for example: claude -p');
  if (words.some((w) => /[\u0000-\u0008\u000b-\u001f\u007f]/.test(w))) throw new Error('the command has a control character');
  return words;
}

/** What a report keeps of a command: the name of the program and how many words follow it. The words themselves may hold something private (a path, a token), so they are not kept. */
export function describeCli({ command, model }) {
  const [program, ...rest] = splitCommand(command);
  return { kind: 'cli', model: model ?? '', host: 'command on this machine', program: program.split('/').pop(), args: rest.length };
}

/** One question to a command: the question goes on its stdin (or into a `{prompt}` word), its stdout is the answer. No shell. `spawnImpl` is a test seam. */
export function chatCli({ command, system, user, timeoutMs = CLI_TIMEOUT_MS, spawnImpl = spawn }) {
  const [program, ...args] = splitCommand(command);
  const name = program.split('/').pop();
  const question = `Instructions:\n${system}\n\nThe user's message:\n${user}`;
  const viaWord = args.some((a) => a.includes('{prompt}'));
  const finalArgs = viaWord ? args.map((a) => a.split('{prompt}').join(question)) : args;
  return new Promise((resolve, reject) => {
    let child;
    try {
      child = spawnImpl(program, finalArgs, { stdio: ['pipe', 'pipe', 'pipe'], detached: true });
    } catch (e) {
      reject(new Error(scrub(`cannot start ${name}: ${e.message}`)));
      return;
    }
    let out = '';
    let err = '';
    let size = 0;
    let settled = false;
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn(value);
    };
    const killGroup = () => {
      try {
        process.kill(-child.pid, 'SIGKILL');
      } catch {
        child.kill('SIGKILL');
      }
    };
    const timer = setTimeout(() => {
      killGroup();
      finish(reject, new Error(`${name} gave no answer within ${Math.round(timeoutMs / 1000)} s and was stopped`));
    }, timeoutMs);
    child.on('error', (e) => finish(reject, new Error(scrub(e.code === 'ENOENT' ? `${name} was not found: is it installed and on your PATH?` : `cannot run ${name}: ${e.message}`))));
    child.stdout.on('data', (d) => {
      size += d.length;
      if (size > CLI_MAX_OUTPUT) {
        killGroup();
        finish(reject, new Error(`${name} printed more than ${CLI_MAX_OUTPUT} bytes and was stopped`));
        return;
      }
      out += d.toString('utf8');
    });
    child.stderr.on('data', (d) => {
      if (err.length < CLI_STDERR_KEEP) err += d.toString('utf8');
    });
    child.on('close', (code, signal) => {
      if (code !== 0) {
        // Some programs print their complaint on stdout (Claude Code does for a login that expired): when stderr is empty the first words of stdout say why.
        const why = (err.trim() ? err : out).replace(/\s+/g, ' ').trim().slice(0, 200);
        finish(reject, new Error(scrub(`${name} ${signal ? `was stopped by ${signal}` : `exited with ${code}`}${why ? `: ${why}` : ''}`)));
      } else if (!out.trim()) {
        finish(reject, new Error(`${name} printed no answer`));
      } else {
        finish(resolve, scrub(out.trim()));
      }
    });
    child.stdin.on('error', () => {}); // a program that does not read its input closes the pipe: its exit code says what happened
    child.stdin.end(viaWord ? '' : question);
  });
}
