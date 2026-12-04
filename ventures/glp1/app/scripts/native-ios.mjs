// Builds the Capacitor iOS shell for the iOS Simulator using xcodebuild.
// Keeps all build artifacts and resolved Swift packages inside ios/DerivedData (gitignored).
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

const appRoot = process.cwd();
const iosDir = join(appRoot, 'ios');
const project = join(iosDir, 'App', 'App.xcodeproj');
const webIndex = join(iosDir, 'App', 'App', 'public', 'index.html');
const derivedData = join(iosDir, 'DerivedData');
const configuration = process.env.IOS_CONFIGURATION || 'Release';
const arch = process.arch === 'arm64' ? 'arm64' : 'x86_64';

if (!existsSync(project)) {
  console.error('native:ios: ios/App/App.xcodeproj not found.');
  process.exit(1);
}

if (!existsSync(webIndex)) {
  console.error('native:ios: ios/App/App/public/index.html not found. Run "pnpm native:sync" first.');
  process.exit(1);
}

const args = [
  '-project',
  project,
  '-scheme',
  'App',
  '-configuration',
  configuration,
  '-sdk',
  'iphonesimulator',
  '-destination',
  'generic/platform=iOS Simulator',
  '-derivedDataPath',
  derivedData,
  `ARCHS=${arch}`,
  'ONLY_ACTIVE_ARCH=YES',
  'CODE_SIGN_IDENTITY=-',
  'CODE_SIGNING_REQUIRED=NO',
  'DEVELOPMENT_TEAM=',
  'build',
];

execFileSync('xcodebuild', args, { stdio: 'inherit', cwd: appRoot });

const appBundle = resolve(derivedData, 'Build', 'Products', `${configuration}-iphonesimulator`, 'App.app');
if (!existsSync(appBundle)) {
  console.error(`native:ios: build completed, but expected bundle was not found at ${relative(appRoot, appBundle)}`);
  process.exit(1);
}

console.log(`native:ios: built ${relative(appRoot, appBundle)}`);
