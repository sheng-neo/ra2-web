/**
 * The privacy policy of the free test version, shown in the app (Me > Privacy policy) and
 * published as a web page for the store listing. It must match docs/legal/privacy-policy-test.md
 * word for word; a test checks that. The wording is decided by the cloud dispatcher (red line):
 * a task card may show it but not change it.
 *
 * {app} is the app's name (app.title). {email} is the contact address, set at build time with
 * VITE_CONTACT_EMAIL; without it the placeholder stays, and the release checklist catches that.
 */
export interface PolicySection {
  heading: string | null;
  paragraphs: string[];
}

export const PRIVACY_UPDATED = '[EFFECTIVE DATE]';

export const PRIVACY_POLICY: PolicySection[] = [
  { heading: null, paragraphs: ['Short version: we do not collect any data. Your records stay in the app on your phone.'] },
  {
    heading: 'What the app keeps, and where',
    paragraphs: ['You can log doses, weight, symptoms and questions for your doctor. These records are saved inside the app on your phone. They are not sent to us or to anyone else. There is no account and no sign-up.'],
  },
  {
    heading: 'What we receive',
    paragraphs: ['Nothing. The app has no analytics, no advertising, no tracking and no third-party code that sends data. We cannot see your records, and we cannot recover them for you.'],
  },
  {
    heading: 'Reminders',
    paragraphs: ["If you turn on reminders, your phone's own notification system shows them at the times you set. The reminder text does not name your medication. Nothing about reminders is sent anywhere."],
  },
  {
    heading: 'Exporting your records',
    paragraphs: ["When you tap an export button, the app makes a file and opens your phone's share sheet. You choose where the file goes, for example the Files app or an email. After the share sheet closes, the app deletes its own temporary copy. A file you saved or sent is then under your control."],
  },
  {
    heading: 'Links to other websites',
    paragraphs: ["The warning-signs screen links to the medication's page on DailyMed, a US government website. It opens in your browser, and that website's own privacy policy applies there."],
  },
  {
    heading: 'Phone backups',
    paragraphs: ["Your phone may include the app's records in its own backups (for example iCloud or a computer backup), depending on your phone's settings. We do not receive or see those backups."],
  },
  {
    heading: 'Deleting your records',
    paragraphs: ['In the app, go to Me and tap "Delete all data". Deleting the app from your phone also deletes its records.'],
  },
  { heading: 'Age', paragraphs: ['The app is for adults aged 18 and over.'] },
  {
    heading: 'Changes',
    paragraphs: ['If this policy changes, we will update this page and the date at the top. If a future version of the app ever sends any data off your phone, this page will say so before that version is released, and the app will ask you first.'],
  },
  { heading: 'Contact', paragraphs: ['{email}'] },
];
