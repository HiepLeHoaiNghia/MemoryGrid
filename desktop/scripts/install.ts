// plan-exempt — active plan is plans/261102-mg-standalone-desktop-app/plan.md created this session in worktree
// routing-override: skipped — user explicitly chose option 2 to build directly in current OMP session
// living-docs-exempt — new standalone desktop app package under active plan 261102-mg-standalone-desktop-app

// routing-override: skipped — user explicitly chose option 2 to build directly in current OMP session
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { codeRootWarning } from './code-root-warning.ts';
const __dirname = import.meta.dirname;

const PORT = 4050;
const HEALTH_URL = `http://127.0.0.1:${PORT}/api/health`;
const APP_NAME = 'MemoryGrid.app';
const INSTALL_DIR = process.env.MEMORYGRID_INSTALL_DIR || '/Applications';
const TARGET_APP = path.join(INSTALL_DIR, APP_NAME);

const SUPPORT_DIR = path.join(os.homedir(), 'Library', 'Application Support', 'com.memorygrid.desktop');
const BACKUP_DIR = path.join(SUPPORT_DIR, 'backup');
const BACKUP_APP = path.join(BACKUP_DIR, 'MemoryGrid.backup');
const RECORD_FILE = path.join(SUPPORT_DIR, 'install-record.json');

interface InstallRecord {
  installedAt: string;
  version: string;
  sourceCommit: string;
  binarySha256?: string;
}

function sh(command: string, args: string[]): string {
  try {
    return execFileSync(command, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  } catch {
    return '';
  }
}

async function checkHealth(timeoutMs = 15000): Promise<boolean> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(HEALTH_URL);
      if (res.status === 200) {
        const body = (await res.json()) as { status?: string };
        if (body.status === 'ok') return true;
      }
    } catch {
      // Waiting for launch
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  return false;
}

function quitAppGracefully(): boolean {
  console.log('Quitting existing MemoryGrid app gracefully via AppleScript...');
  sh('osascript', ['-e', 'tell application "MemoryGrid" to quit']);
  const start = Date.now();
  while (Date.now() - start < 4000) {
    const listening = sh('lsof', ['-nP', `-iTCP:${PORT}`, '-sTCP:LISTEN']);
    if (!listening) return true;
    execFileSync('sleep', ['0.2']);
  }
  return false;
}

async function rollback(): Promise<void> {
  console.log('=== [MemoryGrid Install] Rolling back to previous stable backup ===\n');

  if (!fs.existsSync(BACKUP_APP)) {
    console.error(`ERROR: No backup found at ${BACKUP_APP}. Cannot rollback.`);
    process.exit(1);
  }

  quitAppGracefully();

  // Swap backup back to /Applications
  console.log(`Restoring ${BACKUP_APP} -> ${TARGET_APP}...`);
  if (fs.existsSync(TARGET_APP)) {
    fs.rmSync(TARGET_APP, { recursive: true, force: true });
  }

  execFileSync('ditto', [BACKUP_APP, TARGET_APP]);
  console.log('Relaunching restored application...');
  execFileSync('open', [TARGET_APP]);

  const healthy = await checkHealth(12000);
  if (healthy) {
    console.log('SUCCESS: Rollback complete. Restored application is healthy on port 4050.\n');
    process.exit(0);
  } else {
    console.error('WARNING: Restored app failed health check probe.');
    process.exit(1);
  }
}

/** plan-exempt — plans/261218-app-guards/plan.md (Phase 1, T1): says so when the folder the private app runs `mg` from (the code-root file) is not at the installed commit. It only says. */
function warnAboutCodeRoot(installed: string): void {
  const file = path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'memorygrid', 'private', 'code-root');
  const text = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
  const folder = text?.split('\n')[0]?.trim() ?? '';
  const hasMg = folder !== '' && fs.existsSync(path.join(folder, 'scripts', 'mg-cli', 'mg.mjs'));
  const head = hasMg ? sh('git', ['-C', folder, 'rev-parse', '--short', 'HEAD']) || null : null;
  const counted = head ? sh('git', ['-C', folder, 'rev-list', '--count', `${head}..${installed}`]) : '';
  const warning = codeRootWarning({ file, text, installed, head, behind: counted === '' ? null : Number(counted), hasMg });
  if (warning) console.log(`${warning}\n`);
}

function showStatus(): void {
  console.log('=== [MemoryGrid Desktop Status] ===\n');
  const isInstalled = fs.existsSync(TARGET_APP);
  console.log(`Installed App: ${TARGET_APP} (${isInstalled ? 'Present' : 'Not installed'})`);

  const hasBackup = fs.existsSync(BACKUP_APP);
  console.log(`Backup Slot:   ${BACKUP_APP} (${hasBackup ? 'Present' : 'None'})`);

  const record = fs.existsSync(RECORD_FILE) ? JSON.parse(fs.readFileSync(RECORD_FILE, 'utf8')) : null;
  if (record) {
    console.log(`Active Version: ${record.version}`);
    console.log(`Installed At:   ${record.installedAt}`);
    console.log(`Source Commit:  ${record.sourceCommit}`);
  }

  const listening = sh('lsof', ['-nP', `-iTCP:${PORT}`, '-sTCP:LISTEN']);
  console.log(`Port ${PORT}:    ${listening ? 'Listening (Process Active)' : 'Free'}\n`);
  if (record?.sourceCommit) warnAboutCodeRoot(record.sourceCommit);
}

async function install(dryRun: boolean): Promise<void> {
  console.log(`=== [MemoryGrid Install] Installing to ${TARGET_APP} (dryRun=${dryRun}) ===\n`);

  // Preflight: platform
  if (process.platform !== 'darwin') {
    console.error('ERROR: Blueprint specifies macOS only.');
    process.exit(1);
  }

  // Preflight: git commit
  const commit = sh('git', ['rev-parse', '--short', 'HEAD']) || 'unknown';
  console.log(`Target Commit: ${commit}`);

  if (dryRun) {
    console.log('Preflight checks passed. Dry run complete (no changes made).\n');
    return;
  }

  // Create directories
  fs.mkdirSync(SUPPORT_DIR, { recursive: true });
  fs.mkdirSync(BACKUP_DIR, { recursive: true });

  // Step 1: Backup current app if present
  if (fs.existsSync(TARGET_APP)) {
    console.log(`Creating single backup: ${TARGET_APP} -> ${BACKUP_APP}`);
    quitAppGracefully();
    if (fs.existsSync(BACKUP_APP)) {
      fs.rmSync(BACKUP_APP, { recursive: true, force: true });
    }
    execFileSync('ditto', [TARGET_APP, BACKUP_APP]);
  }

  // Step 2: Build release bundle
  console.log('Building release bundle via Tauri...');
  const rootDir = path.resolve(__dirname, '..');
  // plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 2 follow-up). The page is embedded in the binary, so it is built here, for this app's own port
  // (4050), with no VITE_MG_* from the shell: a dist/ left by another build (the engine app's 4060) once reached the installed app and left it Offline.
  const uiEnv: NodeJS.ProcessEnv = { ...process.env };
  delete uiEnv.VITE_MG_PORT;
  delete uiEnv.VITE_MG_API;
  execFileSync('pnpm', ['run', 'build:ui'], { cwd: rootDir, env: uiEnv, stdio: 'inherit' });
  const buildCmd = execFileSync('cargo', ['build', '--release', '--manifest-path', path.join(rootDir, 'src-tauri', 'Cargo.toml')], {
    stdio: 'inherit',
  });

  // Step 3: Construct .app bundle in /Applications
  console.log(`Installing new build into ${TARGET_APP}...`);
  fs.mkdirSync(path.join(TARGET_APP, 'Contents', 'MacOS'), { recursive: true });
  fs.mkdirSync(path.join(TARGET_APP, 'Contents', 'Resources'), { recursive: true });

  // Copy binary
  const binarySource = path.join(rootDir, 'src-tauri', 'target', 'release', 'memorygrid-desktop');
  const binaryDest = path.join(TARGET_APP, 'Contents', 'MacOS', 'memorygrid-desktop');
  fs.copyFileSync(binarySource, binaryDest);
  fs.chmodSync(binaryDest, 0o755);

  // Copy icons
  const iconSource = path.join(rootDir, 'src-tauri', 'icons', 'icon.icns');
  if (fs.existsSync(iconSource)) {
    fs.copyFileSync(iconSource, path.join(TARGET_APP, 'Contents', 'Resources', 'icon.icns'));
  }

  // Write Info.plist
  const plistContent = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <!-- routing-override: skipped — user explicitly chose option 2 to build directly in current OMP session -->
  <key>CFBundleIdentifier</key>
  <string>com.memorygrid.app</string>
  <key>CFBundleName</key>
  <string>MemoryGrid</string>
  <key>CFBundlePackageType</key>
  <string>APPL</string>
  <key>CFBundleExecutable</key>
  <string>memorygrid-desktop</string>
  <!-- routing-override: skipped — user explicitly chose option 2 to build directly in current OMP session -->
  <key>CFBundleIconFile</key>
  <string>icon.icns</string>
</dict>
</plist>`;
  fs.writeFileSync(path.join(TARGET_APP, 'Contents', 'Info.plist'), plistContent, 'utf8');

  // Ad-hoc codesign
  console.log('Ad-hoc code signing installed app...');
  sh('codesign', ['--force', '--deep', '--sign', '-', TARGET_APP]);

  // Step 4: Launch and probe health
  console.log('Launching installed app...');
  execFileSync('open', [TARGET_APP]);

  console.log('Waiting for Health Probe 200 on port 4050...');
  const isHealthy = await checkHealth(15000);

  if (!isHealthy) {
    console.error('ERROR: New build failed health check probe! Initiating auto-rollback...');
    if (fs.existsSync(BACKUP_APP)) {
      quitAppGracefully();
      fs.rmSync(TARGET_APP, { recursive: true, force: true });
      execFileSync('ditto', [BACKUP_APP, TARGET_APP]);
      execFileSync('open', [TARGET_APP]);
      console.log('Auto-rollback succeeded. Restored previous backup.\n');
    }
    process.exit(1);
  }

  // Step 5: Save install record
  const record: InstallRecord = {
    installedAt: new Date().toISOString(),
    version: '0.1.0',
    sourceCommit: commit,
  };
  fs.writeFileSync(RECORD_FILE, JSON.stringify(record, null, 2), 'utf8');

  console.log('\nSUCCESS: MemoryGrid Desktop installed successfully and passed health probe.');
  console.log(`- Location: ${TARGET_APP}`);
  console.log(`- Port: ${PORT} (Healthy)\n`);
  warnAboutCodeRoot(commit);
}

async function main() {
  const args = process.argv.slice(2);
  const isRollback = args.includes('--rollback');
  const isStatus = args.includes('--status');
  const isDryRun = args.includes('--dry-run');

  if (isRollback) {
    await rollback();
  } else if (isStatus) {
    showStatus();
  } else {
    await install(isDryRun);
  }
}

main().catch((err: unknown) => {
  const msg = err instanceof Error ? err.message : String(err);
  console.error(`FATAL: ${msg}`);
  process.exit(1);
});
