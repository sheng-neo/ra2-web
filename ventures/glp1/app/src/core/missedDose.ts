/**
 * What each Medication Guide tells the patient to do about a missed dose, word for word.
 *
 * medGuide.ts keeps only the places where a guide tells the patient to tell or call someone, so
 * most of these passages were not in it. They are kept here so the chat agent can quote them.
 *
 * THIS FILE IS WRITTEN BY A SCRIPT. Do not edit a quoted word by hand.
 *
 * Rules for this file:
 * - Every passage is an item of the Medication Guide section (code 42231-1) of the label file
 *   on DailyMed, sliced by one script and checked word for word by a second script that shares
 *   no code with the first. The second script also checks that no item of the guide that
 *   mentions a missed dose was left out. The scripts are not part of the repository.
 * - The same writing rules as medGuide.ts: runs of spaces as one space, bold dropped, the
 *   bullet sign dropped, everything else as printed.
 * - `under` is the question heading the passage stands under; `form` is the guide's own
 *   sub-heading where one guide covers an injection and tablets.
 * - `version` and `effective` are those of the label file the passage was read from. For
 *   ZEPBOUND and MOUNJARO that is a newer version than the one medGuide.ts and labelFacts.ts
 *   were read from.
 * - An entry says where words were read. It does not say a reviewer has confirmed anything.
 *   PENDING CLINICAL REVIEW.
 */
import type { MedGuideKey } from './medGuide';

/** The day the passages below were read. */
export const MISSED_DOSE_READ_ON = '2026-12-14';

export interface MissedDosePassage {
  /** The question heading the passage stands under. */
  under: string;
  /** The guide's sub-heading for the form of the medication, where it has one. */
  form?: string;
  text: string;
}

export interface MissedDoseEntry {
  /** Version of the label file the passages were read from. */
  version: string;
  /** Its effective date, YYYYMMDD. */
  effective: string;
  passages: MissedDosePassage[];
}

export const MISSED_DOSE: Record<MedGuideKey, MissedDoseEntry> = {
  wegovy: {
    version: '19',
    effective: '20260618',
    passages: [
      { under: 'How should I use WEGOVY?', form: 'WEGOVY Injection', text: 'If you miss a dose of WEGOVY and the next scheduled dose is more than 2 days away (48 hours), take the missed dose as soon as possible. If you miss a dose of WEGOVY and the next scheduled dose is less than 2 days away (48 hours), do not administer the dose. Take your next dose on the regularly scheduled day.' },
      { under: 'How should I use WEGOVY?', form: 'WEGOVY Injection', text: 'If you miss doses of WEGOVY for 2 or more consecutive weeks, contact your healthcare provider to talk about how to restart your treatment.' },
      { under: 'How should I use WEGOVY?', form: 'WEGOVY Tablets', text: 'If you miss a dose of WEGOVY, skip the missed dose and go back to your regular schedule for the next dose.' },
    ],
  },
  ozempic: {
    version: '20',
    effective: '20260601',
    passages: [
      { under: 'How should I use OZEMPIC?', text: 'If you miss a dose of OZEMPIC, take the missed dose as soon as possible within 5 days after the missed dose. If more than 5 days have passed, skip the missed dose and take your next dose on the regularly scheduled day.' },
    ],
  },
  semaglutideTablets: {
    version: '14',
    effective: '20260130',
    passages: [
      { under: 'How should I take RYBELSUS or OZEMPIC tablets?', text: 'If you miss a dose of RYBELSUS or OZEMPIC tablets, skip the missed dose and go back to your regular schedule.' },
    ],
  },
  zepbound: {
    version: '42',
    effective: '20261116',
    passages: [
      { under: 'How should I use ZEPBOUND?', text: 'If you miss a dose of ZEPBOUND, take the missed dose as soon as possible within 4 days (96 hours) after the missed dose. If more than 4 days have passed, skip the missed dose and take your next dose on the regularly scheduled day. Do not take 2 doses of ZEPBOUND within 3 days (72 hours) of each other.' },
    ],
  },
  mounjaro: {
    version: '41',
    effective: '20261116',
    passages: [
      { under: 'How should I use MOUNJARO?', text: 'If you miss a dose of MOUNJARO, take the missed dose as soon as possible within 4 days (96 hours) after the missed dose. If more than 4 days have passed, skip the missed dose and take your next dose on the regularly scheduled day. Do not take 2 doses of MOUNJARO within 3 days of each other.' },
    ],
  },
  saxenda: {
    version: '22',
    effective: '20260225',
    passages: [
      { under: 'How should I use SAXENDA?', text: 'If you miss your daily dose of SAXENDA, just take your next daily dose as usual on the following day. Do not take an extra dose of SAXENDA or increase your dose on the following day to make up for your missed dose. If you miss your dose of SAXENDA for 3 days or more, call your healthcare provider to talk about how to restart your treatment.' },
    ],
  },
  foundayo: {
    version: '10',
    effective: '20260729',
    passages: [
      { under: 'How should I take FOUNDAYO?', text: 'If you miss a dose, take it as soon as possible. Do not take 2 doses of FOUNDAYO in the same day.' },
      { under: 'How should I take FOUNDAYO?', text: 'If you miss taking FOUNDAYO for 7 or more days in a row, call your healthcare provider to talk about how to restart your treatment.' },
    ],
  },
};
