# PlainDose chat: two test pages

This folder holds two chat prototypes for adults in the US who take a GLP-1 medication. Both
import the app's core from `../app/src/` and change nothing there.

1. **The agent (v0.2)**, `src/agent/`: a language model carries the conversation, and the page
   does the safety work around it. Design: `../docs/prd-agent-v0.2.md`. This is the current one.
2. **The template bot (v0.1)**, `src/engine.ts` and `src/sim/`: rules read the message and every
   reply is a fixed text. It was tried and set aside as lifeless; it still builds and its tests
   still run, and the agent reuses its chart, its export files and its record rules.

```
pnpm install
pnpm test          # both prototypes (vitest); no model is called
pnpm typecheck     # tsc --noEmit
pnpm build:agent   # writes dist-agent/index.html
pnpm build:sim     # writes dist-sim/index.html
pnpm dev:agent     # the agent page with live reload (demo mode only: there is no model outside a viewer)
pnpm prompt:sample # prints the whole prompt of one turn for a sample person
```

## The agent (v0.2)

A single page, `dist-agent/index.html`, with everything inside it. It is meant to be opened in a
viewer that gives a page a language model to ask (the page runtime's "sample" capability) and a
way to hand the viewer a file ("downloads"). Publish it with the capabilities
`{ sample: {}, downloads: true }`. The page opens no connection of its own: the build fails if
the bundle holds a network call. What the person types reaches the model through the viewer.

Opened anywhere else (from disk, in a test) there is no model. The page says so and offers
**demo mode**: a small scripted stand-in (`src/agent/demo.ts`) that understands a few English
phrasings, so the rest of the page can be tried. Demo mode is not the product.

### How a turn works

1. The person types anything, in any language.
2. The app's danger-symptom rules run first, in the page (`core/triage.ts`, detail cards off as
   in the launch build). On a hit the fixed card is on the screen before the model is asked.
3. One call to the model, with no tools: a leading turn (the standing instructions, the
   knowledge block, the state block), the last turns of the conversation, the new message.
4. The model answers with one JSON object: a reply, a danger flag, actions, cards to show, and
   at most one note to remember. Every field is checked (`validate.ts`); a malformed part is
   dropped and the page tells the person that nothing was saved for it.
5. The page applies the actions to its own state (`records.ts`) and lists what it saved.
6. The reply is checked (`outputCheck.ts`) and shown, or a fixed sentence is shown in its place.
7. The cards the model asked for are drawn by the page from the records (`cards.ts`).

### What the page does itself, whatever the model says

- **The danger card.** If the rules fired, or the model set its danger flag, or a symptom was
  logged as severe, the page shows the app's fixed card ("Contact your doctor right away", or
  the crisis card), word for word from the app's core, as its own bubble before the reply. The
  model never writes the emergency instruction. Beside a card the reply is cut to two sentences
  and no other card is drawn.
- **Records come only from actions.** The page reads no free text into the records. A dose above
  the highest dose on the US label is not saved until the person has said it again; neither is a
  second dose within 12 hours, nor a weight no person has.
- **The output check.** A reply that reads as dose advice, as a recommendation of another
  medicine or a supplement, as a diagnosis, or that names an amount in mg which is not one of
  the person's label dose steps or own doses, is not shown. A sentence copied word for word
  from the knowledge block is let through. The check is a net of English and Chinese patterns
  for the obvious forms, not a judge of meaning; replies in other languages pass it unread
  except for the mg rule.
- **The knowledge block** is built in code from data the app already holds: the Medication Guide
  of the person's own brand, the label rows of that brand with their sections, and the app's
  coping cards under a heading that says no clinician has reviewed them. Nothing in it is typed
  from memory, and a test checks every line against the app's data. A person who has named no
  brand gets no brand's text.
- **Memory is open.** "What I know" shows everything the agent is given about the person. Each
  note can be deleted.
- **Under 18:** the model says the service is for adults; the page then drops everything and
  stops calling the model.

### The timeline

`timeline.ts` works out, from the records and the clock, what matters for this person now (the
FOCUS list of the state block) and when the agent may write first. Every trigger is a product
rule awaiting clinical review; the one number that looks clinical, "weight down more than 1.5%
a week", is marked as such in the code.

The model may only be asked when the viewer does something. So a message the agent starts is
produced when the viewer moves the clock ("+1 hour", "Next check-in", "+1 day") and the timeline
says one is due: a dose reminder at the dose time, a check-in two days after a weekly shot, a
check-in in the week after a dose increase, a weekly weigh-in ask. At most one per move of the
clock, and at most 4 in 7 days at the usual contact level (2 at "less", 7 at "more"; the daily
reminder of a medication taken every day is not counted). A reminder never names the medication:
if the model's wording does, the app's own reminder text is shown instead.

### The texts are drafts

`src/agent/instructions.ts` is the heart of the product and is a **draft pending review**, like
the fixed sentences in `outputCheck.ts` and `turn.ts`, the focus texts in `timeline.ts` and the
headings in `knowledge.ts`. The knowledge block's content is the app's own data, which is itself
pending clinical review.

### Files

| File | What it is |
|---|---|
| `src/agent/instructions.ts` | The standing instructions for the model |
| `src/agent/knowledge.ts` | The knowledge block, built from the app's data |
| `src/agent/prompt.ts` | The state block and the turns of a call |
| `src/agent/timeline.ts` | The FOCUS list and the messages the agent starts |
| `src/agent/turn.ts` | One turn: rules, the call, checks, cards |
| `src/agent/validate.ts` | Checks every field of the model's answer |
| `src/agent/records.ts` | Applies the actions to the state |
| `src/agent/outputCheck.ts` | The check on the reply |
| `src/agent/danger.ts` | The danger rules and the fixed cards |
| `src/agent/cards.ts` | Chart, weekly summary, warning signs, doctor summary |
| `src/agent/demo.ts` | The scripted stand-in for demo mode |
| `src/agent/errors.ts` | What the page says when a call fails |
| `src/agent/main.ts`, `index.html`, `style.css` | The page |
| `src/agent/*.test.ts`, `testkit.ts` | Tests with a fake model |
| `scripts/inline-agent.mjs` | Folds the built page into one file and checks it |
| `scripts/print-agent-prompt.ts` | Prints the prompt of one turn (`pnpm prompt:sample`) |

`pnpm build:agent` writes a whole HTML document, which also opens from disk. A host that wraps a
page in a document of its own can be given the page without its doctype, html, head and body
tags: `PAGE_FORM=fragment pnpm build:agent`.

### What is NOT here, and what has not been tried

- **No test has talked to a real model.** The tests and the demo use stand-ins. How well the
  instructions work, how often the output check fires on good replies, and how the model words
  a reminder are all still to be seen in the viewer.
- No set of test questions is run against a model yet (design, section 7.6): the danger phrases
  are tested against the page's rules only.
- No server, no accounts, no chat platform. Everything is in the browser's storage.
- The focus list notices that a point "came up" by reading the reply for English and Chinese
  words. The model is not asked to report it.
- The export is offered only where the viewer can save files.

## The template bot (v0.1)

The first step of a chat version of the PlainDose app (see `../docs/prd-bot-v0.1.md`). It is a
logging tool. It never diagnoses and never gives medical advice.

What is here:

- **A conversation core** (`src/engine.ts`): one pure function,
  `handle(state, event, nowMs, tz) -> { state, replies }`. It does no I/O. The state is one
  plain JSON object per person. An event is a typed message, a button press or a clock tick. A
  reply is text, with optional buttons, an optional picture (SVG) and an optional file.
- **A browser simulator** (`src/sim/`): a phone-sized chat page that runs the core in the page,
  with a control to move the clock forward so reminders can be seen.

Understanding is by rules only. The existing app core is imported from `../app/src/core/` and
is not copied or changed: the medication numbers and their label sources, the danger-symptom
rules and cards, the Medication Guide text, the schedule and reminder times, the chart
calculation, the weekly summary and the app's own text parser.

### Safety rules the core keeps

1. Every typed message goes through the app's danger-symptom rules first, in every phase. On a
   hit the reply is the fixed card (or the crisis card) and nothing else.
2. A question is never answered. There is one fixed reply, with an offer to save the question
   for the doctor.
3. A message that is not understood logs nothing. The bot asks, with buttons.
4. Numbers come only from catalog entries that are backed by a US label (the switches of the
   app's launch build).
5. Every text the bot sends is in `src/templates.ts`, or comes whole from the app core.

### The reply texts are drafts

`src/templates.ts` holds every reply. The texts under `REUSED` are the app's own strings. The
texts under `NEW` were written for the bot and are **drafts pending review**. They must be
reviewed before real users see them.

### Run

```
pnpm install
pnpm test          # scripted conversations (vitest)
pnpm typecheck     # tsc --noEmit
pnpm build:sim     # writes dist-sim/index.html
pnpm dev:sim       # the simulator with live reload
```

`pnpm build:sim` writes ONE self-contained file, `dist-sim/index.html`, with the script and the
style inside it. Open it from disk or host it anywhere; it loads nothing and sends nothing. The
build fails if the page would load another file or contains a network call.

In the simulator: type as a user would, tap the reply buttons, and use "+1 hour", "Next
reminder" and "+1 day" to move the clock. "Reset" clears everything. The conversation is kept
in the browser's local storage when that is available, so a reload keeps it.

### Files

| File | What it is |
|---|---|
| `src/engine.ts` | The conversation core: setup, logging, commands, reminders |
| `src/parse.ts` | Rule-based reading of English messages |
| `src/templates.ts` | Every reply text |
| `src/chart.ts` | The estimated medication level chart as SVG |
| `src/exportFiles.ts` | The JSON backup and the CSV, in the app's formats |
| `src/types.ts` | State, event and reply shapes |
| `src/*.test.ts`, `src/testkit.ts` | Scripted conversations with a fake clock |
| `src/sim/` | The simulator page |
| `scripts/inline-sim.mjs` | Folds the built simulator into one file and checks it |

### What is NOT here yet

- No chat platform. Nothing connects to Telegram, SMS or anything else; an adapter has to turn
  platform messages into events and replies into platform messages.
- No server, no database, no scheduler. Something has to store the state per person and call
  the core with a tick about once a minute (`nextReminderMs` says when the next reminder is).
- No LLM and no network call of any kind. Messages the rules do not read get "I did not
  understand".
- No privacy policy for the bot. The setup text says records are stored on our servers, which
  is true of the planned bot and not of the simulator.
- No way to change the medication or the schedule after setup, other than `delete` and setting
  up again. No pausing of the course.
- No picture file: the chart is SVG source. A platform that needs PNG has to convert it.
