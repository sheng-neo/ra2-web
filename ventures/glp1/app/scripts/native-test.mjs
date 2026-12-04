// Runs the iOS XCUITest smoke suite on the iPhone 17 Simulator via xcodebuild.
// Keeps build/result artifacts in ios/DerivedData/ and exports screenshots to ios/test-shots/ (both gitignored).
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { extname, join, relative } from 'node:path';

const appRoot = process.cwd();
const iosDir = join(appRoot, 'ios');
const project = join(iosDir, 'App', 'App.xcodeproj');
const distLaunchDir = join(appRoot, 'dist-launch');
const webPublicDir = join(iosDir, 'App', 'App', 'public');
const webIndex = join(webPublicDir, 'index.html');
const capConfig = join(iosDir, 'App', 'App', 'capacitor.config.json');
const derivedData = join(iosDir, 'DerivedData');
const resultBundle = join(derivedData, 'TestResults.xcresult');
const attachmentsTmp = join(derivedData, 'TestResultAttachments');
const shotsDir = join(iosDir, 'test-shots');

const bundleId = 'com.example.glp1companion';
const simulatorName = process.env.IOS_SIMULATOR || 'iPhone 17';
const arch = process.arch === 'arm64' ? 'arm64' : 'x86_64';

function fail(msg) {
  console.error(`native:test: ${msg}`);
  process.exit(1);
}

if (!existsSync(project)) {
  fail('ios/App/App.xcodeproj not found.');
}

if (!existsSync(webIndex) || !existsSync(capConfig)) {
  fail('iOS web assets are not synced (missing ios/App/App/public/index.html or capacitor.config.json). Run "pnpm native:sync" first.');
}

if (!existsSync(join(distLaunchDir, 'index.html'))) {
  fail('dist-launch/index.html not found. Run "pnpm native:sync" first.');
}

const CAP_GENERATED_PUBLIC_FILES = new Set(['cordova.js', 'cordova_plugins.js']);

function collectFiles(rootDir, baseDir = rootDir, ignoreRootFiles = null) {
  const entries = new Map();
  for (const name of readdirSync(rootDir).sort()) {
    const full = join(rootDir, name);
    const rel = relative(baseDir, full);
    if (ignoreRootFiles && ignoreRootFiles.has(rel)) continue;
    const st = statSync(full);
    if (st.isDirectory()) {
      for (const [k, v] of collectFiles(full, baseDir, ignoreRootFiles)) entries.set(k, v);
    } else if (st.isFile()) {
      entries.set(rel, readFileSync(full));
    }
  }
  return entries;
}

function webAssetsMatch(dirA, dirB) {
  const a = collectFiles(dirA);
  const b = collectFiles(dirB, dirB, CAP_GENERATED_PUBLIC_FILES);
  if (a.size !== b.size) return false;
  for (const [k, bufA] of a) {
    const bufB = b.get(k);
    if (!bufB || !bufA.equals(bufB)) return false;
  }
  return true;
}

// Keep ios/App/App/public aligned with dist-launch if dist-launch was replaced after native:sync.
if (!webAssetsMatch(distLaunchDir, webPublicDir)) {
  const copyRes = spawnSync('pnpm', ['exec', 'cap', 'copy', 'ios'], { stdio: 'inherit', cwd: appRoot });
  if (copyRes.status !== 0) {
    fail('failed to copy updated dist-launch into ios/App/App/public via "cap copy ios".');
  }
  console.log('native:test: synced updated dist-launch into ios/App/App/public');
}

function findSimulator(name) {
  const raw = execFileSync('xcrun', ['simctl', 'list', 'devices', 'available', '-j'], {
    encoding: 'utf8',
    cwd: appRoot,
  });
  const parsed = JSON.parse(raw);
  const matches = [];
  for (const [runtime, devices] of Object.entries(parsed.devices || {})) {
    if (!runtime.includes('iOS')) continue;
    for (const d of devices) {
      if (d.isAvailable !== false && d.name === name) {
        matches.push({ runtime, ...d });
      }
    }
  }
  if (!matches.length) {
    fail(`no available iOS Simulator named "${name}".`);
  }
  // Prefer an already-booted match, otherwise the newest iOS runtime.
  matches.sort((a, b) => {
    if (a.state === 'Booted' && b.state !== 'Booted') return -1;
    if (b.state === 'Booted' && a.state !== 'Booted') return 1;
    return b.runtime.localeCompare(a.runtime);
  });
  return matches[0];
}

const sim = findSimulator(simulatorName);
console.log(`native:test: using simulator "${sim.name}" (${sim.state})`);

if (sim.state !== 'Booted') {
  spawnSync('xcrun', ['simctl', 'boot', sim.udid], { stdio: 'inherit', cwd: appRoot });
  const bootStatus = spawnSync('xcrun', ['simctl', 'bootstatus', sim.udid, '-b'], {
    stdio: 'inherit',
    cwd: appRoot,
  });
  if (bootStatus.status !== 0) {
    fail(`failed to boot simulator "${sim.name}".`);
  }
}

// Remove any prior installation so the suite begins from a completely clean state.
spawnSync('xcrun', ['simctl', 'uninstall', sim.udid, bundleId], { stdio: 'ignore', cwd: appRoot });

rmSync(resultBundle, { recursive: true, force: true });
rmSync(attachmentsTmp, { recursive: true, force: true });
rmSync(shotsDir, { recursive: true, force: true });
mkdirSync(shotsDir, { recursive: true });

const startedAt = Date.now();
const xcodeArgs = [
  '-project',
  project,
  '-scheme',
  'App',
  '-configuration',
  'Debug',
  '-sdk',
  'iphonesimulator',
  '-destination',
  `platform=iOS Simulator,id=${sim.udid}`,
  '-derivedDataPath',
  derivedData,
  '-resultBundlePath',
  resultBundle,
  `ARCHS=${arch}`,
  'ONLY_ACTIVE_ARCH=YES',
  'CODE_SIGN_IDENTITY=-',
  'CODE_SIGNING_REQUIRED=NO',
  'DEVELOPMENT_TEAM=',
  '-only-testing:AppUITests',
  'test',
];

const testRun = spawnSync('xcodebuild', xcodeArgs, { stdio: 'inherit', cwd: appRoot });
const elapsedSec = ((Date.now() - startedAt) / 1000).toFixed(1);

function cleanScreenshotName(suggestedName, exportedFileName) {
  const ext = extname(exportedFileName || suggestedName) || '.png';
  const base = (suggestedName || exportedFileName || '').replace(/\.[^.]+$/, '');
  // Match our explicit scenario attachments ("01-...", "02-...", etc.) and strip Xcode's suffix.
  const match = base.match(/^(\d{2}-[a-z0-9-]+?)(?:_\d+_[0-9A-F-]+)?$/i);
  if (!match) return null;
  return `${match[1]}${ext}`;
}

function exportScreenshots() {
  if (!existsSync(resultBundle)) return [];
  mkdirSync(attachmentsTmp, { recursive: true });
  const exp = spawnSync(
    'xcrun',
    ['xcresulttool', 'export', 'attachments', '--path', resultBundle, '--output-path', attachmentsTmp],
    { encoding: 'utf8', cwd: appRoot },
  );
  if (exp.status !== 0) {
    console.warn(`native:test: warning: failed to export attachments: ${exp.stderr || exp.stdout}`);
    return [];
  }
  const manifestPath = join(attachmentsTmp, 'manifest.json');
  if (!existsSync(manifestPath)) return [];

  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  const entries = Array.isArray(manifest) ? manifest : [];
  const exported = [];
  for (const testEntry of entries) {
    for (const att of testEntry.attachments || []) {
      const targetName = cleanScreenshotName(att.suggestedHumanReadableName, att.exportedFileName);
      if (!targetName) continue;
      const src = join(attachmentsTmp, att.exportedFileName);
      if (!existsSync(src)) continue;
      const dst = join(shotsDir, targetName);
      cpSync(src, dst);
      exported.push(targetName);
    }
  }
  return exported.sort();
}

function readTestSummary() {
  if (!existsSync(resultBundle)) return null;
  const res = spawnSync(
    'xcrun',
    ['xcresulttool', 'get', 'test-results', 'summary', '--path', resultBundle],
    { encoding: 'utf8', cwd: appRoot },
  );
  if (res.status !== 0) return null;
  try {
    return JSON.parse(res.stdout);
  } catch {
    return null;
  }
}

const shots = exportScreenshots();
const summary = readTestSummary();

if (shots.length > 0) {
  console.log(`native:test: exported ${shots.length} screenshot(s) to ${relative(appRoot, shotsDir)}: ${shots.join(', ')}`);
}

if (summary) {
  console.log(
    `native:test: summary: ${summary.passedTests ?? 0} passed, ${summary.failedTests ?? 0} failed, ${summary.skippedTests ?? 0} skipped (total ${summary.totalTestCount ?? 0}) in ${elapsedSec}s`,
  );
} else {
  console.log(`native:test: finished in ${elapsedSec}s`);
}

if (testRun.status !== 0) {
  process.exit(testRun.status ?? 1);
}

if (!summary || (summary.passedTests ?? 0) < 8 || (summary.failedTests ?? 0) > 0 || (summary.skippedTests ?? 0) > 0) {
  fail('expected all 8 UI tests to pass with 0 failures and 0 skipped.');
}
