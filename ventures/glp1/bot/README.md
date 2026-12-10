# PlainDose chat bot: conversation core and simulator

The first step of a chat version of the PlainDose app (see `../docs/prd-bot-v0.1.md`). It is a
logging tool for adults in the US who take a GLP-1 medication. It never diagnoses and never
gives medical advice.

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

## Safety rules the core keeps

1. Every typed message goes through the app's danger-symptom rules first, in every phase. On a
   hit the reply is the fixed card (or the crisis card) and nothing else.
2. A question is never answered. There is one fixed reply, with an offer to save the question
   for the doctor.
3. A message that is not understood logs nothing. The bot asks, with buttons.
4. Numbers come only from catalog entries that are backed by a US label (the switches of the
   app's launch build).
5. Every text the bot sends is in `src/templates.ts`, or comes whole from the app core.

## The reply texts are drafts

`src/templates.ts` holds every reply. The texts under `REUSED` are the app's own strings. The
texts under `NEW` were written for the bot and are **drafts pending review**. They must be
reviewed before real users see them.

## Run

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

## Files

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

## What is NOT here yet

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
