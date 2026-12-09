import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { translator } from '../i18n/translate';
import { DEFAULT_CONTACT, PrivacyDocument, PrivacyPolicy } from './PrivacyPolicy';

const t = translator('en');
const md = readFileSync(new URL('../../../../docs/legal/privacy-policy-test.md', import.meta.url), 'utf8');

it.each([DEFAULT_CONTACT, 'test@example.com'])('renders every policy heading and paragraph in order with contact %s', (email) => {
  const lines = md.trim().split(/\r?\n\s*\n/).slice(1);
  const expected = lines.map((line) => {
    const tag = line.startsWith('## ') ? 'h3' : 'p';
    const words = line.replace(/^## /, '').replaceAll('**', '').replace('[APP NAME]', t('app.title')).replace('[CONTACT EMAIL]', email);
    return renderToStaticMarkup(createElement(tag, null, words));
  });
  const html = renderToStaticMarkup(createElement(PrivacyPolicy, { t, email }));
  expect(html.match(/<(p|h3)>.*?<\/\1>/g)).toEqual(expected);
});

it('publishes a standalone English page and escapes the contact as text', () => {
  const html = renderToStaticMarkup(createElement(PrivacyDocument, { t, email: '<test>' }));
  expect(html).toContain('<h1>Privacy policy</h1>');
  expect(html).toContain('<h2>Contact</h2><p>&lt;test&gt;</p>');
  expect(html).not.toMatch(/<script\b|\b(?:src|href)=/i);
});
