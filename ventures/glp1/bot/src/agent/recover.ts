/**
 * A second try at reading an answer the page runtime could not parse as JSON.
 *
 * The model is asked for one JSON object. The usual way it gets this wrong is inside the reply
 * text: a straight double quote around words it quotes back ("1.2mg"), or a line break. Both
 * end the JSON string early. This file repairs exactly those two faults in the two free-text
 * fields, "reply" and "memory_note", and then parses again. Anything else stays a failure:
 * the result still goes through every check in validate.ts, like any other answer.
 */

/** The keys of the answer, in any order. A free-text field ends where the next key begins. */
const KEYS = ['reply', 'danger', 'actions', 'show', 'memory_note'] as const;
const NEXT_KEY = new RegExp(String.raw`"\s*,\s*"(?:${KEYS.join('|')})"\s*:`, 'g');

function parse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** Escapes what cannot stand inside a JSON string: straight quotes not yet escaped, and control characters. */
function escapeInside(value: string): string {
  let out = '';
  for (let i = 0; i < value.length; i += 1) {
    const ch = value[i];
    if (ch === '\\') {
      // An escape the model wrote itself is kept as it is, with the character it escapes.
      out += ch + (value[i + 1] ?? '');
      i += 1;
    } else if (ch === '"') out += '\\"';
    else if (ch === '\n') out += '\\n';
    else if (ch === '\r') out += '\\r';
    else if (ch === '\t') out += '\\t';
    else if (ch < ' ') out += ' ';
    else out += ch;
  }
  return out;
}

/** Repairs the string value of one key, or returns the text unchanged when the key is not a string here. */
function repairField(body: string, key: 'reply' | 'memory_note'): string {
  const open = new RegExp(String.raw`"${key}"\s*:\s*"`).exec(body);
  if (!open) return body;
  const start = open.index + open[0].length;
  NEXT_KEY.lastIndex = start;
  const next = NEXT_KEY.exec(body);
  // The last key of the object ends at the closing brace.
  const end = next ? next.index : /"\s*\}\s*$/.exec(body.slice(start))?.index;
  if (end === undefined) return body;
  const at = next ? end : start + end;
  return body.slice(0, start) + escapeInside(body.slice(start, at)) + body.slice(at);
}

/** Each top-level {...} in the text, read the way JSON reads strings. */
function objectsIn(text: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let start = -1;
  let inString = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inString) {
      if (ch === '\\') i += 1;
      else if (ch === '"') inString = false;
    } else if (ch === '"') {
      if (depth > 0) inString = true;
    } else if (ch === '{') {
      if (depth === 0) start = i;
      depth += 1;
    } else if (ch === '}' && depth > 0) {
      depth -= 1;
      if (depth === 0) out.push(text.slice(start, i + 1));
    }
  }
  return out;
}

function readObject(body: string): Record<string, unknown> | null {
  for (const candidate of [body, repairField(repairField(body, 'reply'), 'memory_note')]) {
    const value = parse(candidate);
    if (typeof value === 'object' && value !== null && !Array.isArray(value)) return value as Record<string, unknown>;
  }
  return null;
}

/**
 * The answer read from the raw text, or null when it cannot be read even after the repair. When
 * the model wrote more than one answer ("... Wait, I must output only the JSON. {...}"), the
 * last complete one with a reply is the answer.
 */
export function recoverAnswer(text: string): Record<string, unknown> | null {
  const whole = objectsIn(text);
  for (let i = whole.length - 1; i >= 0; i -= 1) {
    const value = readObject(whole[i]);
    if (value && typeof value.reply === 'string') return value;
  }
  // A quote inside the reply throws the scan off: the span from the first brace to the last.
  const first = text.indexOf('{');
  const last = text.lastIndexOf('}');
  if (first < 0 || last <= first) return null;
  return readObject(text.slice(first, last + 1));
}
