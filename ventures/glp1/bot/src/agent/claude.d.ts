/**
 * The two capabilities of the page runtime this page uses, as far as it uses them. The runtime's
 * own type definitions are the authority; this is the subset, written down so the page compiles
 * without them.
 *
 * - `claude.use(name)` resolves the capability, or null when this view cannot run it. Outside a
 *   viewer there is no `window.claude` at all.
 * - "sample": a function with a `json` member. One call: turns in, one JSON value out. It
 *   rejects with a plain object `{ code, message, text?, reason? }`.
 * - "downloads": `save({ filename, data })` asks the viewer to save a file the page made.
 * - "db": the page's own document store, for the test log the person can turn on.
 */
interface PlainDoseSampleTurn {
  role: 'user' | 'assistant';
  content: string;
}

interface PlainDoseSampleOptions {
  onText?: (update: { text: string; delta: string }) => void;
  signal?: AbortSignal;
  modelTier?: 'default' | 'complex' | 'quick';
  cache?: boolean;
}

interface PlainDoseSample {
  (input: string | PlainDoseSampleTurn[], options?: PlainDoseSampleOptions): Promise<{ text: string; truncated: boolean }>;
  json(input: string | PlainDoseSampleTurn[], options?: PlainDoseSampleOptions): Promise<unknown>;
}

interface PlainDoseDownloads {
  save(request: { filename: string; data: string }): Promise<{ status: 'saved' | 'delivered' }>;
}

/** "db": the page's own document store. Only what the test log uses. Rejects with `{ code, message }`. */
interface PlainDoseDb {
  collection(path: string): { doc(id: string): { set(data: Record<string, unknown>): Promise<void> } };
}

interface PlainDoseRuntime {
  use(name: 'sample'): Promise<PlainDoseSample | null>;
  use(name: 'downloads'): Promise<PlainDoseDownloads | null>;
  use(name: 'db'): Promise<PlainDoseDb | null>;
}

interface Window {
  claude?: PlainDoseRuntime;
}
