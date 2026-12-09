// Run after the launch build, before publishing the app and its standalone policy.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const dir = 'dist-launch';
const placeholders = ['[CONTACT EMAIL]', '[EFFECTIVE DATE]', '[APP NAME]'];
for (const file of ['index.html', 'privacy.html']) {
  if (!existsSync(join(dir, file))) {
    console.error(`release:check: missing ${join(dir, file)}. Run pnpm build:launch first.`);
    process.exit(1);
  }
}

for (const entry of readdirSync(dir, { recursive: true, withFileTypes: true })) {
  if (!entry.isFile()) continue;
  const path = join(entry.parentPath, entry.name);
  const content = readFileSync(path);
  for (const placeholder of placeholders) {
    if (content.includes(placeholder)) {
      console.error(`${path}: ${placeholder}`);
      process.exitCode = 1;
    }
  }
}
if (!process.exitCode) console.log(`release:check: ${dir} ok (no privacy placeholders)`);
