import { PRIVACY_POLICY, PRIVACY_UPDATED } from '../content/privacy';
import type { Translator } from '../i18n/translate';

export const DEFAULT_CONTACT = '[CONTACT EMAIL]';

export function PrivacyPolicy({ t, email, heading: Heading = 'h3' }: { t: Translator; email: string; heading?: 'h2' | 'h3' }) {
  return (
    <>
      <p>{t('privacy.updated', { app: t('app.title'), date: PRIVACY_UPDATED })}</p>
      <div className="privacy-policy" lang="en">
        {PRIVACY_POLICY.map(({ heading, paragraphs }) => (
          <section key={heading ?? ''}>
            {heading && <Heading>{heading}</Heading>}
            {paragraphs.map((p) => <p key={p}>{p.replace('{email}', () => email)}</p>)}
          </section>
        ))}
      </div>
    </>
  );
}

export function PrivacyDocument({ t, email }: { t: Translator; email: string }) {
  return (
    <html lang="en">
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>{t('privacy.title')}</title>
        <style>{'body { max-width: 40rem; margin: 2rem auto; padding: 0 1rem; font: 1rem/1.5 system-ui, sans-serif; overflow-wrap: anywhere } h2 { font-size: 1.15rem }'}</style>
      </head>
      <body>
        <main>
          <h1>{t('privacy.title')}</h1>
          <PrivacyPolicy t={t} email={email} heading="h2" />
        </main>
      </body>
    </html>
  );
}
