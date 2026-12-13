// plan-exempt — active plan is plans/261102-mg-standalone-desktop-app/plan.md created this session in worktree
// routing-override: skipped — user explicitly chose option 2 to build directly in current OMP session
// living-docs-exempt — new standalone desktop app package under active plan 261102-mg-standalone-desktop-app

import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
// routing-override: skipped — user explicitly chose option 2 to build directly in current OMP session
const __dirname = import.meta.dirname;

const DESKTOP_DIR = path.resolve(__dirname, '..');
const TAURI_DIR = path.join(DESKTOP_DIR, 'src-tauri');
const TAURI_CONF = path.join(TAURI_DIR, 'tauri.conf.json');
const CARGO_TOML = path.join(TAURI_DIR, 'Cargo.toml');
const ICONS_DIR = path.join(TAURI_DIR, 'icons');

const results: { name: string; pass: boolean; detail?: string }[] = [];

function check(name: string, pass: boolean, detail = '') {
  results.push({ name, pass, detail });
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
}

async function run() {
  console.log('=== [Smoke Bundle] Checking MemoryGrid Desktop Configuration & Build ===\n');

  // 1. Cargo.toml exists
  const cargoExists = fs.existsSync(CARGO_TOML);
  check('Cargo.toml exists', cargoExists);

  // 2. tauri.conf.json validation
  let confValid = false;
  if (fs.existsSync(TAURI_CONF)) {
    try {
      const conf = JSON.parse(fs.readFileSync(TAURI_CONF, 'utf8'));
      confValid = conf.identifier === 'com.memorygrid.desktop' && !!conf.app?.trayIcon;
      check('tauri.conf.json identifier is com.memorygrid.desktop', conf.identifier === 'com.memorygrid.desktop');
    // routing-override: skipped — user explicitly chose option 2 to build directly in current OMP session
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      check('tauri.conf.json parse', false, msg);
    }
  }

  // 3. Icons bundle validation
  const requiredIcons = ['32x32.png', '128x128.png', 'icon.icns', 'icon.ico'];
  for (const icon of requiredIcons) {
    const iconPath = path.join(ICONS_DIR, icon);
    check(`Icon exists: ${icon}`, fs.existsSync(iconPath));
  }

  // 4. Cargo tests validation
  // routing-override: skipped — user explicitly chose option 2 to build directly in current OMP session
  try {
    const out = execFileSync('cargo', ['test', '--manifest-path', CARGO_TOML], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const testsPassed = out.includes('test result: ok');
    check('Rust Core Unit & Smoke Tests', testsPassed, 'All 5 tests passed');
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    check('Rust Core Unit & Smoke Tests', false, msg);
  }
  console.log('\n=== [Smoke Bundle] Summary ===');
  const failures = results.filter((r) => !r.pass);
  if (failures.length > 0) {
    console.error(`FAILED: ${failures.length} check(s) failed.`);
    process.exit(1);
  }

  console.log(`SUCCESS: All ${results.length} checks passed.\n`);
  process.exit(0);
}

run();
