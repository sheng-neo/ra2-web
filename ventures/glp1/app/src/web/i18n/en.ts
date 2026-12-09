/**
 * English screen copy. This file is the source of the message keys: every other language
 * must have the same keys (see Messages in translate.ts).
 *
 * Copy rules: plain words, sentence case, no exclamation marks. No dose advice. The curve is
 * always called "estimated medication level". Safety and health texts are translations of the
 * Chinese copy in zh.ts and are PENDING CLINICAL REVIEW; do not soften or strengthen them.
 *
 * Placeholders are written {name}. A message that changes with a number is written as
 * { one, other } and is chosen by the `count` parameter.
 */
import type { Msg } from './translate';

export const en = {
  // ── App shell ──
  'app.title': 'GLP-1 companion',
  'app.shortTitle': 'GLP-1 companion',
  // The Chinese description promises results (muscle, no regain). The English one only says what the app does.
  'app.description': 'A GLP-1 medication companion. Log your shots or pills, your weight and how you feel.',
  'app.loading': 'Loading…',
  'app.loadingRecords': 'Loading your records…',
  'tab.today': 'Today',
  'tab.trends': 'Trends',
  'tab.ask': 'Ask',
  'tab.me': 'Me',
  // The third tab when only the list of questions for the doctor is on it.
  'tab.questions': 'Questions',

  // ── Shared ──
  'common.close': 'Close',
  'common.undo': 'Undo',
  'common.save': 'Save',
  'common.delete': 'Delete',
  'common.confirm': 'Confirm',
  'common.logIt': 'Log it',
  'common.ok': 'OK',
  'common.photo': 'Photo',
  'common.language': 'Language',
  'common.colon': ': ',
  'action.logShot': 'Log shot',
  'action.logPill': 'Log pill',

  // ── Setup ──
  'onb.under18.title': 'Sorry',
  'onb.under18.body': 'This app is not available to people under 18. For your medication and eating, please follow your doctor and your parents.',
  // Where checking "Under 18" ends setup.
  'onb.under18.stopTitle': 'This app is for adults',
  'onb.under18.stopBody': 'You need to be 18 or older to use this app, so setup stops here. Nothing you entered was saved.',
  // The same stop when setup is being redone: the earlier profile and records are still stored.
  'onb.under18.stopBodySaved': 'You need to be 18 or older to use this app, so setup stops here. The records you saved before are still on this phone. "Delete all data" removes them, along with any counts this phone has shared.',
  'onb.under18.restart': 'Start over',
  'onb.back': 'Back',
  'onb.hello.title': "Hi, I'm your GLP-1 companion",
  // The Chinese line also promises results (muscle, no regain). The English line only says what you can log.
  'onb.hello.sub': 'Log your shots or pills, your weight and how you feel. No sign-up. Setup takes about 90 seconds.',
  // Used where food and protein are hidden. In English the two lines are the same.
  'onb.hello.subPlain': 'Log your shots or pills, your weight and how you feel. No sign-up. Setup takes about 90 seconds.',
  'onb.region': 'Where are you?',
  'onb.unit': 'Which unit for weight?',
  'onb.scriptNote': 'Chinese is shown in Simplified characters for now. A Traditional version is in progress.',
  'onb.drug.title': 'Which medication do you take?',
  'onb.drug.search': 'Search by name',
  'onb.drug.pickBrand': 'Choose your brand in the list above to continue.',
  'onb.status.title': 'Your status',
  'onb.status.escalating': 'Increasing dose',
  'onb.status.maintenance': 'Maintenance dose',
  'onb.status.not_started': 'Not started yet',
  'onb.status.stopped': 'Stopped',
  'onb.dose.title': 'Dose',
  'onb.dose.example': 'For example, {dose}',
  'onb.freq.title': 'How often',
  'onb.freq.weekly': 'Same day each week',
  'onb.freq.daily': 'Every day',
  'onb.freq.interval': 'Every few days',
  'onb.freq.intervalLabel': 'Days between doses',
  'onb.freq.time': 'Usual time',
  'onb.lastDose.stopped': 'When was your last dose',
  'onb.lastDose.recent': 'When was your most recent dose',
  'onb.weeksOnDose': 'Weeks on this dose so far',
  'onb.weeksOnDose.example': 'For example, 3',
  'onb.drug.skipNote': 'If you have not started a medication yet, or just want to look around, you can skip this step.',
  'onb.body.title': 'Height and weight',
  'onb.height.cm': 'Height (cm)',
  'onb.height.ftIn': 'Height',
  'onb.height.feet': 'Feet',
  'onb.height.inches': 'Inches',
  'onb.height.ft': 'ft',
  'onb.height.in': 'in',
  'onb.weight.now': 'Current weight ({unit})',
  'onb.weight.goal': 'Goal weight ({unit}, optional)',
  'onb.body.note': 'Used to calculate your daily protein target.',
  // Where there is no protein target, height is not asked.
  'onb.body.titleWeight': 'Your weight',
  'onb.body.noteWeight': 'Your current weight is the starting point of your weight trend. You can leave these blank.',
  'onb.safety.title': 'A few safety questions',
  'onb.safety.sub': 'Check any that apply to you. I will adjust the tips to match.',
  // Where the app gives no tips.
  'onb.safety.subPlain': 'Check any that apply to you.',
  'onb.safety.kidneyOrLiver': 'Kidney or liver disease',
  'onb.safety.pregnancy': 'Pregnant, trying to get pregnant, or breastfeeding',
  'onb.safety.insulinOrSU': 'Taking insulin or a sulfonylurea diabetes medication (such as glimepiride)',
  'onb.safety.eatingDisorder': 'A history of an eating disorder',
  'onb.safety.under18': 'Under 18',
  'onb.safety.pregnancyWarn': 'Please contact the doctor who prescribes your medication. I will turn off the goal weight.',
  'onb.safety.kidneyWarn': 'Please check your protein target with your doctor. I will not set one automatically.',
  'onb.ai.title': 'About AI',
  'onb.ai.body': 'If this phone cannot read something you type or a photo you take, it is sent to an AI service (Claude, from Anthropic) to be read. The only other things sent with it are the name of your medication and your units.',
  'onb.ai.point1': 'It is not used to train models',
  'onb.ai.point2': 'Photos are discarded once they are read. They are not stored on our servers',
  'onb.ai.point3': 'Your weight and food details are not sent to the AI to answer questions',
  'onb.ai.optional': 'It is fine to say no. You can log everything by hand, and you can change this any time under Me.',
  'onb.prev': 'Back',
  'onb.next': 'Next',
  'onb.skip': 'Skip',
  'onb.noAi': 'No AI',
  'onb.agree': 'Agree and start',
  // The last button of setup where there is no AI step.
  'onb.start': 'Start',
  // The three optional questions. The choices name kinds of tools, never a product.
  'onb.about.title': 'Three quick questions',
  'onb.about.sub': 'These are optional. Tap an answer, or leave a question blank.',
  'onb.about.time.title': 'How long have you been on your medication?',
  'onb.about.time.not_started': 'Not started yet',
  'onb.about.time.under_1_month': 'Less than 1 month',
  'onb.about.time.1_to_3_months': '1 to 3 months',
  'onb.about.time.3_to_12_months': '3 to 12 months',
  'onb.about.time.over_1_year': 'More than a year',
  'onb.about.before.title': 'Before this app, how did you keep track of your medication?',
  'onb.about.before.nothing': 'I did not keep track',
  'onb.about.before.notes_or_spreadsheet': 'Notes or a spreadsheet',
  'onb.about.before.tracker_app': 'Another tracker app',
  'onb.about.before.drug_maker_app': "The drug maker's app",
  'onb.about.before.other': 'Something else',
  'onb.about.heard.title': 'Where did you hear about this app?',
  'onb.about.heard.app_store_search': 'App store search',
  'onb.about.heard.friend_or_family': 'A friend or family member',
  'onb.about.heard.online_community': 'An online community',
  'onb.about.heard.web_search': 'A web search',
  'onb.about.heard.other': 'Somewhere else',
  'onb.about.note': 'Your answers are saved with your profile on this phone.',
  // Where the next screen asks about anonymous counts.
  'onb.about.noteCounts': 'Your answers are saved with your profile on this phone. On the next screen you choose whether to share them as part of usage counts.',

  // ── Anonymous counts ──
  // The list below must name everything that is sent, and nothing that is not. It follows
  // CountEvent in src/core/counts.ts: change the two together.
  'counts.title': 'Share usage counts?',
  'counts.intro': 'This is up to you. The app works the same either way.',
  'counts.what': 'If you say yes, this app sends a few counts to our own server. They help us see whether the app is useful to people. This is everything that is sent:',
  'counts.item.id': 'A random ID made on this phone, and the app version',
  'counts.item.answers': 'Your answers to the three setup questions, if you gave any',
  'counts.item.form': 'Whether your medication is a shot or a pill',
  'counts.item.activated': 'Whether you logged a dose in the first 8 days after setup',
  'counts.item.weekly': 'For each week after that, the week number and whether you logged a dose (yes or no)',
  'counts.item.week2': 'Whether you logged a dose in your second week',
  'counts.item.streak': 'Whether you kept logging your doses for four weeks',
  'counts.item.paused': 'Whether you marked your medication as paused or stopped',
  'counts.item.pro': 'Whether you tapped "I would want this" about Pro',
  'counts.item.day': 'With each of these, the number of days since you finished setup. The phone sends no date and no time of day',
  'counts.never': 'The counts never include the name of your medication, your dose, your weight, your symptoms, your questions, your time zone or your language.',
  // The server stores the date a count arrived with it (server/count.ts). With the day number, that date dates the event.
  'counts.received': 'Our server notes the date each count arrives, but not the time of day. Counts are sent soon after they happen, so that date is usually the date of the thing counted.',
  'counts.notShared': 'We do not sell these counts, and we do not share them with other companies. A hosting company runs the server for us.',
  // What a browser adds to every request by itself. The server stores none of it (server/count.ts).
  'counts.address': "Like anything sent over the internet, a count also shows the receiving server your phone's network address, the kind of phone and browser you use, and its language setting. Our server does not store these with the counts.",
  'counts.change': 'You can change this at any time under Me. If you turn it off, the counts already sent from this phone are deleted from our server.',
  'counts.share': 'Share usage counts',
  'counts.decline': 'Do not share',

  // ── Today ──
  // "Maintenance" is kept for the dose stage ("Maintenance dose"); the time after stopping has its own name.
  'today.status.stopped': 'After stopping',
  'today.status.shotToday': 'Shot taken today',
  'today.status.daysSinceShot': 'Day {days} after your shot',
  'today.status.escalation': 'Dose increase period',
  'today.next.pill': 'Next pill: {when} ({countdown})',
  'today.next.shot': 'Next shot: {when} ({countdown})',
  // The wait after a pill, in the words of the US prescribing information ("wait at least 30 minutes before eating food, drinking beverages or taking other oral medications"). Do not shorten it.
  'today.fasting': { one: 'Wait at least {count} more minute before you eat, drink or take other oral medications', other: 'Wait at least {count} more minutes before you eat, drink or take other oral medications' },
  'today.noRegimen': 'No medication set up yet. ',
  'today.noRegimen.link': 'Set it up under Me',
  'today.startWorkout': 'Start workout',
  'today.seeAlert': 'See the alert again',
  'today.unwell': 'Log a symptom',
  'today.fastLoss': 'You lost more than 1.5% of your weight each week for the last two weeks. That is on the fast side. Make sure you get enough protein. You can talk it over with your doctor.',
  'today.curve.open': 'See the estimated medication level chart',
  'curve.title': 'Estimated medication level',
  'curve.aria': 'Estimated medication level chart',
  // The two chart numbers are read from US prescribing information. Do not call them averages: some are the middle of a range.
  'today.curve.note': 'An estimate based on numbers from US prescribing information. It is not a measurement and cannot be used to adjust your dose.',
  // Full build: shown on Today and on Trends for a medication that has no chart.
  'today.noCurve': 'No chart for this medication. The chart is drawn only for weekly shots that have a half-life and a time to peak from US prescribing information.',
  // Launch build: shown in place of the chart for a medication that has none (a daily medication, "Other / custom", or numbers that are not label-backed).
  'curve.unavailable': 'An estimate for this medication is not available yet.',
  // Both builds: the medication has chart numbers, but per brand, and the saved medication names no brand (tirzepatide without Zepbound or Mounjaro).
  // {brands} is "Zepbound and Mounjaro". The first line is for a person whose list offers those brands; the second for everyone else.
  'curve.chooseBrand': 'The chart uses two numbers from US prescribing information, and they are stated differently for {brands}. So the chart needs to know your brand. To choose it, go to Me and tap "{button}".',
  'curve.twoLabels': 'No chart for this medication yet. The chart uses two numbers from US prescribing information, and they are stated differently for {brands}. The app does not choose between them.',
  'today.log.title': "Today's log",
  'today.log.empty': 'Nothing logged yet. Type a note below, or tap a button.',
  // Where there is no note box.
  'today.log.emptyButtons': 'Nothing logged yet. Tap a button below to log.',
  'protein.title': 'Protein',
  'protein.askDoctor': '<b>{grams}</b> g today. You checked kidney or liver disease, so please check your protein target with your doctor. You can enter it by hand under Me.',
  'protein.ofFloor': '/ {floor} g',
  'protein.done': '{pct}% done',
  'protein.gap': '{gap} g to go to reach your minimum.',
  'protein.reached': "You reached today's minimum.",
  'protein.ideal': ' Ideal: {low}–{high} g.',
  'log.pill': 'Pill',
  'log.shot': 'Shot',
  'log.shotAt': 'Shot · {site}',
  'log.grams': '{grams} g',
  'log.gramsRange': '{grams} g ±{spread}',
  'log.weight': 'Weight',
  'log.alerted': '⚠ Alert',
  'log.workout': 'Workout · {routine}',
  'log.delete': 'Delete {item}',
  'workout.light': 'Light',
  'workout.standard': 'Standard',

  // ── Trends ──
  'trends.title': 'Trends',
  // Weekly summary: numbers only. No advice and no judgement.
  'weekly.title': 'Weekly summary',
  'weekly.range': '{from} to {to}',
  'weekly.doses': 'Doses logged',
  'weekly.dosesOf': '{logged} of {scheduled} scheduled',
  'weekly.weight': 'Weight change',
  'weekly.symptomDays': 'Days with a symptom logged',
  'weekly.none': '–',
  'weekly.note': 'These are counts of what you logged. Scheduled doses come from the schedule you set, counted up to now. Weight change is your last weigh-in minus your first one in these days. It shows when there are two or more.',
  'trends.curve.note': 'The last 14 days and the next 7 days. The solid line is what has happened. The dashed line assumes you take your planned doses from now on. A planned dose that is overdue is not counted until you log it. 100 = the highest point after long-term use of this dose.',
  'trends.method.link': 'How this is calculated',
  // The Chinese text ends with "not a measurement of the concentration in blood". English says "lab measurement" instead.
  'trends.method.body':
    'The chart uses a standard model of how the body takes in and clears a medication (first-order absorption and elimination). The model needs two numbers. The half-life is the time the body takes to clear half of a dose. The time to peak is the time from a dose to the highest level. Both come from the pharmacokinetics section of the US prescribing information for {name}. For {name} the chart uses a half-life of {halfLife} hours and a time to peak of {peak} hours. Where that section gives one value or a median, the chart uses it. Where it gives only a range, the chart uses the middle of the range. The chart uses these same two numbers for every person on this medication. They are not measured in you. People absorb and clear medication at very different speeds. Only doses you logged in mg are used. This line is an estimate. It only helps you picture roughly where the medication level is. It is not a lab measurement and cannot be used to adjust your dose.',
  'trends.curve.emptyTitle': 'Estimated medication level',
  'trends.curve.empty': 'After you log semaglutide or tirzepatide shots in mg, an estimated medication level chart will show here.',
  'trends.workouts.title': 'Workouts',
  'trends.workouts.body': { one: '<b>{count}</b> workout in the last 7 days (2–3 a week is suggested).', other: '<b>{count}</b> workouts in the last 7 days (2–3 a week is suggested).' },
  'weight.title': 'Weight',
  'weight.empty': 'Weigh in 3 times within a week to see your 7-day average trend.',
  'weight.avgTitle': 'Weight (7-day average)',
  'weight.aria': 'Weight trend',
  'weight.summary': 'Now <b>{now}</b> · Lowest {low}',
  'weight.start': ' · Start {start}',
  'weight.regain.green': 'Up {pct}% from your lowest point. This is normal variation.',
  'weight.regain.yellow': 'Up {pct}% from your lowest point. Look back at your eating and activity over the last two weeks.',
  'weight.regain.orange': 'Up {pct}% from your lowest point. It is a good idea to talk with your doctor.',
  'weight.note': 'Unit: {unit}. A single weigh-in can move up or down by {swing} because of water and food. Watch the average.',
  'symptomDays.title': 'Symptoms by day after your shot',
  'symptomDays.day0': 'Shot',
  'symptomDays.found': 'Orange marks your high-symptom days. The Today tab uses them to plan lighter days.',
  // Where the Today tab has no daily advice.
  'symptomDays.foundPlain': 'Orange marks the days after your shot when you logged the most symptoms.',
  'symptomDays.needMore': 'After 3 full cycles are logged, this will find your own high-symptom days ({count} so far).',
  'proteinWeek.title': 'Protein, last 7 days',
  'proteinWeek.note': 'Days you reached your minimum ({floor} g): {hit} of 7. Days with nothing logged do not count.',

  // ── Me ──
  'me.title': 'Me',
  'me.med.title': 'Medication',
  'me.med.stoppedNote': 'After you stop, the Today tab switches to its after-stopping view: keep up your protein and workouts, and watch for weight regain. If you start your medication again, change this status back to "{escalating}". Your history is kept.',
  'me.med.none': 'Not set up yet.',
  'me.med.change': 'Change medication or redo setup',
  'me.med.setup': 'Set up medication',
  'me.reminder.title': 'Reminders',
  'me.reminder.body': "The most reliable way: add it to your phone's built-in calendar, which will alert you on time. The reminder does not name your medication.",
  'me.reminder.add': 'Add to phone calendar',
  'me.reminder.note': 'If you change your medication time, add it again and delete the old calendar event.',
  // Reminders by the phone itself (the native app only). When and what a reminder says is fixed in core/reminders.ts.
  'me.reminder.phone.title': 'Remind me on this phone',
  'me.reminder.phone.body': 'A notification at your dose time. It does not name your medication. Reminders are set on this phone only. Nothing is sent anywhere.',
  'me.reminder.phone.on': 'Turn on reminders',
  'me.reminder.phone.off': 'Turn off reminders',
  // {when} is the date and time of the next reminder, as the app writes the next dose elsewhere.
  'me.reminder.phone.next': 'Reminders are on. Next: {when}',
  'me.reminder.phone.none': 'Reminders are on. The next one is set after you log a dose.',
  'me.reminder.phone.denied': 'Notifications are turned off for this app in your phone settings. Turn them on there, then try again.',
  'me.reminder.phone.setupFirst': 'Set your medication and its time first.',
  // Shown when the course is stopped, paused or not started: there is no dose to remind about.
  'me.reminder.phone.notActive': 'Reminders are for the time you are taking your medication. You can turn them on once you are taking it again.',
  'me.protein.title': 'Protein target',
  'me.protein.auto': 'Automatic',
  'me.protein.manual': 'Enter my own',
  'me.protein.off': 'None',
  'me.protein.placeholder': 'Minimum grams per day',
  'me.protein.formula': 'Based on a reference weight of {ref}: minimum {floor} g, ideal {low}–{high} g. This formula is still waiting for review by a dietitian.',
  'me.display.title': 'Display',
  'me.display.unit': 'Weight unit',
  'me.display.dayStart': 'When your day starts (set it later if you work nights or go to bed late)',
  'me.display.hour': '{hour}',
  'me.display.largeText': 'Large text',
  'me.ai.title': 'AI recognition',
  'me.ai.allow': 'Allow text and photos this phone cannot read to be sent to AI',
  'me.ai.note': 'Only what you type, your photos, your medication name and your units are sent. They are not used for training, and photos are not kept. With this off, you can still log everything by hand.',
  'me.backup.title': 'Backup and export',
  'me.backup.cloud': 'Your records are saved in your Claude account (only you can see them). Sign in to the same account on another phone to see them there. You can also export a copy at any time.',
  // Says where the records are kept and that there is no backup. It makes no promise about what leaves the phone.
  'me.backup.local': "Right now your records are kept in this phone's browser, with no backup. You could lose them if you change phones, clear the browser, or do not open the app for a long time. Please export a copy regularly.",
  // The same notice in the native app, where there is no browser. iOS removes an app's records when the app is deleted.
  'me.backup.localApp': 'Right now your records are kept in this app on this phone, with no backup. You could lose them if you change phones or delete the app. Please export a copy regularly.',
  // Shown in the native app when a file could not be handed to the phone's share sheet.
  'toast.exportFailed': 'The file could not be created. Please try again.',
  'me.backup.export': 'Export backup',
  'me.backup.csv': 'Export spreadsheet (CSV)',
  'me.backup.restore': 'Restore from backup',
  'me.backup.fileName': 'glp1-backup-{date}.json',
  'me.backup.csvName': 'glp1-records-{date}.csv',
  // The Pro row. Nothing is promised and nothing is unlocked.
  'me.pro.title': 'Pro',
  'me.pro.row': 'Want Pro?',
  'pro.sheet.body': 'Pro is not available yet. There is nothing to buy.',
  'pro.sheet.ask': 'If a paid version is something you would want, you can tell us here. Tapping the button does not unlock or change anything.',
  'pro.sheet.want': 'I would want this',
  'pro.sheet.thanks': 'Thanks. Your answer is saved.',
  'pro.sheet.counted': 'Your tap is sent with your usage counts.',
  'pro.sheet.notCounted': 'You are not sharing usage counts, so your tap is not sent to us.',
  'me.counts.title': 'Usage counts',
  'me.counts.toggle': 'Share usage counts',
  'me.counts.on': 'On. A few counts are sent to our own server.',
  'me.counts.off': 'Off. No counts are sent.',
  // Shown while sharing is on, so a person can name the ID if they write to us about their counts.
  'me.counts.id': 'Your random ID: {id}',
  'me.counts.details': 'See what is sent',
  'me.counts.deleting': 'The request to delete the counts from this phone has not gone through yet. The app will try again when it is online.',
  'me.about.title': 'About',
  'me.about.body':
    'This is a test version. The danger-symptom alerts, coping cards, protein formula and medication numbers are all still waiting for clinical review. Medication names are used only to identify your medication. Trademarks belong to their owners. This app is not connected to any company that makes medications. It does not sell medication, promote products or show ads.',
  // Shown with the logging-tool notice, which already says the app is not affiliated with any drug maker.
  'me.about.bodyShort': 'Medication names are used only to identify your medication. Trademarks belong to their owners. This app does not sell medication, promote products or show ads.',
  'me.wipe.title': 'Delete all data',
  'me.wipe.confirm': 'Tap again to permanently delete all records',

  // ── Ask ──
  'ask.title': 'Ask',
  'ask.intro': 'AI answers are not ready yet. For now, see how to handle common situations. Save any question you are unsure about and ask your doctor at your next visit.',
  'ask.hide': 'Hide',
  'ask.show': 'Show',
  'ask.questions.title': 'Questions for my doctor',
  'ask.questions.empty': 'None yet. Ask a question about your medication dose in the box below and it will be saved here.',
  // The same list where it is the whole tab and has its own box for adding a question.
  'questions.intro': 'Write down questions about your medication and bring them to your next visit.',
  'questions.field': 'A question for your doctor',
  // The hint inside the box. Kept short: with large text the longer label does not fit next to the Add button at 390 px.
  'questions.placeholder': 'Your question',
  'questions.add': 'Add',
  'questions.empty': 'No questions yet.',

  // ── Input bar ──
  'quick.weight': 'Weight',
  'quick.symptom': 'Symptom',
  'quick.food': '+ Food',
  'quick.foodItem': '+ {name} {grams} g',
  'input.busy': 'Reading…',
  // Kept short: it has to fit the input next to the camera and Log buttons at 390 px.
  // {dose} is the person's own saved dose in mg. No dose number is written into this text.
  'input.placeholder': 'Type a note: "took {dose} mg"',
  // Shown instead of the example when large text is on, where the example does not fit, and when the person has no saved dose in mg.
  'input.placeholderLarge': 'Type a note',
  'input.aria': 'Type a note',
  'input.camera': 'Take a photo',
  'input.send': 'Log',
  'pending.dismiss': 'Do not log',
  'pending.food.estimate': 'About <b>{grams}</b> g protein ({low}–{high})',
  'pending.food.unsure': ' Not sure. Adjust the portion',
  'pending.food.right': 'Looks right',
  'pending.food.less': 'A bit less',
  'pending.food.more': 'A bit more',
  'pending.symptom.ask': 'Log <b>{symptom}</b> ({grade})?',
  'pending.symptom.no': 'No thanks',
  'pending.doctorq.body': 'This question needs your doctor, who can judge based on your situation. I do not answer questions about doses.',
  'pending.doctorq.save': 'Save to "Questions for my doctor"',
  'pending.doctorq.cancel': 'Never mind',
  'pending.question.body': 'Answers are not ready yet. You can look at the coping cards, or save your question and ask your doctor at your next visit.',
  'pending.question.cards': 'See coping cards',
  'pending.question.save': 'Save it',
  'pending.consent.body': 'This part needs AI. {what} will be sent to an AI service (Claude, from Anthropic) to be read, along with your medication name and units. It is not used to train models, and photos are not stored on our servers.',
  'pending.consent.thisPhoto': 'This photo',
  'pending.consent.yes': 'Agree and read it',
  'pending.consent.no': 'No AI, I will log by hand',
  'pending.unrecognized.unavailable': 'AI recognition is not available right now',
  'pending.unrecognized.off': 'You turned off AI recognition',
  'pending.unrecognized.empty': 'Could not read this',
  'pending.unrecognized.food': 'Log food by hand',
  'pending.unrecognized.symptom': 'Log a symptom',
  'pending.unrecognized.ignore': 'Ignore',

  // ── Dose entry ──
  'dose.setupFirst': 'Set up your medication under Me first.',
  'dose.setupFirst.thenLog': 'Set up your medication under Me first. Then you can log a dose.',
  'dose.edit.title': 'Edit this dose entry',
  'dose.confirm.title': 'Confirm this dose entry',
  'dose.byMouth': 'By mouth',
  'dose.noSite': 'No site given (suggested: {site})',
  // The typing check. It says whose number {max} is: the highest dose in the US prescribing information for {name}, a US brand name.
  // It is not called "usual" or "recommended": for some brands the label gives that dose to some patients only.
  'dose.overMax.card': 'This is more than the highest dose in the US prescribing information for {name} ({max} mg). Did you type an extra digit? If it is correct, tap again.',
  'dose.overMax.form': '{amount} {unit} is more than the highest dose in the US prescribing information for {name} ({max} mg). Did you type an extra digit? If it is correct, tap the button again.',
  'dose.confirmSure': 'It is correct, log it',
  'dose.edit': 'Edit',
  'dose.amount': 'Dose',
  'dose.unitNote': 'Only the number you enter is saved. Units are not converted. The estimated medication level chart uses only doses logged in mg.',
  'dose.site': 'Site',
  'dose.siteSuggested': '(suggested: {site})',
  'dose.time': 'Time',
  // In the words of the US prescribing information. Nothing is said about water: the app has no label row for it.
  'dose.fasting': 'After your pill, wait at least {minutes} minutes before you eat, drink or take other oral medications.',
  'sheet.pill': 'Log a pill',

  // ── Other sheets ──
  'sheet.weight': 'Log weight',
  'weight.field': 'Weight ({unit})',
  'weight.tip': 'It is best to weigh in the morning after you get up and use the bathroom, before you eat, on the same scale. Watch the 7-day average, not a single reading.',
  'sheet.symptom': 'Log a symptom',
  'symptom.howBad': '<b>{symptom}</b>: how bad is it?',
  'symptom.severeNote': '"Severe" means it clearly gets in the way of eating, drinking or daily activities.',
  'sheet.food': 'Log food',
  'food.tapOne': 'Tap to log one serving',
  'food.per': '{grams} g per {unit}',
  'food.orOwn': 'Or enter your own',
  'food.what': 'What you ate',
  'food.grams': 'Protein (g)',
  // The Chinese tip is written for labels that list protein per 100 g. US labels list it per serving.
  'food.tip': 'For packaged food, the Nutrition Facts label is the most accurate: protein per serving × the number of servings you ate.',
  'sheet.workout': 'Do a workout',
  'workout.lightLong': 'Light, 10–15 minutes',
  'workout.standardLong': 'Standard, 20–25 minutes',
  'workout.note': 'Rest 60–90 seconds between sets. Stop if anything hurts. On a day you do not feel well, do the light version or move it to another day. That still counts.',
  'workout.done': 'Finished',
  'coping.try': 'Things to try first',
  'coping.avoid': 'Try to avoid',
  'coping.seeDoctor': 'See a doctor if',
  'coping.sources': 'Sources: {sources}. This content is still waiting for clinical review. For reference only.',
  'coping.sourceSeparator': '; ',

  // ── Danger-symptom alert ──
  'triage.aria': 'Health alert',
  'triage.note': 'This alert is based on what you described. It is not a diagnosis. If you are not sure, see a doctor.',
  'triage.call': 'Call {number}',
  'triage.ack': 'Got it',

  // ── Warning signs in the Medication Guide ──
  // The list itself is not in this file. It is the guide's own text, word for word (core/medGuide.ts).
  // These are the few words of ours around it. They must not describe, rank or sum up what the guide says.
  'guide.title': 'Warning signs in the Medication Guide',
  // The privacy policy screen (Me). Its body is content/privacy.ts. {date} is the policy's date line.
  'privacy.title': 'Privacy policy',
  'privacy.updated': '{app} · Last updated: {date}',
  // The button on a danger-symptom alert. It opens the whole list, never one item.
  'guide.open': 'See the warning signs in the Medication Guide',
  // Fixed wording. {brand} is the person's medication. {dated} is the guide's own date line: "revised 06/2026", "issued 07/2026".
  'guide.source': "From the Medication Guide for {brand}, {dated}. These are the manufacturer's words, approved by the FDA. Nothing here is written by this app.",
  'guide.parts': 'These are three parts of the guide: the most important information, the serious side effects, and what to do if you take too much. The full guide comes with your prescription. It is also at this address:',
  'guide.none': 'This app has no Medication Guide on file for your medication. The Medication Guide comes with your prescription.',
  // {brands} is "Zepbound and Mounjaro". The chart asks for the brand in the same way (curve.chooseBrand).
  'guide.chooseBrand': 'The Medication Guides for {brands} are separate. So the list needs to know your brand. To choose it, go to Me and tap "{button}".',
  // Shown above the list on a Chinese screen only: the list stays in English.
  'guide.original': 'The text below is the English original. It has not been translated.',

  // ── Notice ──
  // Fixed wording. It also takes the place of the older disclaimer line where it is shown.
  'notice.loggingTool': 'This app is a logging tool. It is not a medical device and does not give medical advice. Talk to your doctor before making decisions about your medication. Not affiliated with any drug maker.',

  // ── Toasts ──
  'toast.undone': 'Undone',
  'toast.dose.pill': 'Logged: pill, {amount} {unit}',
  'toast.dose.shot': 'Logged: shot, {amount} {unit}',
  'toast.weight': 'Weight logged',
  'toast.food': 'Logged: {food}, about {grams} g protein',
  'toast.workout': 'Workout logged. Nice work',
  'toast.questionSaved': 'Saved to "Questions for my doctor"',
  'toast.logged': 'Logged',
  'toast.deleted': 'Deleted',
  'toast.statusChanged': 'Changed to: {status}',
  'toast.calendar': "Calendar file created. Open it to add it to your phone's calendar",
  'toast.saved': 'Saved',
  'toast.counts.on': 'Sharing usage counts is on',
  'toast.counts.off': 'Sharing is off. The counts from this phone are being deleted',
  'toast.restored': { one: 'Restored {count} record', other: 'Restored {count} records' },
  'toast.restoreFailed': 'Restore failed: {reason}',
  'backup.notOurs': 'This file is not a backup from this app',
  'backup.badFormat': 'The backup file is not in the right format',

  // ── Spreadsheet export ──
  'csv.date': 'Date',
  'csv.time': 'Time',
  'csv.tz': 'Time zone',
  'csv.type': 'Type',
  'csv.item': 'Item',
  'csv.value': 'Value',
  'csv.unit': 'Unit',
  'csv.note': 'Note',
  'csv.type.dose': 'Medication',
  'csv.type.food': 'Food',
  'csv.type.weight': 'Weight',
  'csv.type.symptom': 'Symptom',
  'csv.type.workout': 'Workout',
  'csv.type.question': 'Question for doctor',
  'csv.gramsProtein': 'g protein',
  'csv.range': 'Range {low}–{high}',
  'csv.grade': 'Grade 0–3',
  // {alert} is the title of the alert card in English and the stored code in Chinese, as before.
  'csv.alert': 'Alert: {alert}',
  'csv.asked': 'Asked',
  'csv.notAsked': 'Not asked',
} as const satisfies Record<string, Msg>;
