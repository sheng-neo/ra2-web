import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { PRIVACY_POLICY } from './privacy';

// The in-app policy and the published one must say the same thing, word for word.
describe('privacy policy', () => {
  it('matches docs/legal/privacy-policy-test.md', () => {
    const md = readFileSync(new URL('../../../../docs/legal/privacy-policy-test.md', import.meta.url), 'utf8');
    const flat = (s: string) => s.replace(/\*\*/g, '').replace(/\s+/g, ' ').trim();
    const body = flat(md.slice(md.indexOf('**Short version')));
    const ours = flat(
      PRIVACY_POLICY.map((s) => [s.heading ? `## ${s.heading}` : '', ...s.paragraphs.map((p) => (p === '{email}' ? '[CONTACT EMAIL]' : p))].join(' ')).join(' '),
    );
    expect(ours).toBe(body);
  });
});
