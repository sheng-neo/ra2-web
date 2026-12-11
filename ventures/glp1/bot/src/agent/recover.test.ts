import { describe, expect, it } from 'vitest';
import { recoverAnswer } from './recover';

describe('recoverAnswer', () => {
  it('reads an answer that was valid JSON all along, also with text around it', () => {
    expect(recoverAnswer('{"reply":"Hi.","danger":"none","actions":[],"show":[],"memory_note":null}')).toEqual({ reply: 'Hi.', danger: 'none', actions: [], show: [], memory_note: null });
    expect(recoverAnswer('Here it is:\n```json\n{"reply":"Hi."}\n```')).toEqual({ reply: 'Hi.' });
  });

  it('repairs straight quotes inside the reply, the way a Chinese reply quotes back the person', () => {
    const raw = '{"reply": "好的，你每次打的是"1.2mg"，对吗？", "danger": "none", "actions": [{"type":"set_profile","fields":{"doseMg":1.2}}], "show": [], "memory_note": null}';
    expect(() => JSON.parse(raw)).toThrow();
    expect(recoverAnswer(raw)).toEqual({ reply: '好的，你每次打的是"1.2mg"，对吗？', danger: 'none', actions: [{ type: 'set_profile', fields: { doseMg: 1.2 } }], show: [], memory_note: null });
  });

  it('repairs line breaks inside the reply, and quotes inside the memory note', () => {
    const raw = '{"reply": "Got it.\nHow is your stomach?", "danger": "none", "actions": [], "show": [], "memory_note": "says "coffee" makes it worse"}';
    expect(recoverAnswer(raw)).toMatchObject({ reply: 'Got it.\nHow is your stomach?', memory_note: 'says "coffee" makes it worse' });
  });

  it('repairs the reply when it is the last key, and keeps escapes the model wrote itself', () => {
    expect(recoverAnswer('{"danger": "none", "reply": "He said "ok" and \\"fine\\""}')).toEqual({ danger: 'none', reply: 'He said "ok" and "fine"' });
  });

  it('takes the last answer when the model wrote it more than once, as it did in a real test', () => {
    const one = '{"reply":"好的，我先按 1 毫克记下。","danger":"none","actions":[],"show":[],"memory_note":null}';
    const two = '{"reply":"好的，我先按 1 毫克记在你的资料里。你一般每周哪一天打？","danger":"none","actions":[{"type":"set_profile","fields":{"doseMg":1}}],"show":[],"memory_note":null}';
    const raw = `好的，我先按 1 毫克记下。\n\n${one}\n\nWait — I must output only the JSON.\n\n${two}`;
    expect(recoverAnswer(raw)).toEqual(JSON.parse(two));
    // A brace inside a reply string does not end the object.
    expect(recoverAnswer('x {"reply":"a } b","danger":"none"} y')).toEqual({ reply: 'a } b', danger: 'none' });
  });

  it('gives up on anything else', () => {
    expect(recoverAnswer('')).toBeNull();
    expect(recoverAnswer('I cannot help with that.')).toBeNull();
    expect(recoverAnswer('[1, 2]')).toBeNull();
    // Cut short: no closing brace for the object.
    expect(recoverAnswer('{"reply": "Got it. How')).toBeNull();
    // Broken outside the free-text fields.
    expect(recoverAnswer('{"reply": "Hi.", "actions": [{"type": "log_weight", "value": 180 lb}]}')).toBeNull();
  });
});
