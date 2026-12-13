// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 26, threshold T69); living-docs-exempt — described in the plan
// Where a password may come from, and where it may NOT: never from an argument of the command (`ps` shows arguments to every user of the machine).
// In order: a file the person names (--password-file), standard input when asked for (--password-stdin; what the desktop app uses, and an explicit flag must win over whatever the environment
// happens to hold), the environment variable MG_VAULT_PASSPHRASE (what a CI job sets from its secret store), and, at a terminal, a prompt that does not echo. Nothing else: with none of these there is no way to ask, and the command says so instead of guessing.
import fs from 'node:fs';
import readline from 'node:readline';
import { Writable } from 'node:stream';

export const ENV_NAME = 'MG_VAULT_PASSPHRASE';

/** One line without its end-of-line (and nothing else trimmed: a password may begin or end with a space). */
const line = (text) => text.replace(/\r?\n$/, '');

async function ask(prompt) {
  const muted = new Writable({ write(_chunk, _enc, done) { done(); } });
  process.stderr.write(prompt);
  const rl = readline.createInterface({ input: process.stdin, output: muted, terminal: true });
  try {
    return await new Promise((resolve) => rl.question('', resolve));
  } finally {
    rl.close();
    process.stderr.write('\n');
  }
}

/**
 * `options`: { passwordFile, passwordStdin } from the command line, `confirm` to ask twice at a terminal (a new password). Returns the password, never empty.
 */
export async function readPassword({ passwordFile, passwordStdin, confirm = false, env = process.env } = {}) {
  let password;
  if (passwordFile) password = line(fs.readFileSync(passwordFile, 'utf8'));
  else if (passwordStdin) {
    const chunks = [];
    for await (const chunk of process.stdin) chunks.push(chunk);
    password = line(Buffer.concat(chunks).toString('utf8'));
  } else if (env[ENV_NAME]) password = env[ENV_NAME];
  else if (process.stdin.isTTY) {
    password = await ask('Password: ');
    if (confirm && (await ask('Password again: ')) !== password) throw new Error('the two passwords are not the same: nothing was changed');
  } else throw new Error(`no password: set ${ENV_NAME}, or give --password-file <file> or --password-stdin (a password is never taken from an argument)`);
  if (!password) throw new Error('the password is empty');
  return password;
}
