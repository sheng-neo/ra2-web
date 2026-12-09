// Fails when a change touches a file no task card may touch (docs/AI-TEAM.md, "红线").
// Usage: node scripts/check-redlines.mjs <base commit> [--allow=<path prefix>]...
// Run from ventures/glp1/app. It compares the working tree and HEAD with the base commit.
import { execFileSync } from 'node:child_process';

const args = process.argv.slice(2);
const base = args.find((a) => !a.startsWith('--'));
if (!base) {
  console.error('usage: node scripts/check-redlines.mjs <base commit> [--allow=<path prefix>]...');
  process.exit(2);
}
const allow = args.filter((a) => a.startsWith('--allow=')).map((a) => a.slice(8));

// Paths are relative to the repository root.
const APP = 'ventures/glp1/app/';
const PROTECTED = [
  // Medication numbers and their label sources.
  APP + 'src/core/catalog.ts',
  APP + 'src/core/labelFacts.ts',
  APP + 'src/core/pk.ts',
  // Medication Guide text and what the rules stand for.
  APP + 'src/core/medGuide.ts',
  APP + 'src/core/guideCoverage.ts',
  // Danger-symptom rules, cards and their frozen test lists.
  APP + 'src/core/triage.ts',
  APP + 'src/core/alert.ts',
  // When a phone reminder fires and what it says.
  APP + 'src/core/reminders.ts',
  APP + 'src/core/reminders.test.ts',
  APP + 'src/core/triage.golden.hans.json',
  APP + 'src/core/triage.en.corpus.test.ts',
  APP + 'src/web/content/content.golden.hans.json',
  // What the first public version switches on, and the check that it stays offline.
  APP + 'src/core/features.ts',
  APP + '.env.launch',
  APP + 'scripts/check-launch.mjs',
  APP + 'scripts/check-redlines.mjs',
  // Usage counts: what is sent and when.
  APP + 'src/core/counts.ts',
  APP + 'src/web/counting.ts',
  APP + 'server/count.ts',
  // Every text a user reads, the privacy policy included.
  APP + 'src/web/content/privacy.ts',
  APP + 'src/web/i18n/',
  // Documents for the reviewer and the lawyer, and the team rules themselves.
  'ventures/glp1/docs/review/',
  'ventures/glp1/docs/legal/',
  'ventures/glp1/docs/AI-TEAM.md',
];

// A large buffer: a stray cache folder can add tens of thousands of untracked paths.
const git = (...a) => execFileSync('git', a, { encoding: 'utf8', maxBuffer: 512 * 1024 * 1024 });
const root = git('rev-parse', '--show-toplevel').trim();
const changed = new Set(
  [git('-C', root, 'diff', '--name-only', base), git('-C', root, 'ls-files', '--others', '--exclude-standard')]
    .join('\n')
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean),
);
const hits = [...changed].filter((f) => PROTECTED.some((p) => (p.endsWith('/') ? f.startsWith(p) : f === p)) && !allow.some((p) => f.startsWith(p)));
if (hits.length) {
  console.error(`check-redlines: ${hits.length} protected file(s) changed since ${base}:`);
  for (const f of hits) console.error('  ' + f);
  process.exit(1);
}
console.log(`check-redlines: ok (${changed.size} changed file(s), none protected)`);
