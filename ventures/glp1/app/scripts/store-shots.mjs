// Generates the three iPhone App Store screenshots from the real launch build on iPhone 17 Pro Max.
// Uses sample backup fixtures (ventures/glp1/store/fixtures/), shifts dates dynamically to the
// current US calendar day, fixes the in-app and status-bar clock to 9:41 for repeatability,
// captures via the isolated UITest bundle (com.example.glp1companion.uitest), and composes
// opaque 1320x2868 PNGs into ventures/glp1/store/ios/.
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { extname, join, relative, resolve } from 'node:path';

const appRoot = process.cwd();
const glp1Root = resolve(appRoot, '..');
const iosDir = join(appRoot, 'ios');
const project = join(iosDir, 'App', 'App.xcodeproj');
const distLaunchDir = join(appRoot, 'dist-launch');
const webPublicDir = join(iosDir, 'App', 'App', 'public');
const webIndex = join(webPublicDir, 'index.html');
const capConfig = join(iosDir, 'App', 'App', 'capacitor.config.json');
const derivedData = join(iosDir, 'DerivedData');
const workDir = join(derivedData, 'store-shots');
const rawDir = join(workDir, 'raw');
const attachmentsTmp = join(workDir, 'attachments');
const resultBundle = join(workDir, 'StoreShots.xcresult');

const fixturesDir = join(glp1Root, 'store', 'fixtures');
const weeklyFixturePath = join(fixturesDir, 'weekly-shot.json');
const dailyFixturePath = join(fixturesDir, 'daily-pill.json');
const outputDir = join(glp1Root, 'store', 'ios');

const UITEST_BUNDLE_ID = 'com.example.glp1companion.uitest';
const simulatorName = process.env.IOS_STORE_SIMULATOR || 'iPhone 17 Pro Max';
const TARGET_WIDTH = 1320;
const TARGET_HEIGHT = 2868;

// Exact captions from ventures/glp1/docs/legal/store-listing.md, section 3.
const SHOTS = [
  {
    file: '01-shots-and-pills.png',
    mode: 'dual',
    caption: 'Log shots and pills in one place',
    raws: ['store-01-weekly-today', 'store-01-daily-today'],
  },
  {
    file: '02-no-sign-up.png',
    mode: 'single',
    caption: 'No sign-up. Your records are stored on your phone.',
    raws: ['store-02-setup'],
  },
  {
    file: '03-export-records.png',
    mode: 'single',
    caption: 'Export all your records any time',
    raws: ['store-03-me-export'],
  },
];

const FORBIDDEN_BRANDS = [
  'wegovy',
  'ozempic',
  'zepbound',
  'mounjaro',
  'rybelsus',
  'foundayo',
  'saxenda',
  '诺和盈',
  '诺和泰',
  '穆峰达',
  '信尔美',
  '诺和忻',
  '週纖達',
  '胰妥讚',
  '猛健樂',
  '善纖達',
  '瑞倍適',
];

function fail(msg) {
  console.error(`store:shots: ${msg}`);
  process.exit(1);
}

if (process.env.VITE_COUNT_URL) {
  fail('VITE_COUNT_URL must not be set for store screenshots (free test build stays offline).');
}

if (!existsSync(project)) {
  fail('ios/App/App.xcodeproj not found.');
}
if (!existsSync(webIndex) || !existsSync(capConfig)) {
  fail('iOS web assets are not synced. Run "pnpm native:sync" first.');
}
if (!existsSync(join(distLaunchDir, 'index.html'))) {
  fail('dist-launch/index.html not found. Run "pnpm native:sync" first.');
}
if (!existsSync(weeklyFixturePath) || !existsSync(dailyFixturePath)) {
  fail('missing fixture JSON files under ventures/glp1/store/fixtures/.');
}

// Explicit list of IANA time zones in the 50 US states + DC (from tzdata zone.tab country code "US")
// plus the corresponding legacy IANA "US/*" links. Rejects non-US "America/*" zones such as
// America/Sao_Paulo, America/Toronto, and America/Mexico_City.
const US_TIME_ZONES = new Set([
  'America/New_York',
  'America/Detroit',
  'America/Kentucky/Louisville',
  'America/Kentucky/Monticello',
  'America/Indiana/Indianapolis',
  'America/Indiana/Vincennes',
  'America/Indiana/Winamac',
  'America/Indiana/Marengo',
  'America/Indiana/Petersburg',
  'America/Indiana/Vevay',
  'America/Chicago',
  'America/Indiana/Tell_City',
  'America/Indiana/Knox',
  'America/Menominee',
  'America/North_Dakota/Center',
  'America/North_Dakota/New_Salem',
  'America/North_Dakota/Beulah',
  'America/Denver',
  'America/Boise',
  'America/Phoenix',
  'America/Los_Angeles',
  'America/Anchorage',
  'America/Juneau',
  'America/Sitka',
  'America/Metlakatla',
  'America/Yakutat',
  'America/Nome',
  'America/Adak',
  'Pacific/Honolulu',
  'US/Eastern',
  'US/Central',
  'US/Mountain',
  'US/Pacific',
  'US/Alaska',
  'US/Aleutian',
  'US/Arizona',
  'US/East-Indiana',
  'US/Hawaii',
  'US/Indiana-Starke',
  'US/Michigan',
]);

function readSystemTimeZone() {
  try {
    const resolved = realpathSync('/etc/localtime');
    const marker = '/zoneinfo/';
    const idx = resolved.indexOf(marker);
    if (idx !== -1) return resolved.slice(idx + marker.length);
  } catch {
    // Fall back to Intl detection.
  }
  return Intl.DateTimeFormat().resolvedOptions().timeZone || '';
}

function isUSTimeZone(tz) {
  return US_TIME_ZONES.has(tz);
}

const envTz = (process.env.TZ || '').trim().replace(/^:/, '');
if (envTz && !isUSTimeZone(envTz)) {
  fail(
    `cannot generate US store screenshots with TZ="${envTz}" (not a US time zone). ` +
      'Unset TZ and switch macOS Time Zone to a US time zone (for example America/Los_Angeles or America/New_York).',
  );
}

const systemTz = readSystemTimeZone();
if (!isUSTimeZone(systemTz)) {
  fail(
    `cannot generate US store screenshots in system time zone "${systemTz || 'unknown'}" (not a US time zone). ` +
      'Switch macOS Time Zone to a US time zone (for example America/Los_Angeles or America/New_York) and retry.',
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

// Verify dist-launch is clean (offline, no source maps) and synced into ios/App/App/public.
const launchCheck = spawnSync('node', [join(appRoot, 'scripts', 'check-launch.mjs')], {
  encoding: 'utf8',
  cwd: appRoot,
  env: { ...process.env, VITE_COUNT_URL: '' },
});
if (launchCheck.status !== 0 || !(launchCheck.stdout || '').includes('no network calls')) {
  fail(
    `dist-launch must be an offline launch build without VITE_COUNT_URL. Run "pnpm native:sync" first.\n${(launchCheck.stdout || '') + (launchCheck.stderr || '')}`,
  );
}

if (!webAssetsMatch(distLaunchDir, webPublicDir)) {
  const copyRes = spawnSync('pnpm', ['exec', 'cap', 'copy', 'ios'], {
    stdio: ['ignore', 'inherit', 'inherit'],
    cwd: appRoot,
    env: { ...process.env, CI: 'true' },
  });
  if (copyRes.status !== 0) {
    fail('failed to copy dist-launch into ios/App/App/public via "cap copy ios".');
  }
  if (!webAssetsMatch(distLaunchDir, webPublicDir)) {
    fail('ios/App/App/public still does not match dist-launch after "cap copy ios". Run "pnpm native:sync" and retry.');
  }
  console.log('store:shots: synced updated dist-launch into ios/App/App/public');
}

// ── Time zone & dynamic fixture date shifting ────────────────────────────────

const WEEKDAYS = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

function zonedParts(ms, tz) {
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    weekday: 'short',
  });
  const out = {};
  for (const p of fmt.formatToParts(new Date(ms))) out[p.type] = p.value;
  return {
    year: Number(out.year),
    month: Number(out.month),
    day: Number(out.day),
    hour: Number(out.hour) % 24,
    minute: Number(out.minute),
    second: Number(out.second),
    weekday: WEEKDAYS[out.weekday] ?? 0,
  };
}

function tzOffsetMs(ms, tz) {
  const p = zonedParts(ms, tz);
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(ms / 1000) * 1000;
}

function zonedToUtc(year, month, day, hour, minute, tz) {
  const guess = Date.UTC(year, month - 1, day, hour, minute);
  const off1 = tzOffsetMs(guess, tz);
  let t = guess - off1;
  const off2 = tzOffsetMs(t, tz);
  if (off2 !== off1) t = guess - off2;
  return t;
}

function addDays(year, month, day, n) {
  const dt = new Date(Date.UTC(year, month - 1, day + n));
  return {
    year: dt.getUTCFullYear(),
    month: dt.getUTCMonth() + 1,
    day: dt.getUTCDate(),
  };
}

function calendarDayDiff(a, b) {
  return Math.round((Date.UTC(b.year, b.month - 1, b.day) - Date.UTC(a.year, a.month - 1, a.day)) / 86_400_000);
}

function assertNoBrandNamesInJson(jsonText, label) {
  const lower = jsonText.toLowerCase();
  for (const brand of FORBIDDEN_BRANDS) {
    if (lower.includes(brand)) {
      fail(`forbidden brand name "${brand}" found in ${label}`);
    }
  }
}

function shiftFixtureToRunDay(fixturePath, todayParts, tz) {
  const raw = readFileSync(fixturePath, 'utf8');
  assertNoBrandNamesInJson(raw, relative(glp1Root, fixturePath));
  const data = JSON.parse(raw);
  const anchorTz = data.profile?.tz || 'America/Los_Angeles';
  const anchorParts = zonedParts(data.exportedAt, anchorTz);

  const shiftMs = (ms) => {
    if (typeof ms !== 'number') return ms;
    const p = zonedParts(ms, anchorTz);
    const offset = calendarDayDiff(anchorParts, p);
    const target = addDays(todayParts.year, todayParts.month, todayParts.day, offset);
    return zonedToUtc(target.year, target.month, target.day, p.hour, p.minute, tz);
  };

  data.exportedAt = shiftMs(data.exportedAt);
  if (data.profile) {
    data.profile.tz = tz;
    data.profile.onboardedAt = shiftMs(data.profile.onboardedAt);
    if (data.profile.regimen?.schedule?.kind === 'weekly') {
      data.profile.regimen.schedule.weekday = todayParts.weekday;
    }
    if (typeof data.profile.regimen?.stoppedAt === 'number') {
      data.profile.regimen.stoppedAt = shiftMs(data.profile.regimen.stoppedAt);
    }
  }
  for (const rows of Object.values(data.tables || {})) {
    if (!Array.isArray(rows)) continue;
    for (const row of rows) {
      if (row && typeof row === 'object') {
        row.occurredAt = shiftMs(row.occurredAt);
        row.createdAt = shiftMs(row.createdAt);
        row.updatedAt = shiftMs(row.updatedAt);
        row.tz = tz;
      }
    }
  }

  const shifted = JSON.stringify(data);
  assertNoBrandNamesInJson(shifted, `shifted ${relative(glp1Root, fixturePath)}`);
  return shifted;
}

const todayParts = zonedParts(Date.now(), systemTz);
const runDateLabel = `${todayParts.year}-${String(todayParts.month).padStart(2, '0')}-${String(todayParts.day).padStart(2, '0')}`;
const shotNowMs = zonedToUtc(todayParts.year, todayParts.month, todayParts.day, 9, 41, systemTz);
const weeklyShiftedJson = shiftFixtureToRunDay(weeklyFixturePath, todayParts, systemTz);
const dailyShiftedJson = shiftFixtureToRunDay(dailyFixturePath, todayParts, systemTz);

// ── Simulator discovery & state management ───────────────────────────────────

function readDeviceTypeScreenInfo(deviceTypeIdentifier) {
  const raw = execFileSync('xcrun', ['simctl', 'list', 'devicetypes', '-j'], {
    encoding: 'utf8',
    cwd: appRoot,
  });
  const parsed = JSON.parse(raw);
  const dt = (parsed.devicetypes || []).find((entry) => entry.identifier === deviceTypeIdentifier);
  if (!dt) {
    fail(`could not find simulator device type "${deviceTypeIdentifier || 'unknown'}".`);
  }
  const productFamily = dt.productFamily || 'unknown';
  if (productFamily !== 'iPhone') {
    return { productFamily, width: 0, height: 0, deviceTypeName: dt.name || deviceTypeIdentifier };
  }
  const profilePath = dt.bundlePath ? join(dt.bundlePath, 'Contents', 'Resources', 'profile.plist') : '';
  if (!profilePath || !existsSync(profilePath)) {
    fail(`cannot read screen specification for simulator device type "${dt.name || deviceTypeIdentifier}" (missing profile.plist).`);
  }
  const profileRes = spawnSync('plutil', ['-convert', 'json', '-o', '-', profilePath], {
    encoding: 'utf8',
    cwd: appRoot,
  });
  if (profileRes.status !== 0 || !profileRes.stdout) {
    fail(
      `cannot parse screen specification for simulator device type "${dt.name || deviceTypeIdentifier}": ${(profileRes.stderr || profileRes.stdout || '').trim()}`,
    );
  }
  const profile = JSON.parse(profileRes.stdout);
  return {
    productFamily,
    width: Number(profile.mainScreenWidth || 0),
    height: Number(profile.mainScreenHeight || 0),
    deviceTypeName: dt.name || deviceTypeIdentifier,
  };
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
  matches.sort((a, b) => {
    if (a.state === 'Booted' && b.state !== 'Booted') return -1;
    if (b.state === 'Booted' && a.state !== 'Booted') return 1;
    return b.runtime.localeCompare(a.runtime);
  });
  const chosen = matches[0];
  const screen = readDeviceTypeScreenInfo(chosen.deviceTypeIdentifier);
  if (screen.productFamily !== 'iPhone') {
    fail(
      `simulator "${chosen.name}" (${chosen.deviceTypeIdentifier}) is product family "${screen.productFamily}", not an iPhone. ` +
        `Use an iPhone simulator with native screen size ${TARGET_WIDTH}x${TARGET_HEIGHT} (for example "iPhone 17 Pro Max").`,
    );
  }
  if (screen.width !== TARGET_WIDTH || screen.height !== TARGET_HEIGHT) {
    fail(
      `simulator "${chosen.name}" (${chosen.deviceTypeIdentifier}) has native screen size ${screen.width}x${screen.height}, ` +
        `expected ${TARGET_WIDTH}x${TARGET_HEIGHT}. Use an iPhone simulator with native screen size ${TARGET_WIDTH}x${TARGET_HEIGHT} ` +
        '(for example "iPhone 17 Pro Max").',
    );
  }
  return chosen;
}

function readSimulatorState(udid) {
  const raw = execFileSync('xcrun', ['simctl', 'list', 'devices', '-j'], {
    encoding: 'utf8',
    cwd: appRoot,
  });
  const parsed = JSON.parse(raw);
  for (const devices of Object.values(parsed.devices || {})) {
    for (const d of devices) {
      if (d.udid === udid) return d.state || '';
    }
  }
  return '';
}

function readSimAppearance(udid) {
  const res = spawnSync('xcrun', ['simctl', 'ui', udid, 'appearance'], { encoding: 'utf8', cwd: appRoot });
  if (res.status !== 0) {
    throw new Error(
      `failed to read simulator appearance (exit ${res.status}): ${(res.stderr || res.stdout || '').trim()}`,
    );
  }
  const val = (res.stdout || '').trim().toLowerCase();
  if (val !== 'light' && val !== 'dark') {
    throw new Error(`unexpected simulator appearance "${(res.stdout || '').trim()}" (expected "light" or "dark").`);
  }
  return val;
}

function writeSimAppearance(udid, appearance) {
  if (appearance !== 'light' && appearance !== 'dark') {
    throw new Error(`invalid simulator appearance "${appearance}".`);
  }
  const res = spawnSync('xcrun', ['simctl', 'ui', udid, 'appearance', appearance], {
    encoding: 'utf8',
    cwd: appRoot,
  });
  if (res.status !== 0) {
    throw new Error(
      `failed to set simulator appearance to "${appearance}" (exit ${res.status}): ${(res.stderr || res.stdout || '').trim()}`,
    );
  }
}

function overrideSimStatusBar(udid) {
  const res = spawnSync(
    'xcrun',
    [
      'simctl',
      'status_bar',
      udid,
      'override',
      '--time',
      '9:41',
      '--dataNetwork',
      'wifi',
      '--wifiMode',
      'active',
      '--wifiBars',
      '3',
      '--cellularMode',
      'active',
      '--cellularBars',
      '4',
      '--operatorName',
      '',
      '--batteryState',
      'discharging',
      '--batteryLevel',
      '100',
    ],
    { encoding: 'utf8', cwd: appRoot },
  );
  if (res.status !== 0) {
    throw new Error(
      `failed to override simulator status bar (exit ${res.status}): ${(res.stderr || res.stdout || '').trim()}`,
    );
  }
}

function clearSimStatusBar(udid) {
  const res = spawnSync('xcrun', ['simctl', 'status_bar', udid, 'clear'], {
    encoding: 'utf8',
    cwd: appRoot,
  });
  if (res.status !== 0) {
    throw new Error(
      `failed to clear simulator status bar override (exit ${res.status}): ${(res.stderr || res.stdout || '').trim()}`,
    );
  }
}

function bootSimulator(udid, name) {
  const bootRes = spawnSync('xcrun', ['simctl', 'boot', udid], { encoding: 'utf8', cwd: appRoot });
  if (bootRes.status !== 0 && !/Unable to boot device in current state:\s*Booted/i.test(bootRes.stderr || '')) {
    throw new Error(`failed to boot simulator "${name}": ${(bootRes.stderr || bootRes.stdout || '').trim()}`);
  }
  const bootStatus = spawnSync('xcrun', ['simctl', 'bootstatus', udid, '-b'], {
    stdio: 'inherit',
    cwd: appRoot,
  });
  if (bootStatus.status !== 0) {
    throw new Error(`failed to finish booting simulator "${name}" (exit ${bootStatus.status}).`);
  }
}

function shutdownSimulator(udid, name) {
  const res = spawnSync('xcrun', ['simctl', 'shutdown', udid], { encoding: 'utf8', cwd: appRoot });
  if (res.status !== 0 && !/Unable to shutdown device in current state:\s*Shutdown/i.test(res.stderr || '')) {
    throw new Error(`failed to shut down simulator "${name}": ${(res.stderr || res.stdout || '').trim()}`);
  }
}

function rebootSimulator(udid, name) {
  shutdownSimulator(udid, name);
  bootSimulator(udid, name);
}

const LOCALE_PREF_KEYS = [
  'AppleLocale',
  'AppleLanguages',
  'AppleICUForce12HourTime',
  'AppleICUForce24HourTime',
];

const TARGET_LOCALE_PREFS = {
  AppleLocale: { kind: 'string', value: 'en_US' },
  AppleLanguages: { kind: 'array', value: ['en-US'] },
  AppleICUForce12HourTime: { kind: 'bool', value: true },
  AppleICUForce24HourTime: { kind: 'absent' },
};

function decodeXmlEntities(text) {
  return text
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(parseInt(dec, 10)))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

function parsePlistXmlValue(xmlText, key) {
  const plistMatch = xmlText.match(/<plist\b[^>]*>([\s\S]*?)<\/plist>/);
  if (!plistMatch) {
    throw new Error(`unexpected plist XML when reading "${key}".`);
  }
  const body = plistMatch[1].trim();
  if (body === '<true/>') return { kind: 'bool', value: true };
  if (body === '<false/>') return { kind: 'bool', value: false };
  const intMatch = body.match(/^<integer>(-?\d+)<\/integer>$/);
  if (intMatch) return { kind: 'int', value: Number(intMatch[1]) };
  if (body === '<string/>') return { kind: 'string', value: '' };
  const strMatch = body.match(/^<string>([\s\S]*)<\/string>$/);
  if (strMatch) return { kind: 'string', value: decodeXmlEntities(strMatch[1]) };
  if (body === '<array/>') return { kind: 'array', value: [] };
  const arrMatch = body.match(/^<array>([\s\S]*)<\/array>$/);
  if (arrMatch) {
    const items = [];
    const itemRe = /<string\/>|<string>([\s\S]*?)<\/string>/g;
    let m;
    while ((m = itemRe.exec(arrMatch[1])) !== null) {
      items.push(m[1] === undefined ? '' : decodeXmlEntities(m[1]));
    }
    const leftover = arrMatch[1].replace(itemRe, '').trim();
    if (leftover) {
      throw new Error(`unsupported non-string array element in "${key}".`);
    }
    return { kind: 'array', value: items };
  }
  throw new Error(`unsupported plist value type when reading "${key}".`);
}

function readSimLocalePrefs(udid) {
  const exported = spawnSync('xcrun', ['simctl', 'spawn', udid, 'defaults', 'export', '-g', '-'], {
    encoding: 'utf8',
    cwd: appRoot,
  });
  if (exported.status !== 0 || !exported.stdout) {
    throw new Error(
      `failed to export simulator global preferences: ${(exported.stderr || exported.stdout || '').trim()}`,
    );
  }
  const prefs = {};
  for (const key of LOCALE_PREF_KEYS) {
    const extracted = spawnSync('plutil', ['-extract', key, 'xml1', '-o', '-', '-'], {
      input: exported.stdout,
      encoding: 'utf8',
      cwd: appRoot,
    });
    if (extracted.status !== 0) {
      const errText = `${extracted.stderr || ''}${extracted.stdout || ''}`;
      if (/No value at that key path/i.test(errText)) {
        prefs[key] = { kind: 'absent' };
        continue;
      }
      throw new Error(`failed to read simulator preference "${key}": ${errText.trim()}`);
    }
    prefs[key] = parsePlistXmlValue(extracted.stdout, key);
  }
  return prefs;
}

function writeSimLocalePref(udid, key, entry) {
  if (entry.kind === 'absent') {
    const res = spawnSync('xcrun', ['simctl', 'spawn', udid, 'defaults', 'delete', '-g', key], {
      encoding: 'utf8',
      cwd: appRoot,
    });
    if (res.status !== 0 && !/does not exist|not found/i.test(`${res.stderr || ''}${res.stdout || ''}`)) {
      throw new Error(`failed to delete simulator preference "${key}": ${(res.stderr || res.stdout || '').trim()}`);
    }
    return;
  }
  let args;
  if (entry.kind === 'string') {
    args = ['write', '-g', key, '-string', entry.value];
  } else if (entry.kind === 'array') {
    args = ['write', '-g', key, '-array', ...entry.value];
  } else if (entry.kind === 'bool') {
    args = ['write', '-g', key, '-bool', entry.value ? 'true' : 'false'];
  } else if (entry.kind === 'int') {
    args = ['write', '-g', key, '-int', String(entry.value)];
  } else {
    throw new Error(`unsupported simulator preference kind "${entry.kind}" for "${key}".`);
  }
  const res = spawnSync('xcrun', ['simctl', 'spawn', udid, 'defaults', ...args], {
    encoding: 'utf8',
    cwd: appRoot,
  });
  if (res.status !== 0) {
    throw new Error(`failed to write simulator preference "${key}": ${(res.stderr || res.stdout || '').trim()}`);
  }
}

function writeSimLocalePrefs(udid, prefs) {
  for (const key of LOCALE_PREF_KEYS) {
    writeSimLocalePref(udid, key, prefs[key]);
  }
}

function localePrefsEqual(a, b) {
  for (const key of LOCALE_PREF_KEYS) {
    const x = a[key];
    const y = b[key];
    if (!x || !y || x.kind !== y.kind) return false;
    if (x.kind === 'array') {
      if (x.value.length !== y.value.length) return false;
      for (let i = 0; i < x.value.length; i++) {
        if (x.value[i] !== y.value[i]) return false;
      }
    } else if (x.kind !== 'absent' && x.value !== y.value) {
      return false;
    }
  }
  return true;
}

function formatLocalePrefs(prefs) {
  return LOCALE_PREF_KEYS.map((key) => {
    const entry = prefs[key];
    if (!entry || entry.kind === 'absent') return `${key}=unset`;
    if (entry.kind === 'array') return `${key}=[${entry.value.join(', ')}]`;
    return `${key}=${entry.value}`;
  }).join(', ');
}

const sim = findSimulator(simulatorName);
console.log(
  `store:shots: simulator "${sim.name}" (${sim.state}, ${TARGET_WIDTH}x${TARGET_HEIGHT}), date ${runDateLabel} (${systemTz}), clock 9:41`,
);

rmSync(workDir, { recursive: true, force: true });
mkdirSync(rawDir, { recursive: true });
mkdirSync(outputDir, { recursive: true });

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

const startedAt = Date.now();

// Build before touching simulator power state or preferences.
const buildRun = spawnSync('xcodebuild', [...commonXcodeArgs, 'build-for-testing'], {
  stdio: 'inherit',
  cwd: appRoot,
});
if (buildRun.status !== 0) {
  fail(`xcodebuild build-for-testing failed with exit ${buildRun.status}`);
}

const simWasBooted = sim.state === 'Booted';
let simPowerTouched = false;
let previousAppearance = null;
let previousLocalePrefs = null;
let localePrefsModified = false;
let appearanceTouched = false;
let statusBarTouched = false;
let testStatus = 1;
let runError = null;
const restoreErrors = [];

try {
  if (!simWasBooted) {
    simPowerTouched = true;
    bootSimulator(sim.udid, sim.name);
  }

  // Read original appearance and locale preferences before modifying any simulator setting.
  // If either cannot be read, stop immediately and restore power state in finally.
  previousAppearance = readSimAppearance(sim.udid);
  previousLocalePrefs = readSimLocalePrefs(sim.udid);

  if (!localePrefsEqual(previousLocalePrefs, TARGET_LOCALE_PREFS)) {
    console.log(
      `store:shots: switching "${sim.name}" locale to en_US / 12-hour clock (was: ${formatLocalePrefs(previousLocalePrefs)})`,
    );
    localePrefsModified = true;
    writeSimLocalePrefs(sim.udid, TARGET_LOCALE_PREFS);
    rebootSimulator(sim.udid, sim.name);
    const activePrefs = readSimLocalePrefs(sim.udid);
    if (!localePrefsEqual(activePrefs, TARGET_LOCALE_PREFS)) {
      throw new Error(`simulator locale did not take effect after reboot (${formatLocalePrefs(activePrefs)}).`);
    }
  }

  appearanceTouched = true;
  writeSimAppearance(sim.udid, 'light');

  statusBarTouched = true;
  overrideSimStatusBar(sim.udid);

  // Uninstall only the isolated UITest bundle so com.example.glp1companion is never touched.
  spawnSync('xcrun', ['simctl', 'uninstall', sim.udid, UITEST_BUNDLE_ID], { stdio: 'ignore', cwd: appRoot });

  const testRun = spawnSync(
    'xcodebuild',
    [
      ...commonXcodeArgs,
      '-resultBundlePath',
      resultBundle,
      '-only-testing:AppUITests/StoreScreenshotsTests/testCaptureStoreScreenshots',
      'test-without-building',
    ],
    {
      stdio: 'inherit',
      cwd: appRoot,
      env: {
        ...process.env,
        TEST_RUNNER_SHOT_NOW_MS: String(shotNowMs),
        TEST_RUNNER_SHOT_WEEKLY_B64: Buffer.from(weeklyShiftedJson, 'utf8').toString('base64'),
        TEST_RUNNER_SHOT_DAILY_B64: Buffer.from(dailyShiftedJson, 'utf8').toString('base64'),
      },
    },
  );
  testStatus = testRun.status ?? 1;
} catch (err) {
  runError = err;
} finally {
  const needsBootedForRestore = statusBarTouched || localePrefsModified || appearanceTouched;
  if (needsBootedForRestore) {
    let bootedForRestore = true;
    try {
      bootSimulator(sim.udid, sim.name);
    } catch (err) {
      bootedForRestore = false;
      restoreErrors.push(`boot for restore: ${err.message}`);
    }

    if (bootedForRestore && statusBarTouched) {
      try {
        clearSimStatusBar(sim.udid);
      } catch (err) {
        restoreErrors.push(`status bar clear: ${err.message}`);
      }
    }

    if (bootedForRestore && localePrefsModified && previousLocalePrefs) {
      try {
        writeSimLocalePrefs(sim.udid, previousLocalePrefs);
        if (simWasBooted) {
          rebootSimulator(sim.udid, sim.name);
        }
        const restoredPrefs = readSimLocalePrefs(sim.udid);
        if (!localePrefsEqual(restoredPrefs, previousLocalePrefs)) {
          throw new Error(`restored preferences mismatch (${formatLocalePrefs(restoredPrefs)})`);
        }
        console.log(`store:shots: restored "${sim.name}" locale (${formatLocalePrefs(previousLocalePrefs)})`);
      } catch (err) {
        restoreErrors.push(`locale restore: ${err.message}`);
      }
    }

    if (bootedForRestore && appearanceTouched && previousAppearance) {
      try {
        if (readSimulatorState(sim.udid) !== 'Booted') {
          bootSimulator(sim.udid, sim.name);
        }
        writeSimAppearance(sim.udid, previousAppearance);
        const restoredAppearance = readSimAppearance(sim.udid);
        if (restoredAppearance !== previousAppearance) {
          throw new Error(`restored appearance is "${restoredAppearance}", expected "${previousAppearance}"`);
        }
      } catch (err) {
        restoreErrors.push(`appearance restore: ${err.message}`);
      }
    }
  }

  if (!simWasBooted && simPowerTouched) {
    try {
      shutdownSimulator(sim.udid, sim.name);
      const finalState = readSimulatorState(sim.udid);
      if (finalState !== 'Shutdown') {
        throw new Error(`expected simulator state "Shutdown", got "${finalState || 'unknown'}"`);
      }
    } catch (err) {
      restoreErrors.push(`power state restore (shutdown): ${err.message}`);
    }
  } else if (simWasBooted && (localePrefsModified || simPowerTouched)) {
    try {
      if (readSimulatorState(sim.udid) !== 'Booted') {
        bootSimulator(sim.udid, sim.name);
      }
    } catch (err) {
      restoreErrors.push(`power state restore (boot): ${err.message}`);
    }
  }

  for (const msg of restoreErrors) {
    console.error(`store:shots: restore failed (${msg})`);
  }
}

if (restoreErrors.length > 0) {
  const details = restoreErrors.join('; ');
  if (runError) {
    fail(`${runError.message} (and simulator restore failed: ${details})`);
  }
  fail(`simulator restore failed: ${details}`);
}

if (runError) {
  fail(runError.message);
}

if (testStatus !== 0) {
  fail(`screenshot capture UI test failed with exit ${testStatus}`);
}

// ── Export raw simulator screenshots from xcresult ───────────────────────────

function cleanAttachmentName(suggestedName, exportedFileName) {
  const ext = extname(exportedFileName || suggestedName) || '.png';
  const base = (suggestedName || exportedFileName || '').replace(/\.[^.]+$/, '');
  const match = base.match(/^(store-\d{2}-[a-z0-9-]+?)(?:_\d+_[0-9A-F-]+)?$/i);
  if (!match) return null;
  return `${match[1]}${ext}`;
}

mkdirSync(attachmentsTmp, { recursive: true });
const exportRes = spawnSync(
  'xcrun',
  ['xcresulttool', 'export', 'attachments', '--path', resultBundle, '--output-path', attachmentsTmp],
  { encoding: 'utf8', cwd: appRoot },
);
if (exportRes.status !== 0) {
  fail(`failed to export attachments: ${(exportRes.stderr || exportRes.stdout || '').trim()}`);
}

const manifestPath = join(attachmentsTmp, 'manifest.json');
if (!existsSync(manifestPath)) {
  fail('attachment manifest.json missing from xcresult export.');
}
const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
const rawFiles = new Map();
for (const entry of Array.isArray(manifest) ? manifest : []) {
  for (const att of entry.attachments || []) {
    const clean = cleanAttachmentName(att.suggestedHumanReadableName, att.exportedFileName);
    if (!clean) continue;
    const src = join(attachmentsTmp, att.exportedFileName);
    const dst = join(rawDir, clean);
    cpSync(src, dst);
    rawFiles.set(clean.replace(/\.[^.]+$/, ''), dst);
  }
}

function readSips(filePath) {
  const out = execFileSync('sips', ['-g', 'pixelWidth', '-g', 'pixelHeight', '-g', 'hasAlpha', filePath], {
    encoding: 'utf8',
    cwd: appRoot,
  });
  const width = Number((out.match(/pixelWidth:\s*(\d+)/) || [])[1] || 0);
  const height = Number((out.match(/pixelHeight:\s*(\d+)/) || [])[1] || 0);
  const hasAlpha = ((out.match(/hasAlpha:\s*(\S+)/) || [])[1] || '').toLowerCase();
  return { width, height, hasAlpha };
}

for (const shot of SHOTS) {
  for (const key of shot.raws) {
    if (!rawFiles.has(key)) {
      fail(`missing expected raw capture "${key}". Exported: ${[...rawFiles.keys()].join(', ')}`);
    }
    const rawInfo = readSips(rawFiles.get(key));
    if (rawInfo.width !== TARGET_WIDTH || rawInfo.height !== TARGET_HEIGHT) {
      fail(
        `raw capture "${key}" has size ${rawInfo.width}x${rawInfo.height}, expected ${TARGET_WIDTH}x${TARGET_HEIGHT}.`,
      );
    }
  }
}

// ── Compose final 1320x2868 opaque PNGs via native Swift CoreGraphics/CoreText ─

const swiftCompositor = String.raw`
import AppKit
import CoreGraphics
import CoreText
import Foundation
import ImageIO
import UniformTypeIdentifiers

struct Job: Decodable {
    let mode: String
    let caption: String
    let inputs: [String]
    let output: String
    let width: Int
    let height: Int
}

guard CommandLine.arguments.count >= 2 else {
    fputs("usage: swift compositor <jobs.json>\n", stderr)
    exit(2)
}

let jobsData = try Data(contentsOf: URL(fileURLWithPath: CommandLine.arguments[1]))
let jobs = try JSONDecoder().decode([Job].self, from: jobsData)

let srgb = CGColorSpace(name: CGColorSpace.sRGB)!
func rgb(_ hex: UInt32, alpha: CGFloat = 1.0) -> CGColor {
    let r = CGFloat((hex >> 16) & 0xFF) / 255.0
    let g = CGFloat((hex >> 8) & 0xFF) / 255.0
    let b = CGFloat(hex & 0xFF) / 255.0
    return CGColor(colorSpace: srgb, components: [r, g, b, alpha])!
}

// Colors matching ventures/glp1/app/src/web/styles.css (:root)
let bgColor = rgb(0xF6F1EA)      // --bg
let inkColor = rgb(0x2B2622)     // --ink
let bezelColor = rgb(0x2B2622)   // matches --ink
let rimColor = rgb(0xE7DDD1)     // --line
let shadowColor = rgb(0x2B2622, alpha: 0.16)

func loadCGImage(_ path: String) -> CGImage {
    let url = URL(fileURLWithPath: path)
    guard let src = CGImageSourceCreateWithURL(url as CFURL, nil),
          let img = CGImageSourceCreateImageAtIndex(src, 0, nil) else {
        fputs("failed to load image: \(path)\n", stderr)
        exit(1)
    }
    return img
}

func roundedRectPath(_ rect: CGRect, radius: CGFloat) -> CGPath {
    CGPath(roundedRect: rect, cornerWidth: radius, cornerHeight: radius, transform: nil)
}

func drawPhone(in ctx: CGContext, image: CGImage, screenRectTopLeft: CGRect, canvasHeight: CGFloat, bezel: CGFloat, screenRadius: CGFloat) {
    // Convert top-left rect to CoreGraphics bottom-left coordinates.
    let screenRect = CGRect(
        x: screenRectTopLeft.origin.x,
        y: canvasHeight - screenRectTopLeft.origin.y - screenRectTopLeft.height,
        width: screenRectTopLeft.width,
        height: screenRectTopLeft.height
    )
    let outerRect = screenRect.insetBy(dx: -bezel, dy: -bezel)
    let outerRadius = screenRadius + bezel

    // Soft shadow and clean rounded bezel (no decorations outside the frame).
    ctx.saveGState()
    ctx.setShadow(offset: CGSize(width: 0, height: -18), blur: 40, color: shadowColor)
    ctx.addPath(roundedRectPath(outerRect, radius: outerRadius))
    ctx.setFillColor(bezelColor)
    ctx.fillPath()
    ctx.restoreGState()

    // Crisp hairline inner separator between screen and bezel.
    ctx.saveGState()
    let rimRect = screenRect.insetBy(dx: -1.5, dy: -1.5)
    ctx.addPath(roundedRectPath(rimRect, radius: screenRadius + 1.5))
    ctx.setStrokeColor(rimColor)
    ctx.setLineWidth(3.0)
    ctx.strokePath()
    ctx.restoreGState()

    // Clipped high-quality simulator screen.
    ctx.saveGState()
    ctx.addPath(roundedRectPath(screenRect, radius: screenRadius))
    ctx.clip()
    ctx.interpolationQuality = .high
    ctx.draw(image, in: screenRect)
    ctx.restoreGState()
}

func drawCaption(in ctx: CGContext, text: String, topLeftBox: CGRect, canvasHeight: CGFloat, fontSize: CGFloat, lineSpacing: CGFloat) {
    let font = NSFont.systemFont(ofSize: fontSize, weight: .bold)
    let para = NSMutableParagraphStyle()
    para.alignment = .center
    para.lineBreakMode = .byWordWrapping
    para.lineSpacing = lineSpacing

    let attrs: [NSAttributedString.Key: Any] = [
        .font: font,
        .foregroundColor: NSColor(cgColor: inkColor)!,
        .paragraphStyle: para,
        .kern: -0.8,
    ]
    let attributed = NSAttributedString(string: text, attributes: attrs)
    let framesetter = CTFramesetterCreateWithAttributedString(attributed as CFAttributedString)
    let fitSize = CTFramesetterSuggestFrameSizeWithConstraints(
        framesetter,
        CFRange(location: 0, length: attributed.length),
        nil,
        CGSize(width: topLeftBox.width, height: topLeftBox.height),
        nil
    )
    let textHeight = ceil(fitSize.height)
    let topY = topLeftBox.origin.y + max(0, (topLeftBox.height - textHeight) / 2.0)
    let cgBox = CGRect(
        x: topLeftBox.origin.x,
        y: canvasHeight - topY - textHeight,
        width: topLeftBox.width,
        height: textHeight + 8
    )
    let path = CGPath(rect: cgBox, transform: nil)
    let frame = CTFramesetterCreateFrame(framesetter, CFRange(location: 0, length: 0), path, nil)
    ctx.saveGState()
    ctx.textMatrix = .identity
    CTFrameDraw(frame, ctx)
    ctx.restoreGState()
}

for job in jobs {
    let w = job.width
    let h = job.height
    let fw = CGFloat(w)
    let fh = CGFloat(h)

    // Opaque RGB bitmap (noneSkipLast -> ImageIO writes 24-bit RGB PNG with NO alpha channel).
    let bitmapInfo = CGBitmapInfo(rawValue: CGImageAlphaInfo.noneSkipLast.rawValue)
    guard let ctx = CGContext(
        data: nil,
        width: w,
        height: h,
        bitsPerComponent: 8,
        bytesPerRow: w * 4,
        space: srgb,
        bitmapInfo: bitmapInfo.rawValue
    ) else {
        fputs("failed to create CGContext\n", stderr)
        exit(1)
    }

    ctx.setFillColor(bgColor)
    ctx.fill(CGRect(x: 0, y: 0, width: fw, height: fh))

    if job.mode == "single" {
        let img = loadCGImage(job.inputs[0])
        // Caption bar at top: clean 2-line system bold typography on warm cream.
        drawCaption(
            in: ctx,
            text: job.caption,
            topLeftBox: CGRect(x: 92, y: 120, width: fw - 184, height: 340),
            canvasHeight: fh,
            fontSize: 72,
            lineSpacing: 10
        )
        // Exact 0.75x scale of 1320x2868 -> 990x2151 screen inside thin 18px bezel.
        let screenW: CGFloat = 990
        let screenH: CGFloat = 2151
        let screenX = (fw - screenW) / 2.0
        let screenY: CGFloat = 558
        drawPhone(
            in: ctx,
            image: img,
            screenRectTopLeft: CGRect(x: screenX, y: screenY, width: screenW, height: screenH),
            canvasHeight: fh,
            bezel: 18,
            screenRadius: 124
        )
    } else if job.mode == "dual" {
        let leftImg = loadCGImage(job.inputs[0])
        let rightImg = loadCGImage(job.inputs[1])
        drawCaption(
            in: ctx,
            text: job.caption,
            topLeftBox: CGRect(x: 92, y: 120, width: fw - 184, height: 340),
            canvasHeight: fh,
            fontSize: 72,
            lineSpacing: 10
        )
        // Two non-overlapping phones side by side (exact 0.45x scale -> 594x1291 each, 12px bezel -> 618x1315).
        // Gently staggered vertically so the full 6.9-inch canvas feels balanced and every pixel stays unobstructed.
        let screenW: CGFloat = 594
        let screenH: CGFloat = 1291
        let bezel: CGFloat = 12
        let outerW = screenW + bezel * 2
        let gap: CGFloat = 28
        let margin = (fw - outerW * 2 - gap) / 2.0
        let leftScreenX = margin + bezel
        let rightScreenX = margin + outerW + gap + bezel
        drawPhone(
            in: ctx,
            image: leftImg,
            screenRectTopLeft: CGRect(x: leftScreenX, y: 660, width: screenW, height: screenH),
            canvasHeight: fh,
            bezel: bezel,
            screenRadius: 74
        )
        drawPhone(
            in: ctx,
            image: rightImg,
            screenRectTopLeft: CGRect(x: rightScreenX, y: 1000, width: screenW, height: screenH),
            canvasHeight: fh,
            bezel: bezel,
            screenRadius: 74
        )
    } else {
        fputs("unknown mode: \(job.mode)\n", stderr)
        exit(1)
    }

    guard let outImage = ctx.makeImage() else {
        fputs("failed to make CGImage\n", stderr)
        exit(1)
    }
    let outUrl = URL(fileURLWithPath: job.output)
    guard let dest = CGImageDestinationCreateWithURL(outUrl as CFURL, UTType.png.identifier as CFString, 1, nil) else {
        fputs("failed to create PNG destination: \(job.output)\n", stderr)
        exit(1)
    }
    CGImageDestinationAddImage(dest, outImage, nil)
    if !CGImageDestinationFinalize(dest) {
        fputs("failed to write PNG: \(job.output)\n", stderr)
        exit(1)
    }
}
`;

const jobs = SHOTS.map((shot) => ({
  mode: shot.mode,
  caption: shot.caption,
  inputs: shot.raws.map((k) => rawFiles.get(k)),
  output: join(outputDir, shot.file),
  width: TARGET_WIDTH,
  height: TARGET_HEIGHT,
}));
const jobsPath = join(workDir, 'compose-jobs.json');
writeFileSync(jobsPath, JSON.stringify(jobs, null, 2));

const composeRun = spawnSync('swift', ['-', jobsPath], {
  input: swiftCompositor,
  encoding: 'utf8',
  cwd: appRoot,
});
if (composeRun.status !== 0) {
  fail(`Swift compositor failed:\n${composeRun.stdout || ''}${composeRun.stderr || ''}`);
}

// ── Verify every output screenshot with sips ─────────────────────────────────

for (const shot of SHOTS) {
  const outPath = join(outputDir, shot.file);
  if (!existsSync(outPath)) {
    fail(`expected output file missing: ${relative(glp1Root, outPath)}`);
  }
  const info = readSips(outPath);
  if (info.width !== TARGET_WIDTH || info.height !== TARGET_HEIGHT) {
    fail(`${shot.file} has size ${info.width}x${info.height}, expected ${TARGET_WIDTH}x${TARGET_HEIGHT}`);
  }
  if (info.hasAlpha !== 'no') {
    fail(`${shot.file} has alpha channel (hasAlpha: ${info.hasAlpha}), expected opaque PNG`);
  }
  const kb = (statSync(outPath).size / 1024).toFixed(1);
  console.log(`store:shots: ${relative(glp1Root, outPath)} (${info.width}x${info.height}, hasAlpha=${info.hasAlpha}, ${kb} KB)`);
}

const elapsedSec = ((Date.now() - startedAt) / 1000).toFixed(1);
console.log(`store:shots: generated ${SHOTS.length} screenshots in ${elapsedSec}s`);
