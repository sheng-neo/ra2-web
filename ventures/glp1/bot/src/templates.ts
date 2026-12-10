/**
 * EVERY text the bot sends is in this file.
 *
 * DRAFTS PENDING REVIEW BY THE DISPATCHER. The texts under "NEW" below were written for the
 * bot and have not been reviewed. They are user-facing words and count as red-line copy: do not
 * ship them to real users before they are fixed by review.
 *
 * Rules: plain short English, no exclamation marks, no advice, no medication name in a reminder
 * or a check-in. The bot never answers a medical question.
 *
 * Where the app already has the sentence, it is taken from the app (APP below, or a core
 * function) and not rewritten. Texts that come whole from the core are not in this file at all:
 * the danger-symptom cards (core/alert.ts, core/triage.ts) and the Medication Guide text
 * (core/medGuide.ts).
 */
import { en as APP } from '../../app/src/web/i18n/en';

/** Fills {name} placeholders of an app string. */
function fill(text: string, params: Record<string, string | number> = {}): string {
  return text.replace(/\{(\w+)\}/g, (whole, name: string) => (name in params ? String(params[name]) : whole));
}

const str = (key: keyof typeof APP): string => {
  const m = APP[key];
  return typeof m === 'string' ? m : m.other;
};

// ── REUSED from the app (src/web/i18n/en.ts), word for word ──────────────────

export const REUSED = {
  welcomeTitle: str('onb.hello.title'),
  welcomeBody: str('onb.hello.sub'),
  under18Title: str('onb.under18.stopTitle'),
  under18Body: str('onb.under18.stopBody'),
  startOver: str('onb.under18.restart'),
  askMedication: str('onb.drug.title'),
  doseExample: (dose: number) => fill(str('onb.dose.example'), { dose }),
  everyWeek: str('onb.freq.weekly'),
  everyDay: str('onb.freq.daily'),
  askWeightUnit: str('onb.unit'),
  loggingToolNotice: str('notice.loggingTool'),
  loggedShot: (amount: number, unit: string) => fill(str('toast.dose.shot'), { amount, unit }),
  loggedPill: (amount: number, unit: string) => fill(str('toast.dose.pill'), { amount, unit }),
  weightLogged: str('toast.weight'),
  logged: str('toast.logged'),
  undone: str('toast.undone'),
  deleted: str('toast.deleted'),
  questionSaved: str('toast.questionSaved'),
  severeNote: str('symptom.severeNote'),
  doseCorrectLogIt: str('dose.confirmSure'),
  doNotLog: str('pending.dismiss'),
  logIt: str('common.logIt'),
  saveIt: str('pending.question.save'),
  neverMindButton: str('pending.doctorq.cancel'),
  logShot: str('action.logShot'),
  logPill: str('action.logPill'),
  weight: str('quick.weight'),
  symptom: str('quick.symptom'),
  call: (number: string) => fill(str('triage.call'), { number }),
  seeWarningSigns: str('guide.open'),
  guideSource: (brand: string, dated: string) => fill(str('guide.source'), { brand, dated }),
  guideParts: str('guide.parts'),
  guideNone: str('guide.none'),
  questionsTitle: str('ask.questions.title'),
  questionsEmpty: str('questions.empty'),
  weeklyTitle: str('weekly.title'),
  weeklyRange: (from: string, to: string) => fill(str('weekly.range'), { from, to }),
  weeklyDoses: str('weekly.doses'),
  weeklyDosesOf: (logged: number, scheduled: number) => fill(str('weekly.dosesOf'), { logged, scheduled }),
  weeklyWeight: str('weekly.weight'),
  weeklySymptomDays: str('weekly.symptomDays'),
  weeklyNone: str('weekly.none'),
  weeklyNote: str('weekly.note'),
  chartTitle: str('curve.title'),
  chartNote: str('today.curve.note'),
  chartLines: str('trends.curve.note'),
  chartUnavailable: str('curve.unavailable'),
  colon: str('common.colon'),
  jsonName: (date: string) => fill(str('me.backup.fileName'), { date }),
  csvName: (date: string) => fill(str('me.backup.csvName'), { date }),
  csv: {
    date: str('csv.date'),
    time: str('csv.time'),
    tz: str('csv.tz'),
    type: str('csv.type'),
    item: str('csv.item'),
    value: str('csv.value'),
    unit: str('csv.unit'),
    note: str('csv.note'),
    dose: str('csv.type.dose'),
    weight: str('csv.type.weight'),
    symptom: str('csv.type.symptom'),
    question: str('csv.type.question'),
    grade: str('csv.grade'),
    alert: (alert: string) => fill(str('csv.alert'), { alert }),
    asked: str('csv.asked'),
    notAsked: str('csv.notAsked'),
  },
} as const;

// ── NEW: written for the bot, pending review ─────────────────────────────────

export const NEW = {
  // Setup
  askAge: 'First, are you 18 or older?',
  yes18: 'Yes, 18 or older',
  no18: 'No, under 18',
  tapButton: 'Please tap one of the buttons.',
  askCustomName: 'What is your medication called?',
  askDoseMg: 'What is your current dose in mg? Send the number.',
  askDoseCustom: 'What is your current dose? Send the number and the unit: mg, units, mL or clicks.',
  doseNotRead: 'I could not read that as a dose. Send a number, like this: 2.5',
  askDoseUnit: 'Which unit is that?',
  overMax: (amount: number, unit: string, name: string, max: number) =>
    `${amount} ${unit} is more than the highest dose in the US prescribing information for ${name} (${max} mg). Did you type an extra digit?`,
  doseCorrect: 'It is correct',
  doseChange: 'Change it',
  askFrequency: 'How often do you take it?',
  askWeekday: 'Which day of the week do you take it?',
  askTime: 'At what time? Send it like this: 9:00 PM',
  timeNotRead: 'I could not read that as a time. Send it like this: 9:00 PM',
  askAmPm: 'In the morning or in the evening?',
  askInsulin: 'Do you take insulin or a sulfonylurea diabetes medication (such as glimepiride)?',
  yes: 'Yes',
  no: 'No',
  setupDone: (medication: string, dose: string, schedule: string) => `Setup is done.\n${medication}, ${dose}\n${schedule}`,
  factStored: 'Your records are stored on our servers. They are used only to provide this service to you.',
  factDelete: 'You can send "delete" at any time to delete all of it.',
  factWarningSigns: 'Send "warning signs" at any time to read the warning signs in the Medication Guide for your medication.',
  howToLog: 'To log, send a message like "took my shot", "182.4" or "nausea mild". Send "help" for the full list.',
  finishSetupFirst: 'Please finish setup first.',

  // Logging
  site: (site: string) => `Site: ${site}.`,
  nextDose: (when: string) => `Next dose: ${when}.`,
  undoHint: 'Send "undo" to remove it.',
  weightValue: (weight: string) => `${weight}.`,
  symptomLogged: (symptom: string, grade: string) => `${symptom}, ${grade.toLowerCase()}.`,
  askSeverity: (symptom: string) => `${symptom}: how bad is it?`,
  askSymptom: 'Which symptom?',
  askWeight: (unit: string) => `Send your weight as a number, in ${unit}.`,
  weightNotRead: (unit: string) => `I could not read that as a weight in ${unit}. Send a number, like this: 182.4`,
  askQuestion: 'Send your question. I will save it for your next visit.',
  questionForDoctor: 'Question for my doctor',
  doctorReply: 'That is a question for your doctor. I do not answer medical questions. Do you want me to save it to "Questions for my doctor"?',
  nothingSaved: 'OK. Nothing was saved.',
  nothingLogged: 'OK. Nothing was logged.',
  notUnderstood: 'I did not understand that. Do you want to log a dose, your weight, a symptom, or something else? Nothing was logged.',
  help: 'Help',
  whatIsNumber: (value: number) => `What is ${value}?`,
  numberIsDose: (amount: number, unit: string) => `Dose: ${amount} ${unit}`,
  numberIsWeight: (weight: string) => `Weight: ${weight}`,
  neither: 'Neither',
  justNow: 'just now',
  buttonExpired: 'That button is no longer active.',
  doseRepeat: (ago: string) => `You logged a dose ${ago}. Log another one?`,
  undoneWhat: (what: string) => `Removed: ${what}.`,
  nothingToUndo: 'There is nothing to undo.',
  aDose: 'dose',
  aWeight: 'weight',
  aSymptom: 'symptom',
  aQuestion: 'question',

  // Reminders and check-ins. No medication name, no dose.
  reminder: (title: string) => `${title}.`,
  later: 'Later',
  skipToday: 'Skip today',
  reminderLater: 'OK. One more reminder in two hours.',
  reminderSkipped: 'OK. No more reminders for this dose.',
  reminderClosed: 'That reminder is closed. To log a dose now, send "took my shot".',
  weighIn: 'Weekly weigh-in. If you want to log your weight today, send the number.',

  // Viewing
  statusNext: (when: string, countdown: string) => `Next dose: ${when} (${countdown}).`,
  statusDue: (when: string, countdown: string) => `Dose time: ${when} (${countdown}). No dose is logged for it.`,
  statusNoSchedule: 'No dose times are being counted right now.',
  last7Days: 'Last 7 days',
  chartEmpty: 'There is no chart yet. It is drawn after you log a dose in mg.',
  chartNow: 'now',

  // Data
  exportIntro: 'Here are your records as two files: a backup (JSON) and a spreadsheet (CSV).',
  deleteAsk: 'This deletes your setup and every record you logged. It cannot be undone. Delete everything?',
  deleteYes: 'Delete everything',
  deleteNo: 'Keep my records',
  deleteDone: 'Your setup and all your records are deleted. Send any message to start again.',
  deleteKept: 'OK. Nothing was deleted.',
  stopped: 'Reminders and check-ins are off. You can still log. Send "start" to turn them back on.',
  started: 'Reminders and check-ins are on.',
  helpText: [
    'What you can send:',
    '"took my shot" or "done": log a dose',
    '"0.5 left thigh": log a dose with the amount and the site',
    '"182.4": log your weight',
    '"nausea mild": log a symptom',
    '"ask doctor: ..." : save a question for your doctor',
    '"undo": remove the last entry',
    '"status", "week", "chart": see what you logged',
    '"questions": see your saved questions',
    '"warning signs": the warning signs in your Medication Guide',
    '"export": get your records as files',
    '"delete": delete everything',
    '"stop" and "start": turn reminders off and on',
  ].join('\n'),
} as const;

/** Every fixed text above as a flat list, for the copy tests. Functions are called with sample values. */
export function allTemplateTexts(): string[] {
  const out: string[] = [];
  const walk = (v: unknown): void => {
    if (typeof v === 'string') out.push(v);
    else if (typeof v === 'function') out.push(String((v as (...a: unknown[]) => unknown)('Sample', 'sample', 'Sample', 3)));
    else if (v && typeof v === 'object') Object.values(v).forEach(walk);
  };
  walk(REUSED);
  walk(NEW);
  return out;
}
