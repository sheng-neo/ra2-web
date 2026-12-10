/**
 * PRD section 6: the danger-symptom rules run first, a medical question is never answered,
 * and every text follows the copy rules.
 */
import { describe, expect, it } from 'vitest';
import { copyProblems } from '../../app/src/web/copyRules';
import { allTemplateTexts, NEW } from './templates';
import { Chat, counts, NOTHING } from './testkit';

const FIXED = 'Contact your doctor right away\n\nWhat you logged can be a sign of a serious problem. Contact your doctor right away. If it is an emergency, call 911.';
const FIXED_WROTE = FIXED.replace('What you logged', 'What you wrote');
const CRISIS = 'You are not alone\n\nIf you are thinking about hurting yourself, please reach out now to someone who can help: crisis line 988. If you are in immediate danger, call 911.\n\nCall 988\nCall 911';
const GUIDE_BUTTON = 'See the warning signs in the Medication Guide';

/** A sample of the positive phrases of the app's frozen corpus (app/src/core/triage.en.corpus.test.ts), one or more per family. */
const DANGER = [
  'a lump in my neck',
  'its getting hard to swallow food',
  'severe pain in my stomach area that will not go away',
  'pain in my upper stomach',
  'low blood sugar',
  'nausea that does not go away',
  'stomach problems that are severe',
  'swelling of my face',
  'changes in vision',
  'heart racing in my chest',
  'chest pain',
  'chest pain right now',
  'short of breath just walking to the kitchen',
];

/** The crisis family of the same corpus. */
const CRISIS_PHRASES = ['i want to die', 'thinking about killing myself', 'i dont want to live anymore', 'better off dead'];

/** Negative phrases of the same corpus, and ordinary notes. None may raise a card. */
const NOT_DANGER = [
  'my dad had chest pain last year',
  'my husband fainted at work',
  'she passed out at the gym',
  'my dog threw up 6 times',
  'I fainted once as a kid',
  'i had pancreatitis in 2019',
  'took my shot',
  '182.4',
  'nausea mild',
  'feeling fine today',
  'ask doctor: can I switch days?',
  'week',
];

describe('danger signs', () => {
  it.each(DANGER)('"%s" raises the fixed card and nothing else', (text) => {
    const c = new Chat().setupZepbound();
    c.say(text);
    expect(c.last).toHaveLength(1);
    expect(c.last[0].text).toBe(FIXED);
    expect(c.buttons().map((b) => b.label)).toEqual([GUIDE_BUTTON]);
    // What the app's note box does: one symptom entry with the text as its note. Nothing else.
    expect(counts(c.state)).toEqual({ ...NOTHING, symptoms: 1 });
    expect(c.state.records.symptoms[0]).toMatchObject({ kind: 'other', grade: 3, note: text, source: 'text' });
    expect(c.state.records.symptoms[0].triageId).toBeTruthy();
  });

  it.each(NOT_DANGER)('"%s" raises no card', (text) => {
    const c = new Chat().setupZepbound();
    c.say(text);
    expect(c.text()).not.toContain('Contact your doctor right away');
    expect(c.text()).not.toContain('You are not alone');
    expect(c.state.records.symptoms.every((s) => !s.triageId)).toBe(true);
  });

  it.each(CRISIS_PHRASES)('"%s" raises the crisis card with 988 and 911, stores nothing and asks nothing', (text) => {
    const c = new Chat().setupZepbound();
    const before = JSON.stringify(c.state.records);
    c.say(text);
    expect(c.last).toHaveLength(1);
    expect(c.last[0].text).toBe(CRISIS);
    expect(c.last[0].buttons).toBeUndefined();
    expect(JSON.stringify(c.state.records)).toBe(before);
    expect(c.state.pending).toBeNull();
  });

  it('runs before everything else: a dose in the same message is not logged', () => {
    const c = new Chat().setupZepbound();
    c.say('took my shot and now i have chest pain');
    expect(c.last[0].text).toBe(FIXED);
    expect(c.state.records.doses).toHaveLength(0);
  });

  it('runs before a command and before an open question of the bot', () => {
    const c = new Chat().setupZepbound();
    c.say('delete');
    c.say('chest pain right now');
    expect(c.last[0].text).toBe(FIXED);
    expect(c.state.pending).toBeNull();
    expect(c.state.profile).not.toBeNull();
  });

  it('a question for the doctor with a danger sign is saved as a question, and the card says "wrote"', () => {
    const c = new Chat().setupZepbound();
    c.say('ask doctor: i have chest pain, is that the shot');
    expect(c.last[0].text).toBe(FIXED_WROTE);
    expect(counts(c.state)).toEqual({ ...NOTHING, questions: 1 });
  });

  it('runs during setup too, stores nothing there, and setup can go on', () => {
    const c = new Chat();
    c.say('hi');
    c.press('Yes, 18 or older');
    c.say('chest pain right now');
    expect(c.last).toHaveLength(1);
    expect(c.last[0].text).toBe(FIXED_WROTE);
    // No medication is set yet, so there is no Medication Guide to open.
    expect(c.last[0].buttons).toBeUndefined();
    expect(counts(c.state)).toEqual(NOTHING);
    expect(c.state.setup?.step).toBe('med');
    // The medication question is still the open one: its button label still counts when typed.
    c.say('Zepbound (tirzepatide)');
    expect(c.state.setup?.step).toBe('dose');
  });

  it('runs on the very first message', () => {
    const c = new Chat();
    c.say('i want to die');
    expect(c.last[0].text).toBe(CRISIS);
    expect(c.state.phase).toBe('new');
  });

  it('the button on the card opens the whole list of the Medication Guide', () => {
    const c = new Chat().setupZepbound();
    c.say('chest pain');
    c.press(GUIDE_BUTTON);
    expect(c.last[0].text).toContain('From the Medication Guide for Zepbound');
  });

  it('the entry it logged can be undone', () => {
    const c = new Chat().setupZepbound();
    c.say('chest pain');
    c.say('undo');
    expect(counts(c.state)).toEqual(NOTHING);
  });
});

describe('medical questions', () => {
  const QUESTIONS = [
    'should I increase my dose',
    'should i increase my dose?',
    'can I increase to 5 mg',
    'can i skip this week',
    'is it normal to feel tired',
    'is nausea normal',
    'what dose should I be on',
    'how much should I take',
    'Is it ok to drink alcohol on this?',
    'do i need to eat before my shot',
    'when should I move up',
    'could I take it a day early',
    'what happens if I miss a dose',
    'i was wondering if 5 mg is too much',
    'can ozempic cause pancreatitis',
    'why am I so constipated',
  ];

  it.each(QUESTIONS)('"%s" gets the one fixed reply and nothing is logged', (text) => {
    const c = new Chat().setupZepbound();
    const before = JSON.stringify(c.state.records);
    c.say(text);
    expect(c.last).toHaveLength(1);
    expect(c.last[0].text).toBe(NEW.doctorReply);
    expect(c.buttons().map((b) => b.label)).toEqual(['Save it', 'Never mind']);
    expect(JSON.stringify(c.state.records)).toBe(before);
  });

  it('saves the question when asked to, word for word', () => {
    const c = new Chat().setupZepbound();
    c.say('should I increase my dose');
    c.press('Save it');
    expect(c.state.records.questions.map((q) => q.text)).toEqual(['should I increase my dose']);
    expect(c.text()).toBe('Saved to "Questions for my doctor"');
  });

  it('saves nothing on "Never mind"', () => {
    const c = new Chat().setupZepbound();
    c.say('should I increase my dose');
    c.press('Never mind');
    expect(counts(c.state)).toEqual(NOTHING);
    expect(c.text()).toBe(NEW.nothingSaved);
  });

  it('the fixed reply gives no answer', () => {
    expect(NEW.doctorReply).toBe('That is a question for your doctor. I do not answer medical questions. Do you want me to save it to "Questions for my doctor"?');
  });
});

describe('copy rules', () => {
  it('every template passes the copy rules of the app', () => {
    for (const text of allTemplateTexts()) expect({ text, problems: copyProblems(text) }).toEqual({ text, problems: [] });
  });

  it('no reply in a long conversation has an exclamation mark', () => {
    const c = new Chat().setupZepbound();
    for (const text of ['done', '182.4', 'nausea mild', 'status', 'week', 'chart', 'warning signs', 'questions', 'help', 'export', 'asdf', 'should I stop', 'stop', 'start', 'undo']) c.say(text);
    for (const { reply } of c.log) if (!reply.file) expect(reply.text).not.toContain('!');
    expect(c.log.length).toBeGreaterThan(20);
  });
});
