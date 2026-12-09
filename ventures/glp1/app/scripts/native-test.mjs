// Runs the iOS XCUITest smoke suite on the iPhone 17 Simulator via xcodebuild.
// Uses the dedicated UITest configuration (bundle ID com.example.glp1companion.uitest) so any
// manually installed com.example.glp1companion app on the same simulator keeps its data intact.
// Keeps build/result artifacts in ios/DerivedData/ and exports screenshots to ios/test-shots/ (both gitignored).
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync } from 'node:fs';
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
const resultBundleMain = join(derivedData, 'TestResults-main.xcresult');
const resultBundleDeny = join(derivedData, 'TestResults-deny.xcresult');
const resultBundleDynamicType = join(derivedData, 'TestResults-ax5.xcresult');
const attachmentsTmp = join(derivedData, 'TestResultAttachments');
const shotsDir = join(iosDir, 'test-shots');

const UITEST_BUNDLE_ID = 'com.example.glp1companion.uitest';
const simulatorName = process.env.IOS_SIMULATOR || 'iPhone 17';

const EXPECTED_TESTS = [
  { scenario: '01', name: 'test01_setupUSZepboundReachesToday' },
  { scenario: '02', name: 'test02_logShotWeightVisibleOnTodayAndTrendsCurve' },
  { scenario: '03', name: 'test03_loggedDataPersistsAcrossRelaunch' },
  { scenario: '04', name: 'test04_questionsChestPainShowsAlertAndDismisses' },
  { scenario: '05', name: 'test05_questionsCrisisShowsCrisisCard' },
  { scenario: '06', name: 'test06_questionsDoseQuestionSavedWithoutAlert' },
  { scenario: '07', name: 'test07_warningSignsSheetOpensScrollsAndCloses' },
  { scenario: '08', name: 'test08_keyboardKeepsQuestionInputAndAddVisibleAndTappable' },
  { scenario: '09', name: 'test09_phoneRemindersAllowShowsNext' },
  { scenario: '10', name: 'test10_phoneRemindersTurnOffRestoresToggle' },
  { scenario: '11', name: 'test11_phoneRemindersDenyShowsDeniedAndStaysOff' },
  { scenario: '12', name: 'test12_phoneRemindersStopCourseDisablesAndResumeStaysOff' },
  { scenario: '13', name: 'test13_exportBackupOpensShareSheetAndDismisses' },
  { scenario: '14', name: 'test14_exportCsvOpensShareSheetAndDismisses' },
  { scenario: '15', name: 'test15_exportCalendarOpensShareSheetAndDismisses' },
  { scenario: '16', name: 'test16_alertAndCrisisFocusTitleAndBlockBackground' },
  { scenario: '17', name: 'test17_largestDynamicTypeAlertCrisisAndGuide' },
  { scenario: '18', name: 'test18_privacyPolicySheetOpensScrollsAndCloses' },
];

const BATCH_DENY_NAMES = new Set(['test11_phoneRemindersDenyShowsDeniedAndStaysOff']);
const BATCH_AX5_NAMES = new Set(['test17_largestDynamicTypeAlertCrisisAndGuide']);
const BATCH_MAIN_TESTS = EXPECTED_TESTS
  .filter((t) => !BATCH_DENY_NAMES.has(t.name) && !BATCH_AX5_NAMES.has(t.name))
  .map((t) => `AppUITests/AppUITests/${t.name}`);
const BATCH_DENY_TESTS = EXPECTED_TESTS
  .filter((t) => BATCH_DENY_NAMES.has(t.name))
  .map((t) => `AppUITests/AppUITests/${t.name}`);
const BATCH_AX5_TESTS = EXPECTED_TESTS
  .filter((t) => BATCH_AX5_NAMES.has(t.name))
  .map((t) => `AppUITests/AppUITests/${t.name}`);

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

// iOS Simulator WKWebView (WebContent XPC) inherits the macOS host's /etc/localtime and ignores
// per-process TZ overrides. Verify up front that the host system time zone is a US time zone
// (matching regionFromTz in src/core/triage.ts) so US emergency-number tests (911/988) never
// silently depend on an unexpected time zone.
function readSystemTimeZone() {
  try {
    const resolved = realpathSync('/etc/localtime');
    const marker = '/zoneinfo/';
    const idx = resolved.indexOf(marker);
    if (idx !== -1) {
      return resolved.slice(idx + marker.length);
    }
  } catch {
    // Fall through to Intl detection without TZ env override.
  }
  return Intl.DateTimeFormat().resolvedOptions().timeZone || '';
}

function isUSTimeZone(tz) {
  return tz.startsWith('America/') || tz.startsWith('US/') || tz === 'Pacific/Honolulu';
}

const systemTz = readSystemTimeZone();
if (!isUSTimeZone(systemTz)) {
  fail(
    `cannot run US emergency-number tests in system time zone "${systemTz || 'unknown'}". ` +
      'iOS Simulator WKWebView inherits macOS /etc/localtime and ignores per-process TZ overrides. ' +
      'Switch macOS System Settings -> Time Zone to a US time zone (e.g. America/Los_Angeles or America/New_York) and retry.',
  );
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
// Run cap copy non-interactively so Capacitor CLI never writes user sysconfig.json or sends telemetry.
if (!webAssetsMatch(distLaunchDir, webPublicDir)) {
  const copyRes = spawnSync('pnpm', ['exec', 'cap', 'copy', 'ios'], {
    stdio: ['ignore', 'inherit', 'inherit'],
    cwd: appRoot,
    env: { ...process.env, CI: 'true' },
  });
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
console.log(`native:test: using simulator "${sim.name}" (${sim.state}, system time zone ${systemTz})`);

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

// Keep the on-screen software keyboard expanded inside this simulator even if the host machine has
// "Connect Hardware Keyboard" enabled, without modifying host-wide Simulator.app preferences.
function readSimKeyboardAutoMinimize(udid) {
  const res = spawnSync(
    'xcrun',
    ['simctl', 'spawn', udid, 'defaults', 'read', 'com.apple.keyboard.preferences', 'AutomaticMinimizationEnabled'],
    { encoding: 'utf8', cwd: appRoot },
  );
  if (res.status !== 0) return null;
  const trimmed = (res.stdout || '').trim();
  if (trimmed === '1' || trimmed.toLowerCase() === 'true') return true;
  if (trimmed === '0' || trimmed.toLowerCase() === 'false') return false;
  return null;
}

function writeSimKeyboardAutoMinimize(udid, value) {
  if (value === null) {
    spawnSync(
      'xcrun',
      ['simctl', 'spawn', udid, 'defaults', 'delete', 'com.apple.keyboard.preferences', 'AutomaticMinimizationEnabled'],
      { stdio: 'ignore', cwd: appRoot },
    );
    return;
  }
  spawnSync(
    'xcrun',
    ['simctl', 'spawn', udid, 'defaults', 'write', 'com.apple.keyboard.preferences', 'AutomaticMinimizationEnabled', '-bool', value ? 'true' : 'false'],
    { stdio: 'ignore', cwd: appRoot },
  );
}

const AX5_CONTENT_SIZE = 'accessibility-extra-extra-extra-large';

function readSimContentSize(udid) {
  const res = spawnSync('xcrun', ['simctl', 'ui', udid, 'content_size'], { encoding: 'utf8', cwd: appRoot });
  if (res.status !== 0) return null;
  const val = (res.stdout || '').trim();
  return val && val !== 'unknown' && val !== 'unsupported' ? val : null;
}

function setSimContentSize(udid, value, { required = false } = {}) {
  if (!value) {
    if (required) throw new Error('missing target simulator content_size');
    return;
  }
  const res = spawnSync('xcrun', ['simctl', 'ui', udid, 'content_size', value], {
    encoding: 'utf8',
    cwd: appRoot,
  });
  if (res.status !== 0) {
    const detail = (res.stderr || res.stdout || `exit ${res.status}`).trim();
    if (required) throw new Error(`failed to set simulator content_size to "${value}": ${detail}`);
    console.warn(`native:test: warning: failed to restore simulator content_size to "${value}": ${detail}`);
    return;
  }
  if (required) {
    const actual = readSimContentSize(udid);
    if (actual !== value) {
      throw new Error(`simulator content_size did not switch to "${value}" (read back "${actual ?? 'unknown'}")`);
    }
  }
}

rmSync(resultBundle, { recursive: true, force: true });
rmSync(resultBundleMain, { recursive: true, force: true });
rmSync(resultBundleDeny, { recursive: true, force: true });
rmSync(resultBundleDynamicType, { recursive: true, force: true });
rmSync(attachmentsTmp, { recursive: true, force: true });
rmSync(shotsDir, { recursive: true, force: true });
mkdirSync(shotsDir, { recursive: true });

// Resets notification authorization back to notDetermined for the dedicated UITest bundle only.
// Never touches com.example.glp1companion.
function resetUITestBundlePermissions(udid) {
  spawnSync('xcrun', ['simctl', 'uninstall', udid, UITEST_BUNDLE_ID], { stdio: 'ignore', cwd: appRoot });
}

const commonXcodeArgs = [
  '-project',
  project,
  '-scheme',
  'App',
  '-configuration',
  'UITest',
  '-sdk',
  'iphonesimulator',
  '-destination',
  `platform=iOS Simulator,id=${sim.udid}`,
  '-derivedDataPath',
  derivedData,
  'ONLY_ACTIVE_ARCH=YES',
  'CODE_SIGN_IDENTITY=-',
  'CODE_SIGNING_REQUIRED=NO',
  'DEVELOPMENT_TEAM=',
];

const previousAutoMinimize = readSimKeyboardAutoMinimize(sim.udid);
const previousContentSize = readSimContentSize(sim.udid);
let buildStatus = 0;
let mainRunStatus = 0;
let denyRunStatus = 0;
let ax5RunStatus = 0;
let ax5SetupError = null;
let elapsedSec = '0.0';
const startedAt = Date.now();
try {
  writeSimKeyboardAutoMinimize(sim.udid, false);

  const buildRun = spawnSync('xcodebuild', [...commonXcodeArgs, 'build-for-testing'], {
    stdio: 'inherit',
    cwd: appRoot,
  });
  buildStatus = buildRun.status ?? 1;

  if (buildStatus === 0) {
    // Batch 1 (tests 01..10, 12..16, 18): fresh notification authorization state so test09 sees the system prompt.
    resetUITestBundlePermissions(sim.udid);
    const mainRun = spawnSync(
      'xcodebuild',
      [
        ...commonXcodeArgs,
        '-resultBundlePath',
        resultBundleMain,
        ...BATCH_MAIN_TESTS.map((id) => `-only-testing:${id}`),
        'test-without-building',
      ],
      { stdio: 'inherit', cwd: appRoot },
    );
    mainRunStatus = mainRun.status ?? 1;

    // Batch 2 (test 11): reset UITest bundle again so test11 also sees the real system prompt and taps Don't Allow.
    resetUITestBundlePermissions(sim.udid);
    const denyRun = spawnSync(
      'xcodebuild',
      [
        ...commonXcodeArgs,
        '-resultBundlePath',
        resultBundleDeny,
        ...BATCH_DENY_TESTS.map((id) => `-only-testing:${id}`),
        'test-without-building',
      ],
      { stdio: 'inherit', cwd: appRoot },
    );
    denyRunStatus = denyRun.status ?? 1;

    // Batch 3 (test 17): largest accessibility Dynamic Type (AX5), verified and restored in finally.
    try {
      setSimContentSize(sim.udid, AX5_CONTENT_SIZE, { required: true });
    } catch (err) {
      ax5SetupError = err instanceof Error ? err.message : String(err);
      ax5RunStatus = 1;
    }
    if (!ax5SetupError) {
      const ax5Run = spawnSync(
        'xcodebuild',
        [
          ...commonXcodeArgs,
          '-resultBundlePath',
          resultBundleDynamicType,
          ...BATCH_AX5_TESTS.map((id) => `-only-testing:${id}`),
          'test-without-building',
        ],
        { stdio: 'inherit', cwd: appRoot },
      );
      ax5RunStatus = ax5Run.status ?? 1;
    }
  }

  elapsedSec = ((Date.now() - startedAt) / 1000).toFixed(1);
} finally {
  setSimContentSize(sim.udid, previousContentSize || 'large');
  writeSimKeyboardAutoMinimize(sim.udid, previousAutoMinimize);
}

if (ax5SetupError) {
  fail(ax5SetupError);
}

if (buildStatus !== 0) {
  process.exit(buildStatus);
}

const existingBundles = [resultBundleMain, resultBundleDeny, resultBundleDynamicType].filter((p) => existsSync(p));
if (existingBundles.length >= 2) {
  const mergeRes = spawnSync(
    'xcrun',
    ['xcresulttool', 'merge', ...existingBundles, '--output-path', resultBundle],
    { encoding: 'utf8', cwd: appRoot },
  );
  if (mergeRes.status !== 0) {
    fail(`failed to merge result bundles: ${(mergeRes.stderr || mergeRes.stdout || `exit ${mergeRes.status}`).trim()}`);
  }
} else if (existingBundles.length === 1) {
  cpSync(existingBundles[0], resultBundle, { recursive: true });
}

const testRun = { status: mainRunStatus !== 0 ? mainRunStatus : denyRunStatus !== 0 ? denyRunStatus : ax5RunStatus };

function cleanScreenshotName(suggestedName, exportedFileName) {
  const ext = extname(exportedFileName || suggestedName) || '.png';
  const base = (suggestedName || exportedFileName || '').replace(/\.[^.]+$/, '');
  // Match our explicit scenario attachments ("01-...", "02-...", etc.) and strip Xcode's suffix.
  const match = base.match(/^(\d{2}-[a-z0-9-]+?)(?:_\d+_[0-9A-F-]+)?$/i);
  if (!match) return null;
  return `${match[1]}${ext}`;
}

function isNonEmptyImageFile(filePath) {
  if (!existsSync(filePath)) return false;
  const st = statSync(filePath);
  if (!st.isFile() || st.size < 16) return false;
  const header = readFileSync(filePath).subarray(0, 8);
  const isPng =
    header[0] === 0x89 &&
    header[1] === 0x50 &&
    header[2] === 0x4e &&
    header[3] === 0x47 &&
    header[4] === 0x0d &&
    header[5] === 0x0a &&
    header[6] === 0x1a &&
    header[7] === 0x0a;
  const isJpeg = header[0] === 0xff && header[1] === 0xd8 && header[2] === 0xff;
  return isPng || isJpeg;
}

function exportScreenshots() {
  if (!existsSync(resultBundle)) {
    return { ok: false, files: [], error: 'result bundle missing' };
  }
  mkdirSync(attachmentsTmp, { recursive: true });
  const exp = spawnSync(
    'xcrun',
    ['xcresulttool', 'export', 'attachments', '--path', resultBundle, '--output-path', attachmentsTmp],
    { encoding: 'utf8', cwd: appRoot },
  );
  if (exp.status !== 0) {
    return { ok: false, files: [], error: (exp.stderr || exp.stdout || `exit ${exp.status}`).trim() };
  }
  const manifestPath = join(attachmentsTmp, 'manifest.json');
  if (!existsSync(manifestPath)) {
    return { ok: false, files: [], error: 'attachment manifest.json missing' };
  }

  let manifest;
  try {
    manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  } catch (err) {
    return { ok: false, files: [], error: `failed to parse attachment manifest.json: ${err.message}` };
  }
  const entries = Array.isArray(manifest) ? manifest : [];
  const exported = [];
  for (const testEntry of entries) {
    for (const att of testEntry.attachments || []) {
      const targetName = cleanScreenshotName(att.suggestedHumanReadableName, att.exportedFileName);
      if (!targetName) continue;
      const src = join(attachmentsTmp, att.exportedFileName);
      if (!isNonEmptyImageFile(src)) continue;
      const dst = join(shotsDir, targetName);
      cpSync(src, dst);
      if (isNonEmptyImageFile(dst)) {
        exported.push(targetName);
      }
    }
  }
  return { ok: true, files: [...new Set(exported)].sort(), error: null };
}

function readTestCases() {
  if (!existsSync(resultBundle)) {
    return { ok: false, cases: new Map(), allCases: [], error: 'result bundle missing' };
  }
  const res = spawnSync(
    'xcrun',
    ['xcresulttool', 'get', 'test-results', 'tests', '--path', resultBundle],
    { encoding: 'utf8', cwd: appRoot },
  );
  if (res.status !== 0) {
    return { ok: false, cases: new Map(), allCases: [], error: (res.stderr || res.stdout || `exit ${res.status}`).trim() };
  }
  let parsed;
  try {
    parsed = JSON.parse(res.stdout);
  } catch (err) {
    return { ok: false, cases: new Map(), allCases: [], error: `failed to parse test-results JSON: ${err.message}` };
  }

  const casesByName = new Map();
  const allCases = [];
  function walk(nodes) {
    for (const node of nodes || []) {
      if (node.nodeType === 'Test Case') {
        const cleanName = String(node.name || '').replace(/\(\)$/, '');
        const cleanIdentifier = String(node.nodeIdentifier || cleanName).replace(/\(\)$/, '');
        const entry = {
          name: cleanName,
          identifier: cleanIdentifier,
          result: node.result || 'unknown',
          durationInSeconds: node.durationInSeconds ?? null,
        };
        allCases.push(entry);
        const list = casesByName.get(cleanName) || [];
        list.push(entry);
        casesByName.set(cleanName, list);
      }
      if (Array.isArray(node.children)) {
        walk(node.children);
      }
    }
  }
  walk(parsed.testNodes);
  return { ok: true, casesByName, allCases, error: null };
}

const shotResult = exportScreenshots();
const testResult = readTestCases();

if (shotResult.files.length > 0) {
  console.log(
    `native:test: exported ${shotResult.files.length} screenshot(s) to ${relative(appRoot, shotsDir)}: ${shotResult.files.join(', ')}`,
  );
} else if (!shotResult.ok) {
  console.error(`native:test: attachment export failed: ${shotResult.error}`);
}

if (testResult.ok) {
  const passed = testResult.allCases.filter((c) => c.result === 'Passed').length;
  const failed = testResult.allCases.filter((c) => c.result === 'Failed').length;
  const skipped = testResult.allCases.filter((c) => c.result === 'Skipped').length;
  const other = testResult.allCases.length - passed - failed - skipped;
  console.log(
    `native:test: summary: ${passed} passed, ${failed} failed, ${skipped} skipped${other ? `, ${other} other` : ''} (total ${testResult.allCases.length}) in ${elapsedSec}s`,
  );
} else {
  console.error(`native:test: could not read test results: ${testResult.error}`);
  console.log(`native:test: finished in ${elapsedSec}s`);
}

if (testRun.status !== 0) {
  process.exit(testRun.status ?? 1);
}

if (!testResult.ok) {
  fail(`could not verify test results by method name: ${testResult.error}`);
}

const badTests = [];
for (const expected of EXPECTED_TESTS) {
  const runs = (testResult.casesByName.get(expected.name) || []).filter(
    (entry) => entry.identifier === `AppUITests/${expected.name}` || entry.identifier === expected.name,
  );
  if (runs.length === 0) {
    badTests.push(`${expected.name} (missing)`);
  } else if (runs.some((entry) => entry.result !== 'Passed')) {
    const statuses = [...new Set(runs.map((entry) => entry.result))].join('/');
    badTests.push(`${expected.name} (${statuses})`);
  }
}
const unexpectedFailures = testResult.allCases
  .filter((c) => c.result !== 'Passed')
  .map((c) => `${c.name} (${c.result})`);

if (badTests.length > 0 || unexpectedFailures.length > 0) {
  const details = [...new Set([...badTests, ...unexpectedFailures])].join(', ');
  fail(`expected all ${EXPECTED_TESTS.length} named UI tests to pass: ${details}`);
}

if (!shotResult.ok) {
  fail(`screenshot export failed: ${shotResult.error}`);
}

const missingScenarios = [];
for (const { scenario } of EXPECTED_TESTS) {
  const hasValidShot = shotResult.files.some(
    (name) => name.startsWith(`${scenario}-`) && isNonEmptyImageFile(join(shotsDir, name)),
  );
  if (!hasValidShot) {
    missingScenarios.push(scenario);
  }
}

if (missingScenarios.length > 0) {
  fail(`missing non-empty exported screenshot(s) for scenario(s): ${missingScenarios.join(', ')}`);
}
