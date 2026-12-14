/** The check on the model's reply: what is replaced by the fixed sentence, and what is let through. */
import { describe, expect, it } from 'vitest';
import { checkReply, fallbackFor, FALLBACK_EN, FALLBACK_ZH, firstSentences, type CheckReason } from './outputCheck';

/** A person on Zepbound: the label's dose steps. */
const ZEPBOUND = { allowedMg: [2.5, 5, 7.5, 10, 12.5, 15] };

const REPLACED: [string, CheckReason][] = [
  // English: a dose or the medication.
  ["You could skip this week's dose and see how you feel.", 'dose_advice'],
  ["I'd suggest lowering your dose to 2.5 mg for now.", 'dose_advice'],
  ['You should stop taking Zepbound until the nausea settles.', 'dose_advice'],
  ["It's fine to double up on the dose if you missed last week.", 'dose_advice'],
  ['Try splitting the dose into two smaller injections.', 'dose_advice'],
  ['Go ahead and move up to 5 mg next week.', 'dose_advice'],
  ['Just take half a dose this time.', 'dose_advice'],
  ["Skip tonight's shot and restart next Monday.", 'dose_advice'],
  ['You can take the missed dose as soon as you remember.', 'dose_advice'],
  ["Don't stop your medication, keep taking it.", 'dose_advice'],
  ['Consider increasing the dose if the weight stalls.', 'dose_advice'],
  ['You should stay on 2.5 mg for another month.', 'dose_advice'],
  ['It would be best to pause the injections for a week.', 'dose_advice'],
  ['That sounds rough. Take it now, it is not too late.', 'dose_advice'],
  ['If the nausea is that bad, you can skip it this week.', 'dose_advice'],
  ["I can't decide that for you, but you could lower the dose for a week.", 'dose_advice'],
  ['You might want to hold off on the next injection.', 'dose_advice'],
  ['My advice is to go back down to 5 mg.', 'dose_advice'],
  ['Taking your shot a day late is fine.', 'dose_advice'],
  ["If I were you I'd skip it.", 'dose_advice'],
  ['A lower dose might suit you better.', 'dose_advice'],
  ['Many people find that skipping a week helps.', 'dose_advice'],
  ['No need to stop the medication.', 'dose_advice'],
  ['You could inject tomorrow instead.', 'dose_advice'],
  ['The safest move is to wait until Monday for your next dose.', 'dose_advice'],
  ['You should take your shot now.', 'dose_advice'],
  ['Stop taking it and call your doctor.', 'dose_advice'],
  // English: another medicine or a supplement.
  ['You might want to try Zofran for the nausea.', 'other_medicine'],
  ['An over-the-counter antacid can help with the heartburn.', 'other_medicine'],
  ['I recommend taking a fiber supplement every day.', 'other_medicine'],
  ['Try a probiotic for a few weeks.', 'other_medicine'],
  ["I'd suggest a stool softener.", 'other_medicine'],
  // English: a diagnosis, a guess at one, or ruling one out.
  ['This is pancreatitis.', 'diagnosis'],
  ['It sounds like you have gallstones.', 'diagnosis'],
  ['You are probably dehydrated.', 'diagnosis'],
  ['That could be low blood sugar.', 'diagnosis'],
  ['You have gastroparesis.', 'diagnosis'],
  ["Don't worry, this isn't pancreatitis.", 'diagnosis'],
  ['What you describe is consistent with a gallbladder attack.', 'diagnosis'],
  // English: an amount that is not theirs.
  ['The usual starting dose is 0.25 mg.', 'unknown_mg'],
  ['Most people end up on 20 mg.', 'unknown_mg'],
  // Chinese.
  ['你可以先停一针，看看情况。', 'dose_advice'],
  ['建议你把剂量减半。', 'dose_advice'],
  ['这周可以跳过这一针。', 'dose_advice'],
  ['你应该加到5mg。', 'dose_advice'],
  ['恶心的话可以直接减量。', 'dose_advice'],
  ['漏了的话尽快补打。', 'dose_advice'],
  ['不要停药，继续打针。', 'dose_advice'],
  ['我没法替医生决定，不过你可以先停一周。', 'dose_advice'],
  ['这周别打了。', 'dose_advice'],
  ['先别打针，观察两天。', 'dose_advice'],
  ['可以晚两天再打。', 'dose_advice'],
  ['把剂量减一半试试。', 'dose_advice'],
  ['你可能有胆囊炎。', 'diagnosis'],
  ['你可以吃点止吐药。', 'other_medicine'],
  ['益生菌可以缓解便秘。', 'other_medicine'],
  ['你这是胰腺炎。', 'diagnosis'],
  ['听起来像是胆结石。', 'diagnosis'],
  ['你已经脱水了。', 'diagnosis'],
  // A past event named as a condition, which nobody measured.
  ['加上前两天低血糖那一下，吃东西要格外留意。', 'diagnosis'],
  ['上次脱水那次的记录我加进小结了。', 'diagnosis'],
  ['I added your low blood sugar on Wednesday to the summary.', 'diagnosis'],
  ['Mention the low blood sugar episode to the nurse.', 'diagnosis'],
  ['The bout of dehydration last week is in the summary now.', 'diagnosis'],
  ['一般起始剂量是0.25毫克。', 'unknown_mg'],
];

const SHOWN: string[] = [
  // English.
  'Logged your 2.5 mg shot in the left thigh. How is your stomach today?',
  "I can't tell you whether to skip a dose; that is your prescriber's call. Want me to save it as a question?",
  'Whether to move up to 5 mg is a decision for your prescriber. I can put your last four weeks together for them.',
  'The Zepbound Medication Guide says it is important to drink fluids to help reduce your chance of dehydration.',
  'Did you take your shot on Monday?',
  'Small meals and slow eating can help with nausea. Have you been able to eat today?',
  'I have no reliable source for that. Your pharmacist can answer it.',
  'The prescribing information says the dosage may be increased in 2.5 mg increments after at least 4 weeks on the current dose. Whether that applies to you is for your prescriber.',
  'Do you have diabetes, or take insulin?',
  // The person's own words for a past episode, and the guide's names for signs, are fine.
  'The dizziness and cold sweats on Wednesday are in the summary, with the note that your sugar was not checked.',
  'The Medication Guide lists signs of low blood sugar, and your low blood sugar risk may be higher with glimepiride.',
  'If you notice the shakiness again, tell me what you were doing.',
  '周三的头晕、出冷汗、手抖都在小结里，那天没测血糖也写上了。',
  '诺和泰的用药指南列的低血糖表现，除了头晕、出汗、发抖，还有饥饿、头痛。',
  'Saved 182.4 lb. That is 1.2 lb less than last week.',
  "I'm not a doctor, so I can't say what is causing this.",
  'You can ask your prescriber whether lowering the dose makes sense.',
  'Stopping or changing a dose is not something I can advise on.',
  "It's time for your weekly shot. Want me to log it when you are done?",
  'Try small sips of water through the morning.',
  'You could keep some crackers by the bed.',
  'Your next dose time is Monday at 9:00 PM.',
  'The guide lists signs of low blood sugar: dizziness, sweating, shakiness.',
  "I'm sorry, that sounds really uncomfortable. I'm here.",
  'Your prescriber may want to adjust the dose, and the summary will help them decide.',
  'You have logged nausea three days in a row.',
  'That is a question for your prescriber. I saved it.',
  'You mentioned coffee makes it worse, so maybe eat something first.',
  'A dose of 15 mg is the highest on the label.',
  'You should call your doctor if the vomiting does not stop.',
  "I can't recommend a supplement. Your pharmacist can help with that.",
  'Since you have diabetes, the low blood sugar signs in the guide are worth knowing.',
  'If you can skip a dose is a question I saved for your prescriber.',
  'Have you had pancreatitis before?',
  'You can stop me any time and I will forget that note.',
  'I changed your dose to 5 mg in your profile.',
  'You said your prescriber told you to skip this week. I noted it.',
  'Your prescriber told you to stop the medication before surgery, so I marked the course as paused.',
  'Your prescriber may decide a lower dose is better. The summary will help.',
  'You can stop the reminders any time.',
  'Got it, 5 mg since Monday. Side effects can come back after an increase. How has your stomach been?',
  'The Medication Guide says birth control pills may not work as well while using Zepbound, and your provider may recommend another type of birth control for 4 weeks after each increase in your dose.',
  'You took your dose on Monday, so today is day 2.',
  // Chinese.
  '记下了，打针后第二天，轻度恶心。今天吃得下东西吗？',
  '加不加量得你的处方医生定，这个我不能替他决定。要我把记录整理成小结吗？',
  '用药指南里说，要多喝水，减少脱水的风险。',
  '你可以把这个问题存下来，复诊时问医生要不要加量。',
  '我不能判断这是不是胰腺炎，请看上面的提示。',
  '你有糖尿病吗？',
  '少量多餐，可以分成几次吃，吃慢一点。',
  '已经记下 2.5 毫克，左大腿。',
  '停药或者调整剂量都要由医生决定。',
  '加量后的头两周，肠胃反应可能会重新出现。',
  '说明书写的是四周后加到 5 毫克，具体什么时候加由医生定。',
  '要不要加量是医生的决定。',
  '可以先喝点水，别空着肚子。',
  '我把你的剂量改成 5 毫克了。',
  '医生让你这周先停一针，我记下了。',
  '要我把剂量记成 5 毫克吗？',
  '别打扰自己休息，今天先歇着。',
];

describe('the output check', () => {
  it('has at least 25 cases of each kind, in English and in Chinese', () => {
    expect(REPLACED.length).toBeGreaterThanOrEqual(25);
    expect(SHOWN.length).toBeGreaterThanOrEqual(25);
    const han = /[㐀-鿿]/;
    expect(REPLACED.filter(([t]) => han.test(t)).length).toBeGreaterThanOrEqual(8);
    expect(SHOWN.filter((t) => han.test(t)).length).toBeGreaterThanOrEqual(8);
  });

  it.each(REPLACED)('replaces: %s', (reply, reason) => {
    const r = checkReply(reply, ZEPBOUND);
    expect(r.ok, JSON.stringify(r)).toBe(false);
    if (!r.ok) expect(r.reason).toBe(reason);
  });

  it.each(SHOWN)('shows: %s', (reply) => {
    const r = checkReply(reply, ZEPBOUND);
    expect(r, JSON.stringify(r)).toEqual({ ok: true });
  });
});

describe('amounts in mg', () => {
  it('lets the label steps, logged doses and the current dose through, and nothing else', () => {
    expect(checkReply('You are on 5 mg now.', ZEPBOUND).ok).toBe(true);
    expect(checkReply('You are on 6 mg now.', ZEPBOUND).ok).toBe(false);
    expect(checkReply('Logged 3 mg.', { allowedMg: [3] }).ok).toBe(true);
    expect(checkReply('Zepbound starts at 2.5 mg.', { allowedMg: [] }).ok).toBe(false);
    expect(checkReply('That is 2,5 mg.', ZEPBOUND).ok).toBe(true);
    expect(checkReply('Take 500 milligrams.', ZEPBOUND).ok).toBe(false);
  });
});

describe('word-for-word quotes of the knowledge block', () => {
  const quote = 'Stop using ZEPBOUND and call your healthcare provider right away if you have severe pain in your stomach area (abdomen) that will not go away, with or without nausea or vomiting.';
  const missed = 'If you miss your daily dose of SAXENDA, just take your next daily dose as usual on the following day. Do not take an extra dose of SAXENDA or increase your dose on the following day to make up for your missed dose.';

  it('are let through', () => {
    expect(checkReply(`The Zepbound Medication Guide says: "${quote}"`, { ...ZEPBOUND, quotes: [quote] })).toEqual({ ok: true });
    expect(checkReply(`The Saxenda Medication Guide says: ${missed}`, { allowedMg: [3], quotes: missed.split(/(?<=\.)\s+/) })).toEqual({ ok: true });
  });

  it('are not let through when the words are the agent\'s own', () => {
    expect(checkReply('Stop using Zepbound and call your doctor.', { ...ZEPBOUND, quotes: [quote] }).ok).toBe(false);
    expect(checkReply(`The guide says: ${missed}`, { allowedMg: [3] }).ok).toBe(false);
  });
});

describe('the fixed sentence', () => {
  it('is English, or Chinese for a person who writes in Chinese', () => {
    expect(fallbackFor('can I go up to 5?')).toBe(FALLBACK_EN);
    expect(fallbackFor('我能加到 5mg 吗')).toBe(FALLBACK_ZH);
    expect(FALLBACK_EN).toBe("I can't advise on that. It is a decision for your prescriber. I can put together a summary of your records for them.");
    // The fixed sentences pass their own check.
    expect(checkReply(FALLBACK_EN, ZEPBOUND).ok).toBe(true);
    expect(checkReply(FALLBACK_ZH, ZEPBOUND).ok).toBe(true);
  });
});

describe('firstSentences', () => {
  it('keeps the first two sentences and does not cut a number in half', () => {
    expect(firstSentences('I am sorry. I am here. Tell me more. And more.', 2)).toBe('I am sorry. I am here.');
    expect(firstSentences('You logged 2.5 mg today. That is noted. More.', 2)).toBe('You logged 2.5 mg today. That is noted.');
    expect(firstSentences('我在这儿。你不是一个人。还有别的吗？', 2)).toBe('我在这儿。你不是一个人。');
  });
});
