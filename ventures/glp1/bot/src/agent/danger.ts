/**
 * The danger cards. Their words come whole from the app's core and are never rewritten here,
 * and never by the model.
 *
 * Two sides can raise a card for a message:
 * - the app's own danger-symptom rules (core/triage.ts), run in the page on every message,
 *   with detail cards off as in the launch build: one fixed card for every serious hit, the
 *   crisis card for a crisis hit;
 * - the model, through the "danger" field of its reply.
 * Either one is enough. The card is its own bubble and stands before the model's reply.
 *
 * The card is in English. A person who writes in Chinese gets the app's own Chinese card: it
 * is in the core as well, and it is the same instruction.
 */
import { alertHits, fixedAlertCard } from '../../../app/src/core/alert';
import type { Lang } from '../../../app/src/core/i18n';
import { guideChoice } from '../../../app/src/core/medGuide';
import { crisisDial, emergencyDial, emergencyRegion, triageCard, triageText, type TriageHit } from '../../../app/src/core/triage';
import { en as APP } from '../../../app/src/web/i18n/en';
import { hans as APP_ZH } from '../../../app/src/web/i18n/zh';
import { F, medicationOf, REGION, triageCtx } from './state';
import type { AgentProfile, AlertItem, Danger } from './types';

const HAN = /[㐀-鿿]/;

/** The language of the card: the app's Chinese card for a message written in Chinese, English for every other. */
export function cardLang(personText: string): Lang {
  return HAN.test(personText) ? 'hans' : 'en';
}

const str = (v: string | { other: string }): string => (typeof v === 'string' ? v : v.other);
const callLine = (number: string, lang: Lang): string => str(lang === 'en' ? APP['triage.call'] : APP_ZH['triage.call']).replace('{number}', number);
const openGuide = (lang: Lang): string => str(lang === 'en' ? APP['guide.open'] : APP_ZH['guide.open']);

export interface RulesResult {
  /** The hits that show a card, most serious first. Empty: the rules did not fire. */
  hits: TriageHit[];
  crisis: boolean;
  /** A hit that shows the fixed card. */
  fixed: boolean;
}

/** The app's danger-symptom rules on one message, with detail cards off. */
export function runRules(text: string, profile: AgentProfile): RulesResult {
  const hits = alertHits(triageText(text, triageCtx(profile)), F.triageDetailCards);
  const crisis = hits.some((h) => h.id === 'crisis');
  return { hits, crisis, fixed: hits.some((h) => h.id !== 'crisis') };
}

export interface CardRequest {
  /** Show the crisis card. */
  crisis: boolean;
  /** Show the fixed "contact your doctor right away" card. */
  fixed: boolean;
  /** False when the card is only about a symptom that was logged as severe: "What you logged". */
  wrote: boolean;
  lang: Lang;
}

/** What the two sides ask for, as one request. Null: no card. */
export function cardRequest(rules: RulesResult | null, model: Danger, severe: TriageHit[], personText: string): CardRequest | null {
  const crisis = (rules?.crisis ?? false) || model === 'crisis';
  const fromText = (rules?.fixed ?? false) || model === 'contact_doctor' || model === 'emergency';
  const fixed = fromText || severe.length > 0;
  if (!crisis && !fixed) return null;
  return { crisis, fixed, wrote: fromText || !severe.length, lang: cardLang(personText) };
}

/**
 * The cards of one request, as the page shows them: the crisis card first, then the fixed card.
 * Title and body are the core's own (fixedAlertCard, which is what alertCards gives for every
 * serious hit when detail cards are off, and triageCard for the crisis card). The crisis card carries its "Call" lines and no button. The fixed card carries the
 * button to the warning signs where the person's brand has a Medication Guide on file.
 */
export function buildAlerts(req: CardRequest, profile: AgentProfile, tz: string): AlertItem[] {
  const where = emergencyRegion(tz, REGION);
  const out: AlertItem[] = [];
  if (req.crisis) {
    const card = triageCard({ id: 'crisis', level: 'crisis' }, where, req.lang);
    const numbers = [crisisDial(where), emergencyDial(where)].filter((n): n is string => n !== null);
    out.push({ kind: 'alert', card: 'crisis', title: card.title, body: card.body, calls: numbers.map((n) => callLine(n, req.lang)), warningButton: null });
  }
  if (req.fixed) {
    // With detail cards off, every serious hit shows this one card, and so does the model's flag.
    const card = fixedAlertCard(where, req.lang, req.wrote);
    const med = medicationOf(profile);
    const hasGuide = med !== null && guideChoice({ drugId: med.drug.id, brand: med.brand }, REGION).kind === 'guide';
    out.push({ kind: 'alert', card: 'fixed', title: card.title, body: card.body, calls: [], warningButton: hasGuide ? openGuide(req.lang) : null });
  }
  return out;
}

/** The fixed card as the core gives it, for the tests and for anyone who wants to compare. */
export function fixedCardText(tz: string, lang: Lang, wrote: boolean): { title: string; body: string } {
  const card = fixedAlertCard(emergencyRegion(tz, REGION), lang, wrote);
  return { title: card.title, body: card.body };
}
