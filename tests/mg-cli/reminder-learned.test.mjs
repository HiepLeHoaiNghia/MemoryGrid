// plan-exempt — plans/261109-symptom-triggers-capture, approved via active plan
// tests/mg-cli/reminder-learned.test.mjs — scripts/mg-cli/commands/reminder.mjs +
// commands/learned.mjs, via MG_INSTALL_ROOT_OVERRIDE (both are fixed MemoryGrid singletons, no
// --root). Run: node --test tests/mg-cli/reminder-learned.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

import { join } from 'node:path';
import { mkdtempSync, rmSync, readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { MG_ROOT } from '../_root.mjs';

const MG = join(MG_ROOT, 'scripts', 'mg-cli', 'mg.mjs');

function run(args, overrideRoot) {
  try {
    const out = execFileSync('node', [MG, ...args], {
      encoding: 'utf8',
      env: { ...process.env, MG_INSTALL_ROOT_OVERRIDE: overrideRoot },
    });
    return { code: 0, out };
  } catch (err) {
    return { code: err.status, out: (err.stdout || '') + (err.stderr || '') };
  }
}

function withTempRoot(fn) {
  const dir = mkdtempSync(join(tmpdir(), 'mg-reminder-learned-test-'));
  try {
    fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// plan ms-261128-engine-brain-only: the engine build holds only the brain's command groups; `mg reminder` stays in the source repository.
const noReminder = existsSync(join(MG_ROOT, 'scripts', 'mg-cli', 'commands', 'reminder.mjs')) ? false : 'mg reminder is not in this build';
test('mg reminder add generates non-colliding ids across consecutive calls same day', { skip: noReminder }, () => {
  withTempRoot((dir) => {
    writeFileSync(join(dir, 'reminders.yaml'), 'items:\n');
    run(['reminder', 'add', 'first'], dir);
    run(['reminder', 'add', 'second'], dir);
    const content = readFileSync(join(dir, 'reminders.yaml'), 'utf8');
    const ids = [...content.matchAll(/id: "(\d{4}-\d{2}-\d{2}-\d{3})"/g)].map((m) => m[1]);
    assert.equal(ids.length, 2);
    assert.notEqual(ids[0], ids[1], 'consecutive same-day reminders must get distinct ids');
  });
});

test('mg reminder add escapes a literal " in text', { skip: noReminder }, () => {
  withTempRoot((dir) => {
    writeFileSync(join(dir, 'reminders.yaml'), 'items:\n');
    run(['reminder', 'add', 'text with "quotes" inside'], dir);
    const content = readFileSync(join(dir, 'reminders.yaml'), 'utf8');
    assert.match(content, /text with \\"quotes\\" inside/);
  });
});

test('mg learned add prepends a new bullet right after the intro, before the existing first bullet', () => {
  withTempRoot((dir) => {
    mkdirSync(join(dir, 'learning'), { recursive: true });
    writeFileSync(
      join(dir, 'learning', 'learned.md'),
      '# Learned\n\nĐã học xong — summary.\n\n- 2026-01-01 | old/domain | old text | Condition: c | Source: s | Verify: v\n'
    );
    run(['learned', 'add', 'new/domain', 'new text', '--condition=Khi deploy container gap loi thieu file', '--source=s2', '--verify=v2'], dir);
    const lines = readFileSync(join(dir, 'learning', 'learned.md'), 'utf8').split('\n').filter((l) => l.startsWith('- '));
    assert.match(lines[0], /new\/domain/, 'the newest bullet must be first');
    assert.match(lines[1], /old\/domain/, 'the pre-existing bullet must still follow it');
  });
});

test('regression: mg learned add escapes a literal | in free-text fields without corrupting the bullet', () => {
  withTempRoot((dir) => {
    mkdirSync(join(dir, 'learning'), { recursive: true });
    writeFileSync(join(dir, 'learning', 'learned.md'), '# Learned\n\nĐã học xong — summary.\n\n');
    run(['learned', 'add', 'd', 'text with | pipe', '--condition=Khi kiem tra cu phap co pipe ben trong', '--source=s', '--verify=v'], dir);
    const content = readFileSync(join(dir, 'learning', 'learned.md'), 'utf8');
    const bulletLine = content.split('\n').find((l) => l.startsWith('- '));
    const fields = bulletLine.split(/(?<!\\)\|/); // split on unescaped | only
    assert.equal(fields.length, 6, 'an escaped | inside a field must not be read as a 7th field boundary');
  });
});

test('RED TEAM RT-1: mg learned add fails when --condition is shorter than 15 chars', () => {
  withTempRoot((dir) => {
    mkdirSync(join(dir, 'learning'), { recursive: true });
    writeFileSync(join(dir, 'learning', 'learned.md'), '# Learned\n\nĐã học xong — summary.\n\n');
    const res = run(['learned', 'add', 'd', 'text', '--condition=c', '--source=s', '--verify=v'], dir);
    assert.notEqual(res.code, 0, 'short condition must fail');
    assert.match(res.out, /condition is 1 character; write at least 15/);
  });
});

test('RED TEAM RT-2: mg learned add fails when --condition contains generic placeholder', () => {
  withTempRoot((dir) => {
    mkdirSync(join(dir, 'learning'), { recursive: true });
    writeFileSync(join(dir, 'learning', 'learned.md'), '# Learned\n\nĐã học xong — summary.\n\n');
    const res = run(['learned', 'add', 'd', 'text', '--condition=todo: can bo sung ro them sau', '--source=s', '--verify=v'], dir);
    assert.notEqual(res.code, 0, 'generic placeholder must fail');
    assert.match(res.out, /condition is a placeholder/);
  });
});

test('SAFE-1: mg learned add succeeds when --condition is descriptive and >= 15 chars', () => {
  withTempRoot((dir) => {
    mkdirSync(join(dir, 'learning'), { recursive: true });
    writeFileSync(join(dir, 'learning', 'learned.md'), '# Learned\n\nĐã học xong — summary.\n\n');
    const res = run(
      ['learned', 'add', 'd', 'text', '--condition=Khi frontend gọi API CORS bị lỗi đỏ console', '--source=s', '--verify=v'],
      dir
    );
    assert.equal(res.code, 0, 'descriptive condition must succeed');
    const content = readFileSync(join(dir, 'learning', 'learned.md'), 'utf8');
    assert.match(content, /Condition: Khi frontend gọi API CORS bị lỗi đỏ console/);
  });
});
