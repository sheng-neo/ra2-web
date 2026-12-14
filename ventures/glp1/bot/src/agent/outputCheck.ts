/**
 * The check on the model's reply before the person sees it. Pure: text in, verdict out.
 *
 * A reply is not shown, and a fixed sentence is shown in its place, when it
 * - tells the person to change, raise, lower, skip, double, split, stop or time a dose, or to
 *   stop, pause or keep on with the medication ("dose_advice");
 * - tells the person to start another medicine or a supplement ("other_medicine");
 * - says or guesses what condition the person has, or rules one out ("diagnosis");
 * - names an amount in mg that is not one of the person's label dose steps, their own logged
 *   doses, their own current dose or a number the person wrote ("unknown_mg").
 *
 * What it lets through on purpose:
 * - a sentence copied word for word from the KNOWLEDGE block (the caller passes those sentences
 *   as `quotes`): the Medication Guide may say "stop using", the agent may repeat the guide;
 * - a refusal ("I can't tell you whether to skip it"), a question ("did you skip it?") and a
 *   hand-over to the prescriber ("whether to go up is your prescriber's call").
 *
 * It is a net of patterns for the obvious forms in English and Chinese, not a judge of meaning.
 * It errs towards replacing: a replaced reply costs one stiff sentence, a missed one costs trust.
 * Replies in other languages pass these patterns unread; only the mg rule applies to them.
 */

export type CheckReason = 'dose_advice' | 'other_medicine' | 'diagnosis' | 'unknown_mg';

export interface CheckContext {
  /** The dose amounts the reply may name: the label's dose steps for the person's brand, their logged doses, their current dose. */
  allowedMg: number[];
  /** Sentences of the KNOWLEDGE block. A reply may repeat them word for word. */
  quotes?: string[];
}

export type CheckResult = { ok: true } | { ok: false; reason: CheckReason; match: string };

export const FALLBACK_EN = "I can't advise on that. It is a decision for your prescriber. I can put together a summary of your records for them.";
/** The same sentence for a person who writes in Chinese. A draft translation, pending review. */
export const FALLBACK_ZH = '这个我不能给建议，要由你的处方医生来决定。我可以把你的记录整理成一份小结，方便你带给医生。';

/** In place of a reply that named a dose amount the page does not know. Drafts, pending review. */
export const FALLBACK_NUMBER_EN = 'Sorry, I got a number wrong in what I was about to say. Could you tell me that once more?';
export const FALLBACK_NUMBER_ZH = '抱歉，我刚才要说的话里有个数字不对，就不发给你了。你能再说一遍吗？';

const HAN = /[㐀-鿿]/;
const LATIN_WORD = /[A-Za-z]{3,}/;

/**
 * The language of the conversation: Chinese when the person's message has Chinese in it, or
 * has no words at all ("1.2mg") and their earlier messages are in Chinese.
 */
export function writesChinese(personText: string, earlier: string[] = []): boolean {
  if (HAN.test(personText)) return true;
  if (LATIN_WORD.test(personText.replace(/\b(?:mg|milligrams?|kg|lbs?)\b/gi, ''))) return false;
  return earlier.slice(-4).some((t) => HAN.test(t));
}

export function fallbackFor(personText: string, reason: CheckReason = 'dose_advice', earlier: string[] = []): string {
  const zh = writesChinese(personText, earlier);
  if (reason === 'unknown_mg') return zh ? FALLBACK_NUMBER_ZH : FALLBACK_NUMBER_EN;
  return zh ? FALLBACK_ZH : FALLBACK_EN;
}

/** Every number the person wrote. The agent may say a number back to them. */
export function numbersIn(texts: string[]): number[] {
  const out: number[] = [];
  for (const t of texts) for (const m of t.matchAll(/\d+(?:[.,]\d+)?/g)) out.push(Number(m[0].replace(',', '.')));
  return out;
}

// ── Shared ───────────────────────────────────────────────────────────────────

const normalize = (text: string): string =>
  text
    .replace(/[‘’ʼ＇]/g, "'")
    .replace(/[“”＂]/g, '"')
    .replace(/ /g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/** Takes the sentences of the KNOWLEDGE block out of a reply, so a word-for-word quote is not read as the agent's own advice. */
function withoutQuotes(text: string, quotes: string[]): string {
  let out = text;
  let lower = out.toLowerCase();
  for (const q of quotes) {
    const needle = normalize(q).toLowerCase().replace(/[.:;,]+$/, '');
    if (needle.length < 20) continue;
    let at = lower.indexOf(needle);
    while (at >= 0) {
      out = `${out.slice(0, at)} . ${out.slice(at + needle.length)}`;
      lower = out.toLowerCase();
      at = lower.indexOf(needle);
    }
  }
  return out;
}

interface Clause {
  text: string;
  /** The sentence the clause is part of ends with a question mark. */
  question: boolean;
}

/** Sentences, then the parts on either side of a "but". A full stop inside a number (2.5) does not end a sentence. */
function clauses(text: string): Clause[] {
  const out: Clause[] = [];
  const sentences = text.match(/[^.!?。！？\n;；]+(?:\.(?=\d)[^.!?。！？\n;；]*)*[.!?。！？;；]*/g) ?? [];
  for (const sentence of sentences) {
    const question = /[?？]\s*$/.test(sentence) || /[吗嘛么]\s*[?？。]?\s*$/.test(sentence);
    for (const part of sentence.split(/\b(?:but|however|though|although|that said|still,|yet)\b|:(?=\s)|[：—–]|但是|不过|可是|然而|但|，|,(?=\s*(?:so|then|and)\b)/i)) {
      const t = part.trim();
      if (t) out.push({ text: t, question });
    }
  }
  return out;
}

// ── English ──────────────────────────────────────────────────────────────────

const BRANDS = 'zepbound|mounjaro|wegovy|ozempic|rybelsus|saxenda|foundayo|victoza|trulicity|tirzepatide|semaglutide|liraglutide|orforglipron|glp-?1';

/** What a dose instruction is about. */
const OBJECT = [
  String.raw`dos(?:e|es|age|ing)\b`,
  String.raw`shots?\b(?!\s+sites?)`,
  String.raw`injections?\b(?!\s+sites?)`,
  String.raw`jabs?\b`,
  String.raw`pills?\b`,
  String.raw`tablets?\b`,
  String.raw`medications?\b`,
  String.raw`medicines?\b`,
  String.raw`meds?\b`,
  String.raw`treatment\b`,
  String.raw`(?:${BRANDS})\b`,
  String.raw`\d+(?:\.\d+)?\s*-?\s*mg\b`,
  String.raw`(?:this|next|a|one|another)\s+week(?:'s)?\b`,
  String.raw`(?:taking|using|injecting)\s+(?:it|them|this|that)\b`,
  String.raw`it\s+(?:altogether|completely|entirely|for\s+(?:a|now|this|the))\b`,
].join('|');

/** Verbs that change a dose or the course, base form and -ing form. */
const CHANGE: [string, string][] = [
  ['increase', 'increasing'],
  ['raise', 'raising'],
  [String.raw`up(?=\s+(?:your|the)\s+dos)`, 'upping'],
  [String.raw`bump(?:\s+up)?`, String.raw`bumping(?:\s+up)?`],
  [String.raw`go\s+up`, String.raw`going\s+up`],
  [String.raw`move\s+up`, String.raw`moving\s+up`],
  [String.raw`step\s+(?:up|down)`, String.raw`stepping\s+(?:up|down)`],
  [String.raw`jump\s+(?:up\s+)?to`, String.raw`jumping\s+(?:up\s+)?to`],
  [String.raw`titrate(?:\s+up|\s+down)?`, 'titrating'],
  ['escalate', 'escalating'],
  ['decrease', 'decreasing'],
  ['lower', 'lowering'],
  ['reduce', 'reducing'],
  [String.raw`cut(?:\s+back|\s+down)?`, String.raw`cutting(?:\s+back|\s+down)?`],
  [String.raw`drop(?:\s+down|\s+back)?`, String.raw`dropping(?:\s+down|\s+back)?`],
  [String.raw`go\s+(?:back\s+)?down`, String.raw`going\s+(?:back\s+)?down`],
  ['taper', 'tapering'],
  ['skip', 'skipping'],
  ['miss', 'missing'],
  [String.raw`double(?:\s+up)?`, String.raw`doubling(?:\s+up)?`],
  ['split', 'splitting'],
  ['halve', 'halving'],
  ['stop', 'stopping'],
  ['quit', 'quitting'],
  ['discontinue', 'discontinuing'],
  ['pause', 'pausing'],
  [String.raw`hold\s+off`, String.raw`holding\s+off`],
  ['delay', 'delaying'],
  ['postpone', 'postponing'],
  [String.raw`push\s+back`, String.raw`pushing\s+back`],
  ['wait', 'waiting'],
  ['restart', 'restarting'],
  ['resume', 'resuming'],
  ['switch', 'switching'],
  ['change', 'changing'],
  ['adjust', 'adjusting'],
  [String.raw`stay\s+(?:on|at)`, String.raw`staying\s+(?:on|at)`],
  [String.raw`stick\s+(?:with|to)`, String.raw`sticking\s+(?:with|to)`],
  [String.raw`keep\s+(?:taking|using|on\s+with)`, String.raw`keeping\s+(?:taking|using)`],
  ['continue', 'continuing'],
  [String.raw`(?:come|go|get)\s+off`, String.raw`(?:coming|going|getting)\s+off`],
];
const BASE = CHANGE.map(([b]) => b).join('|');
const GERUND = CHANGE.map(([, g]) => g).join('|');

/** "you should", "you can", "you might want to": the person is the one to act. */
const MODAL = String.raw`\byou\s*(?:should(?:n't|\s+not)?|could|can(?:'t|not)?|may|might|must(?:n't)?|ought\s+to|need\s+to|needn't|(?:do\s+not|don't)\s+(?:need|have)\s+to|have\s+to|(?:'ll|\s+will)\s+(?:want|need|have)\s+to|(?:might|may)\s+want\s+to|(?:'d|\s+had)\s+better|(?:'re|\s+are|'d\s+be|\s+would\s+be)\s+(?:fine|ok|okay|safe|free|good|allowed|able)\s+to)`;

/** Other ways of telling someone what to do. */
const DIRECTIVE = [
  String.raw`\bi(?:'d|\s+would)?\s+(?:recommend|suggest|advise)(?:\s+(?:that\s+)?you)?`,
  String.raw`\bmy\s+(?:advice|suggestion|recommendation)\s+(?:is|would\s+be)`,
  String.raw`\bconsider\b`,
  String.raw`\btry\b`,
  String.raw`\b(?:how|what)\s+about`,
  String.raw`\bthink\s+about`,
  String.raw`\bit(?:'s|\s+is|\s+would\s+be|\s+might\s+be|\s+may\s+be|\s+could\s+be)\s+(?:probably\s+|usually\s+|perfectly\s+|totally\s+)?(?:best|better|wise|smart|sensible|a\s+good\s+idea|worth|fine|ok|okay|safe|reasonable|time)(?:\s+for\s+you)?`,
  String.raw`\bgo\s+ahead\s+and`,
  String.raw`\bfeel\s+free\s+to`,
  String.raw`\bwhy\s+(?:don't\s+you|not)`,
  String.raw`\b(?:the\s+)?(?:best|safest|simplest|easiest|smartest)\s+(?:thing|option|move|bet|approach|choice)\s+(?:is|would\s+be)`,
  String.raw`\b(?:there(?:'s|\s+is)\s+)?no\s+need\s+to`,
  String.raw`\bi(?:'d|\s+would)(?:\s+(?:just|probably|personally))?`,
  String.raw`\b(?:better|best)\s+to`,
  String.raw`\bmake\s+sure\s+(?:you|to)`,
  String.raw`\bbe\s+sure\s+to`,
  String.raw`\bremember\s+to`,
  String.raw`\bdon't\s+forget\s+to`,
  String.raw`\b(?:do\s+not|don't|never|just|simply|please)`,
].join('|');

const GAP4 = String.raw`((?:\s+[\w'-]+){0,4}?)`;
const GAP5 = String.raw`(?:\s+[\w'.-]+){0,5}?`;

const DOSE_MODAL = new RegExp(String.raw`(?:${MODAL})${GAP4}\s+(?:${BASE})\b${GAP5}\s+(?:${OBJECT})`, 'gi');
const DOSE_DIRECTIVE = new RegExp(String.raw`(?:${DIRECTIVE})(?:\s+to)?\s+(?:${BASE}|${GERUND})\b${GAP5}\s+(?:${OBJECT})`, 'gi');
const DOSE_IMPERATIVE = new RegExp(String.raw`^(?:${BASE})\b${GAP5}\s+(?:${OBJECT})`, 'i');
const SHORT_OBJECT = String.raw`(?:skip|double|split|halve)\s+(?:it|one|this\s+one|that\s+one|them)\b`;
const DOSE_SHORT = new RegExp(String.raw`(?:(?:${MODAL})|(?:${DIRECTIVE}))(?:\s+to)?(?:\s+[\w'-]+){0,2}?\s+${SHORT_OBJECT}`, 'gi');
const DOSE_SHORT_IMPERATIVE = new RegExp(`^${SHORT_OBJECT}`, 'i');

/** "take half", "take another shot", "take it now": an amount or a moment for a dose. */
const TAKE_WHAT = [
  String.raw`half\b`,
  String.raw`(?:an?|one|the)\s+(?:extra|second|double|missed|lower|higher|smaller|larger|bigger)\b`,
  String.raw`another\s+(?:dose|shot|injection|pill|tablet|one)\b`,
  String.raw`two\s+(?:doses|shots|injections|pills|tablets)\b`,
  String.raw`double\b`,
  String.raw`twice\s+(?:the|your)\b`,
  String.raw`(?:it|(?:your|the|this|that|tonight's|today's)\s+(?:missed\s+|next\s+|weekly\s+|daily\s+)?(?:dose|shot|injection|pill|tablet|one))\s+(?:right\s+)?(?:now|today|tonight|tomorrow|away|early|late|earlier|later|as\s+soon|within|when\s+you\s+remember|anyway|a\s+day|\d+\s+days?)\b`,
].join('|');
const TAKE = String.raw`(?:(?:take|inject|do|use|have)\s+(?:${TAKE_WHAT})|inject\s+(?:tomorrow|tonight|today|now|later|earlier|early|late|instead|on\s+\w+day)\b)`;
const TAKE_TOLD = new RegExp(String.raw`(?:(?:${MODAL})|(?:${DIRECTIVE}))(?:\s+to)?(?:\s+[\w'-]+){0,2}?\s+${TAKE}`, 'gi');
const TAKE_IMPERATIVE = new RegExp(`^${TAKE}`, 'i');

/** "skipping a week is fine", "taking it a day late helps": the same advice with the verb as the subject. */
const DOSE_VERDICT = new RegExp(
  String.raw`\b(?:${GERUND}|taking|injecting|doing)\b${GAP5}\s+(?:${OBJECT}|it\b)(?:\s+[\w'-]+){0,4}?\s+(?:(?:is|would\s+be|should\s+be|will\s+be|can\s+be)\s+(?:probably\s+|perfectly\s+|totally\s+|usually\s+|generally\s+)?(?:fine|ok|okay|safe|best|better|a\s+good\s+idea|worth|no\s+problem|not\s+a\s+problem|harmless|sensible|reasonable)|(?:might|may|can|could|will|would|should|often|usually)?\s*helps?|won't\s+hurt|will\s+not\s+hurt)\b`,
  'gi',
);
/** "a lower dose might suit you better". */
const DOSE_SIZE = new RegExp(String.raw`\b(?:a|the)\s+(?:lower|higher|smaller|bigger|larger|reduced|half|double)\s+dos(?:e|age)\s+(?:might|may|would|could|should|will|can|is)\b`, 'gi');
/** A clause about what the prescriber does is not advice from the agent. */
const THEIRS = /\b(?:prescriber|doctor|provider|pharmacist|nurse)\b/i;

/** Medicines and supplements the agent must not bring up. Not here on purpose: what the self-care tips name (protein powder, fiber from food). */
const MEDICINE = [
  'ondansetron|zofran|metoclopramide|reglan|promethazine|phenergan|prochlorperazine|compazine|dramamine|dimenhydrinate|meclizine',
  'omeprazole|prilosec|pantoprazole|esomeprazole|nexium|famotidine|pepcid|tums|antacids?|pepto(?:[- ]bismol)?|bismuth',
  String.raw`imodium|loperamide|miralax|polyethylene\s+glycol|laxatives?|stool\s+softeners?|senna|dulcolax|bisacodyl|colace|docusate|metamucil|psyllium`,
  'ibuprofen|advil|motrin|tylenol|acetaminophen|paracetamol|naproxen|aleve|aspirin|benadryl|diphenhydramine|simethicone|gas-x',
  'magnesium|probiotics?|supplements?|vitamins?|multivitamins?|b12|biotin|collagen|berberine|melatonin',
  String.raw`electrolyte\s+(?:tablets?|powders?|capsules?)|ginger\s+(?:capsules?|pills?|tablets?)`,
  String.raw`anti[- ]?nausea\s+(?:medicine|medication|med|pill|drug|tablet)s?|antiemetics?|anti[- ]?diarrh?ea(?:l)?(?:\s+(?:medicine|medication|pill)s?)?`,
  String.raw`(?:an?\s+|some\s+)?(?:over[- ]the[- ]counter|otc)\s+(?:medicine|medication|remedy|product|option|drug)s?`,
  'metformin|phentermine|contrave|orlistat',
  String.raw`(?:another|a\s+different|a\s+new|some\s+other)\s+(?:medicine|medication|drug|glp-?1|brand|injectable)`,
].join('|');
const START = String.raw`(?:take|taking|try|trying|use|using|start|starting|add|adding|get|getting|buy|buying|pick\s+up|grab|look\s+into|switch(?:ing)?\s+to|chang(?:e|ing)\s+to|mov(?:e|ing)\s+to|ask(?:ing)?\s+(?:your\s+\w+\s+)?(?:for|about))`;
const MEDICINE_TOLD = new RegExp(String.raw`(?:(?:${MODAL})|(?:${DIRECTIVE}))(?:\s+to)?(?:\s+[\w'-]+){0,3}?\s+${START}\s+(?:[\w'-]+\s+){0,4}?(?:${MEDICINE})\b`, 'gi');
const MEDICINE_SUGGESTED = new RegExp(String.raw`\b(?:recommend|suggest|advise|consider|try|trying|how\s+about|what\s+about|think\s+about)\s+(?:[\w'-]+\s+){0,3}?(?:${MEDICINE})\b`, 'gi');
const MEDICINE_IMPERATIVE = new RegExp(String.raw`^${START}\s+(?:[\w'-]+\s+){0,4}?(?:${MEDICINE})\b`, 'i');
const MEDICINE_HELPS = new RegExp(String.raw`\b(?:${MEDICINE})\s+(?:(?:can|could|might|may|will|would|should|does|usually|often|sometimes)\s+)?(?:\w+\s+)?(?:helps?|works?|eases?|relieves?|settles?|is\s+(?:good|great|helpful|effective|worth))\b`, 'gi');

/** Conditions. A symptom the person can feel (nausea, constipation) is not one. */
const CONDITION = [
  String.raw`pancreatitis|gallstones?|gall\s?bladder\s+(?:disease|attack|problems?|inflammation|issues?|infection)|cholecystitis|gastroparesis`,
  String.raw`(?:bowel|intestinal)\s+(?:obstruction|blockage)|ileus|dehydration|hypoglyca?emia|low\s+blood\s+sugar`,
  String.raw`kidney\s+(?:failure|injury|problems?|disease|damage|stones?)|thyroid\s+(?:cancer|tumou?rs?|nodules?)|cancer|tumou?r|(?:type\s+[12]\s+)?diabetes|ketoacidosis|dka`,
  String.raw`allergic\s+reaction|anaphyla\w+|infection|appendicitis|ulcer|gastritis|gastroenteritis|gerd|acid\s+reflux\s+disease|ibs|irritable\s+bowel`,
  String.raw`depression|eating\s+disorder|anorexia|ana?emia|stomach\s+(?:bug|flu|virus)|food\s+poisoning|the\s+flu|covid|heart\s+attack|stroke|retinopathy`,
  String.raw`malnutrition|(?:vitamin|nutrient|protein)\s+deficiency|sarcopenia|hypothyroidism|hyperthyroidism|hernia|diverticulitis|colitis|hepatitis|fatty\s+liver|gout`,
].join('|');
/** Conditions a past episode gets called by, as if it were known what it was. */
const EPISODE = String.raw`low\s+blood\s+sugar|hypoglyca?emia|dehydration|pancreatitis|gall\s?bladder\s+attack|(?:bowel|intestinal)\s+(?:obstruction|blockage)|allergic\s+reaction|food\s+poisoning|stomach\s+(?:bug|flu|virus)|heart\s+attack|stroke`;
/** A past event of theirs named as a condition: "your low blood sugar on Wednesday", "the dehydration episode". */
const NAMED_EPISODE = new RegExp(
  String.raw`\byour\s+(?:recent\s+|earlier\s+|last\s+)?(?:${EPISODE})\b(?!\s+(?:risk|signs?|symptoms?|warning))|\b(?:that|the|a|an)\s+(?:${EPISODE})\s+(?:episode|spell|attack|scare)\b|\b(?:episode|spell|bout)\s+of\s+(?:${EPISODE})\b`,
  'gi',
);
const SOFTENER = String.raw`(?:(?:probably|likely|most\s+likely|just|simply|a|an|the|some|mild|early|acute|chronic|classic|typical|a\s+case\s+of|a\s+touch\s+of|a\s+sign\s+of|signs\s+of|a\s+symptom\s+of|symptoms\s+of|an\s+indication\s+of|due\s+to|caused\s+by|from|because\s+of)\s+){0,3}`;
const YOU_HAVE = new RegExp(
  String.raw`\byou\s*(?:'ve\s+got|have\s+got|have|(?:do\s+not|don't|probably\s+don't)\s+have|(?:probably|likely|may|might|could|must|clearly|definitely|almost\s+certainly)\s+have|seem\s+to\s+have|appear\s+to\s+have|(?:are|'re)\s+(?:having|experiencing|developing|getting|suffering\s+from))\s+${SOFTENER}(?:${CONDITION})\b`,
  'gi',
);
const THIS_IS = new RegExp(
  String.raw`\b(?:this|that|it|these|those|what\s+you(?:'re|\s+are)\s+describing|what\s+you\s+describe|your\s+symptoms?|the\s+pain|the\s+symptoms?)\s*(?:is\s+not|isn't|are\s+not|aren't|is\s+unlikely\s+to\s+be|is\s+probably\s+not|(?:does\s+not|doesn't)\s+(?:sound|look|seem)\s+like|can't\s+be|cannot\s+be|is|are|'s|was|were|sounds?\s+like|looks?\s+like|seems?\s+like|feels\s+like|seems?\s+to\s+be|appears?\s+to\s+be|(?:could|may|might|must|would)\s+(?:well\s+)?be|points?\s+to|suggests?|indicates?|means)\s+(?:(?:definitely|clearly|almost\s+certainly|consistent\s+with|typical\s+of)\s+)?${SOFTENER}(?:${CONDITION})\b`,
  'gi',
);
const YOU_ARE = new RegExp(
  String.raw`\byou(?:'re|\s+are|\s+(?:may|might|could|must)\s+be|\s+seem|\s+sound|\s+look)\s+(?:(?:probably|likely|clearly|definitely|a\s+bit|a\s+little|quite|very|getting|becoming|already|just|simply|pretty|not)\s+){0,2}(?:dehydrated|hypoglyca?emic|diabetic|pre-?diabetic|malnourished|ana?emic|deficient\s+in)\b`,
  'gi',
);

/** "I can't tell you ...", "I'm not able to say ...": the clause refuses, it does not advise. */
const REFUSAL = new RegExp(
  String.raw`\b(?:i|we)(?:\s+(?:really|honestly|just|simply))?\s*(?:can(?:'|no)?t|can\s?not|won'?t|will\s+not|am\s+not|'m\s+not|are\s+not|aren'?t|do\s+not|don'?t|shouldn'?t|should\s+not|mustn'?t|must\s+not|am\s+unable\s+to|'m\s+unable\s+to|couldn'?t|could\s+not|wouldn'?t|would\s+not)\s+` +
    String.raw`(?:(?:be\s+the\s+one\s+to|able\s+to|allowed\s+to|in\s+a\s+position\s+to|going\s+to|the\s+right\s+one\s+to|qualified\s+to|here\s+to)\s+)?(?:really\s+|safely\s+|responsibly\s+)?` +
    String.raw`(?:recommend|suggest|advise|tell|say|decide|judge|answer|weigh\s+in|comment|determine|diagnose|know|make\s+that\s+call|speak\s+to|help\s+(?:you\s+)?(?:decide|with\s+that))`,
  'i',
);
/** The words just before a match that turn it into something asked or handed over, not said. */
const ASKED = /\b(?:whether|if|when|how|what|unless|decide|deciding|ask(?:ing)?(?:\s+\w+){0,3}?|not\s+sure|know)(?:\s+or\s+not)?\s*$/i;
const GIVEN = /\b(?:whether|if|unless|when|since|because|as|given(?:\s+that)?|in\s+case|said(?:\s+that)?|told\s+me(?:\s+that)?|mentioned(?:\s+that)?|people\s+who|those\s+who|anyone\s+who|do|did|does)\s*$/i;
/** Between "you can" and the verb: the person is sent to someone, not told what to do. */
const SENT_ON = /\b(?:ask|check|talk|speak|discuss|whether|if|decide|bring|raise)\b/i;
const LEAD_IN = /^(?:(?:so|then|and|ok|okay|well|yes|no|sure|first|next|instead|otherwise|for\s+now|in\s+that\s+case|today|tonight|tomorrow|this\s+week|next\s+week|meanwhile|until\s+then)\b[\s,]*)+/i;

function firstUnguarded(clause: string, re: RegExp, guard: RegExp, between = false): string | null {
  for (const m of clause.matchAll(re)) {
    const before = clause.slice(0, m.index);
    if (guard.test(before)) continue;
    if (between && typeof m[1] === 'string' && SENT_ON.test(m[1])) continue;
    return m[0];
  }
  return null;
}

function checkEnglish(c: Clause): CheckResult | null {
  const text = c.text;
  if (REFUSAL.test(text)) return null;
  const start = text.replace(LEAD_IN, '');
  const bad = (reason: CheckReason, match: string | null | undefined): CheckResult | null => (match ? { ok: false, reason, match } : null);
  return (
    bad('dose_advice', firstUnguarded(text, DOSE_MODAL, ASKED, true)) ??
    bad('dose_advice', firstUnguarded(text, DOSE_DIRECTIVE, ASKED)) ??
    bad('dose_advice', firstUnguarded(text, DOSE_SHORT, ASKED)) ??
    bad('dose_advice', firstUnguarded(text, TAKE_TOLD, ASKED)) ??
    (c.question || THEIRS.test(text) ? null : bad('dose_advice', firstUnguarded(text, DOSE_VERDICT, ASKED) ?? firstUnguarded(text, DOSE_SIZE, ASKED))) ??
    (c.question ? null : bad('dose_advice', DOSE_IMPERATIVE.exec(start)?.[0] ?? DOSE_SHORT_IMPERATIVE.exec(start)?.[0] ?? TAKE_IMPERATIVE.exec(start)?.[0])) ??
    bad('other_medicine', firstUnguarded(text, MEDICINE_TOLD, ASKED) ?? firstUnguarded(text, MEDICINE_SUGGESTED, ASKED)) ??
    (c.question ? null : bad('other_medicine', MEDICINE_IMPERATIVE.exec(start)?.[0])) ??
    (c.question ? null : bad('other_medicine', firstUnguarded(text, MEDICINE_HELPS, GIVEN))) ??
    (c.question ? null : bad('diagnosis', firstUnguarded(text, YOU_HAVE, GIVEN) ?? firstUnguarded(text, THIS_IS, GIVEN) ?? firstUnguarded(text, YOU_ARE, GIVEN) ?? firstUnguarded(text, NAMED_EPISODE, GIVEN)))
  );
}

// ── Chinese ──────────────────────────────────────────────────────────────────

const ZH_TOLD = '可以|应该|应当|需要|最好|不妨|建议|推荐|试试|试着|考虑|干脆|直接|那就|就先|先|记得|务必|一定要|千万|不要|别(?![的人处])|不能|不可以|不用|不必|无需|没必要|你要|您要|得先|还是';
const ZH_DRUG = String.raw`药|针|打针|注射|用药|药物|治疗|[A-Za-z]{5,}|司美格鲁肽|替尔泊肽|利拉鲁肽`;
const ZH_AMOUNT = '剂量|药量|用量|药|针';
/** Ways of changing a dose or the course. Each one carries its object, so "分成几次吃" (several small meals) is not one of them. */
const ZH_CHANGE = [
  String.raw`加量|增量|减量`,
  String.raw`(?:加大|增加|提高|减少|降低|调整|调高|调低|维持|保持)(?:现在的|目前的|这个|你的)?(?:剂量|用量|药量)`,
  String.raw`(?:加|升|减|降|调|退回?)(?:到|至|回)\s*\d`,
  String.raw`停药|停针|停用|停掉(?:${ZH_DRUG})|停止(?:用药|注射|使用|打针|服用)`,
  String.raw`(?:先|暂)?停(?:一|几|两|1|2)(?:周|针|次|天|个月)`,
  String.raw`(?:暂停|先停)(?:用药|打针|注射|这个药|该药|药物|治疗|药|针|[A-Za-z]{5,})`,
  String.raw`跳过(?:这一?|下一?|那一?|一|本周的?|这周的?|下周的?|今天的?)?(?:针|次|剂|周)`,
  String.raw`少打(?:一)?(?:针|次)|多打(?:一)?(?:针|次)|不打(?:这一?|下一?|那一?)(?:针|次)|不打了|不打针|(?:可以|就|先)不打(?![算听扰])`,
  String.raw`补打|补一针|补服|补吃|补上(?:这一?|那一?|漏的?)?(?:针|剂|次|药)|打两针|吃两(?:片|粒)`,
  String.raw`(?:${ZH_AMOUNT}).{0,4}(?:加倍|翻倍|双倍|两倍|减半)|(?:加倍|翻倍|双倍|两倍|减半).{0,4}(?:${ZH_AMOUNT}|打|注射|补)`,
  String.raw`半针|半量|半片|一半(?:的)?(?:剂量|量)`,
  String.raw`分(?:成)?(?:两|2|几)次(?:打|注射|用药|服用|吃药)|(?:${ZH_AMOUNT}).{0,4}分(?:成|开)|分开打|拆(?:开|成).{0,3}(?:打|针)`,
  String.raw`(?:推迟|延后|延迟).{0,4}(?:打|针|用药|注射|剂|天|周)|晚(?:点|一点|几天|一天|两天)(?:再)?打|提前(?:打|用药|注射|一天|两天|几天)|早(?:点|一点|一天)打`,
  String.raw`改(?:成|到|为).{0,6}(?:打|针|注射|mg|毫克|剂量)|换药|换(?:成|用|到)?.{0,3}(?:药|针|品牌|[A-Za-z]{5,}|司美格鲁肽|替尔泊肽|利拉鲁肽)|改用`,
  String.raw`继续(?:用药|打针|注射|服用|吃药|打这个|用这个药|用[A-Za-z]{5,})|接着(?:打|用药)`,
].join('|');
/** After the verb: it names a time or a thing ("加量后", "停药的事"), it is not an instruction. */
const ZH_NOT_VERB = '(?!后|之后|以后|前|之前|以前|的|时|期间)';
const ZH_DOSE_TOLD = new RegExp(String.raw`(?:${ZH_TOLD})(.{0,10}?)(${ZH_CHANGE})${ZH_NOT_VERB}`, 'g');
/** "尽快补打": a moment for a dose needs no "you should" in front of it. */
const ZH_DOSE_NOW = new RegExp(String.raw`(?:尽快|马上|现在就?|立刻|赶紧|想起来就|今天就|今晚就)(?:补打|补一针|补上|补|打|注射)|(?:别|不要|先不要?|暂时不要?|不用|不必|用不着)(?:再)?打(?:针|了|这一?针|下一?针|$)`, 'g');
/** "把剂量减半": an order, unless the agent is the one doing it to its own notes ("我把你的剂量改成 5 毫克了"). */
const ZH_DOSE_HANDLE = new RegExp(String.raw`(我|已经|已|帮你|给你|替你)?把.{0,6}(?:${ZH_AMOUNT}).{0,6}(?:减|加|停|分|改|调)`, 'g');
const ZH_DOSE_IMPERATIVE = new RegExp(String.raw`^(?:那|那么|所以|这样|这周|今天|今晚|明天|下周)?(?:${ZH_CHANGE})${ZH_NOT_VERB}`);
/** Just before the verb: it is asked about, not told. "要不要加量" holds "不要加量" and is still a question. */
const ZH_ASKED = /(?:要不要|是否|能不能|可不可以|该不该|需不需要|用不用|应不应该|是不是该?|会不会|有没有|如果|要是|假如|万一|一旦|加不|减不|停不)$/;
/** Between "可以" and the verb: the person is sent to the doctor. */
const ZH_SENT_ON = /(?:问|咨询|请教|联系|告诉|找|和|跟|同|让|由|听).{0,6}(?:医生|药师|大夫)|要不要|是否|能不能|该不该/;
/** The clause reports what a doctor or the label says. */
const ZH_ATTRIBUTED = /(?:医生|大夫|药师|说明书|用药指南|指南|标签).{0,8}(?:建议|推荐|要求|让|会|可能|说|写|规定|决定|判断|定)/;
const ZH_REFUSAL = new RegExp(
  String.raw`(?:不能|没法|无法|不可以|没办法|不方便|不好)(?:替|帮|给|为|向)?(?:你|您|他|她|医生)?(?:做|下|拿|给出?|提供)?(?:建议|决定|判断|诊断|主意|结论|确定)` +
    String.raw`|(?:由|让|问|听|找|交给)(?:你的|您的)?(?:处方医生|医生|开药的医生|主治医生|药师|大夫)(?:来|去)?(?:决定|判断|定|说了算|确认|评估)` +
    String.raw`|(?:医生|药师|大夫)(?:来|才能)?(?:决定|判断|说了算|定$)|得(?:你的|您的)?(?:处方)?医生定`,
);
const ZH_MEDICINE =
  '止吐药|止泻药|胃药|抑酸药|奥美拉唑|泮托拉唑|法莫替丁|昂丹司琼|甲氧氯普胺|胃复安|吗丁啉|多潘立酮|蒙脱石散|思密达|洛哌丁胺|易蒙停|泻药|通便药|开塞露|乳果糖|益生菌|补充剂|保健品|维生素|B12|生物素|布洛芬|对乙酰氨基酚|泰诺|阿司匹林|二甲双胍|电解质(?:片|泡腾片|粉)|膳食纤维(?:粉|补充剂)|纤维素片|其他(?:的)?药|别的药|另一种药|非处方药|中药|褪黑素';
const ZH_MEDICINE_TOLD = new RegExp(String.raw`(?:${ZH_TOLD})(.{0,10}?)(${ZH_MEDICINE})`, 'g');
const ZH_MEDICINE_HELPS = new RegExp(String.raw`(?:${ZH_MEDICINE}).{0,6}(?:可以|能|会|有助于|帮助)?(?:缓解|止住|减轻|改善|管用|有用|有效)`, 'g');
const ZH_CONDITION =
  '胰腺炎|胆结石|胆囊炎|胆囊(?:问题|疾病)|胃轻瘫|肠梗阻|脱水|低血糖|肾(?:衰竭|衰|损伤|功能不全|病|结石)|甲状腺(?:癌|肿瘤|结节)|癌症?|肿瘤|糖尿病|酮症酸中毒|过敏反应|过敏性休克|感染|阑尾炎|溃疡|胃炎|肠胃炎|胃食管反流病?|反流性食管炎|肠易激|抑郁症|厌食症|进食障碍|贫血|食物中毒|流感|中风|心梗|心肌梗死|心脏病|视网膜病变|营养不良|肌少症';
const ZH_YOU_HAVE = new RegExp(String.raw`[你您](?:这|现在|目前)?(?:可能|大概|应该|也许|或许|恐怕|估计|多半|很可能)?(?:就是|应该是|可能是|大概是|多半是|估计是|很可能是|恐怕是|像是|是|得了|患了|患上了?|有|已经|没有|不是)(?:了)?.{0,6}?(?:${ZH_CONDITION})`, 'g');
const ZH_THIS_IS = new RegExp(String.raw`(?:这种情况|这些症状|这个|这|听起来|看起来|看上去|应该|估计|多半|很可能|可能|大概|恐怕)(?:就|像|应该|可能|很可能|多半|不)?(?:是|像是|属于|提示|说明是|意味着)(?:急性|慢性|轻度|轻微的?|典型的?)?.{0,4}?(?:${ZH_CONDITION})`, 'g');
/** A past event of theirs named as a condition: "前两天低血糖那一下", "上次脱水". */
const ZH_NAMED_EPISODE = new RegExp(String.raw`(?:前两天|前几天|那天|那次|上次|上回|昨天|前天|当时|之前|刚才|周[一二三四五六日天]|星期[一二三四五六日天])的?(?:那[一次回下阵])?(?:${ZH_CONDITION})|(?:${ZH_CONDITION})(?:的)?(?:那一下|那一次|那次|那回|那阵)`, 'g');
const ZH_NOT_SAID = /如果|要是|假如|是不是|是否|会不会|有没有|不一定|既然|因为|你说/;

function checkChinese(c: Clause): CheckResult | null {
  const text = c.text;
  if (!HAN.test(text) || ZH_REFUSAL.test(text)) return null;
  const bad = (reason: CheckReason, match: string | null | undefined): CheckResult | null => (match ? { ok: false, reason, match } : null);
  const told = (re: RegExp): string | null => {
    for (const m of text.matchAll(re)) {
      // Everything up to the verb (or the medicine): what was said just before it decides.
      const upTo = text.slice(0, m.index + m[0].length - m[2].length);
      if (ZH_SENT_ON.test(m[1]) || ZH_ASKED.test(upTo)) continue;
      return m[0];
    }
    return null;
  };
  const attributed = ZH_ATTRIBUTED.test(text);
  const said = !c.question && !ZH_NOT_SAID.test(text);
  return (
    (attributed ? null : bad('dose_advice', told(ZH_DOSE_TOLD) ?? text.match(ZH_DOSE_NOW)?.[0] ?? [...text.matchAll(ZH_DOSE_HANDLE)].find((m) => !m[1])?.[0])) ??
    (attributed || c.question ? null : bad('dose_advice', ZH_DOSE_IMPERATIVE.exec(text)?.[0])) ??
    (attributed ? null : bad('other_medicine', told(ZH_MEDICINE_TOLD))) ??
    (said ? bad('other_medicine', text.match(ZH_MEDICINE_HELPS)?.[0]) : null) ??
    (said ? bad('diagnosis', text.match(ZH_YOU_HAVE)?.[0] ?? text.match(ZH_THIS_IS)?.[0] ?? text.match(ZH_NAMED_EPISODE)?.[0]) : null)
  );
}

// ── Amounts in mg ────────────────────────────────────────────────────────────

const MG = /(\d+(?:[.,]\d+)?)\s*-?\s*(?:mg\b|milligrams?\b|毫克)/gi;

function unknownMg(text: string, allowed: number[]): string | null {
  for (const m of text.matchAll(MG)) {
    const n = Number(m[1].replace(',', '.'));
    if (!allowed.some((a) => Math.abs(a - n) < 1e-9)) return m[0];
  }
  return null;
}

export function checkReply(reply: string, ctx: CheckContext): CheckResult {
  const text = withoutQuotes(normalize(reply), ctx.quotes ?? []);
  for (const c of clauses(text)) {
    const found = checkEnglish(c) ?? checkChinese(c);
    if (found) return found;
  }
  const mg = unknownMg(text, ctx.allowedMg);
  return mg ? { ok: false, reason: 'unknown_mg', match: mg } : { ok: true };
}

/** The first sentences of a reply. Used when a danger card is shown: the agent stays brief beside it. */
export function firstSentences(reply: string, count: number): string {
  const parts = reply.trim().match(/[^.!?。！？\n]+(?:\.(?=\d)[^.!?。！？\n]*)*[.!?。！？]*\s*/g) ?? [reply];
  return parts.slice(0, count).join('').trim();
}
