/** The readers of typed text, one by one. */
import { describe, expect, it } from 'vitest';
import { isQuestion, parseAskDoctor, parseCommand, parseDoseAmount, parseLog, parseTime } from './parse';

describe('parseTime', () => {
  it.each([
    ['9:00 PM', '21:00'],
    ['9pm', '21:00'],
    ['9 p.m.', '21:00'],
    ['12am', '00:00'],
    ['12:30 pm', '12:30'],
    ['21:00', '21:00'],
    ['noon', '12:00'],
    ['at 7:15 am', '07:15'],
  ])('%s is %s', (text, time) => expect(parseTime(text)).toEqual({ kind: 'time', time }));

  it('asks for AM or PM when the hour can be either', () => {
    expect(parseTime('9')).toEqual({ kind: 'ampm', hour: 9, minute: 0 });
    expect(parseTime('9:30')).toEqual({ kind: 'ampm', hour: 9, minute: 30 });
  });

  it.each(['25:00', '9:75', 'evening', '13pm', ''])('does not read "%s"', (text) => expect(parseTime(text)).toBeNull());
});

describe('parseCommand', () => {
  it('is the whole message, nothing more', () => {
    expect(parseCommand('Stop')).toBe('stop');
    expect(parseCommand('/status')).toBe('status');
    expect(parseCommand('warning signs')).toBe('warning');
    expect(parseCommand('should I stop')).toBeNull();
    expect(parseCommand('delete my last weight')).toBeNull();
  });
});

describe('parseDoseAmount', () => {
  it('reads a number with or without a unit', () => {
    expect(parseDoseAmount('2.5')).toEqual({ amount: 2.5, unit: null });
    expect(parseDoseAmount('2.5mg')).toEqual({ amount: 2.5, unit: 'mg' });
    expect(parseDoseAmount('20 units')).toEqual({ amount: 20, unit: 'units' });
    expect(parseDoseAmount('0')).toBeNull();
    expect(parseDoseAmount('about 5')).toBeNull();
  });
});

describe('parseAskDoctor and isQuestion', () => {
  it('takes the question out of "ask doctor: ..."', () => {
    expect(parseAskDoctor('ask doctor: can I switch days?')).toBe('can I switch days?');
    expect(parseAskDoctor('Ask my doctor - is 5 mg next')).toBe('is 5 mg next');
    expect(parseAskDoctor('I will ask my doctor')).toBeNull();
  });

  it('does not take a log for a question', () => {
    for (const text of ['did my shot', 'took my shot', 'done', 'nausea mild', '182.4', 'will take it later']) expect(isQuestion(text)).toBe(false);
    for (const text of ['did I take it', 'is this normal', 'should i stop', 'what dose']) expect(isQuestion(text)).toBe(true);
  });
});

describe('parseLog', () => {
  it('reads the short forms', () => {
    expect(parseLog('done', 'lb')).toEqual({ kind: 'dose', amount: null, unit: null, site: null });
    expect(parseLog('0.5 left thigh', 'lb')).toEqual({ kind: 'dose', amount: 0.5, unit: null, site: 'thigh_l' });
    expect(parseLog('5 mg', 'lb')).toEqual({ kind: 'dose', amount: 5, unit: 'mg', site: null });
    expect(parseLog('182.4', 'lb')).toEqual({ kind: 'number', value: 182.4 });
    expect(parseLog('82 kg', 'lb')).toEqual({ kind: 'weight', kg: 82 });
    expect(parseLog('no appetite', 'lb')).toEqual({ kind: 'symptom', symptom: 'no_appetite', grade: null });
    expect(parseLog('dizzy, moderate', 'lb')).toEqual({ kind: 'symptom', symptom: 'dizziness', grade: 2 });
  });

  it('reads nothing into a message with a "not" in it', () => {
    for (const text of ['not done', "didn't take it", 'no shot today', 'never mind', 'not dizzy']) expect(parseLog(text, 'lb')).toEqual({ kind: 'none' });
  });
});
