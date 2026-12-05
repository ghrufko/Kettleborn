import { PROFILE_PLACEHOLDERS } from './trainingAnalysis';
import type { TrainingProfile, TrainingReport } from './trainingAnalysis';

/**
 * The AI Training Analysis prompt (Correction Sprint 4): the player's
 * report written as one self-contained request to a general-purpose AI
 * assistant acting as a strength and conditioning coach. Plain Markdown,
 * so it pastes cleanly into ChatGPT, Claude, Gemini or anything else.
 *
 * Every figure comes from the report (buildTrainingReport); nothing is
 * estimated here. Missing personal details become bracketed placeholders
 * the player can fill in after pasting — never invented values.
 */

function int(n: number): string {
  return Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

function minutesText(minutes: number): string {
  const total = Math.round(minutes);
  if (total < 60) return `${total} min`;
  const h = Math.floor(total / 60);
  const m = total % 60;
  return m === 0 ? `${h} h` : `${h} h ${m} min`;
}

function pct(part: number, whole: number): string {
  return whole > 0 ? `${Math.round((part / whole) * 100)}%` : '—';
}

function date(iso: string | null): string {
  return iso ? iso.slice(0, 10) : '—';
}

function one(n: number): string {
  return (Math.round(n * 10) / 10).toString();
}

function profileLines(profile: TrainingProfile): string[] {
  const text = (value: string, placeholder: string) => (value.trim() ? value.trim() : placeholder);
  return [
    `- Body weight: ${profile.bodyWeightKg !== null && profile.bodyWeightKg > 0 ? `${one(profile.bodyWeightKg)} kg` : PROFILE_PLACEHOLDERS.bodyWeight}`,
    `- Age: ${profile.age !== null && profile.age > 0 ? `${Math.round(profile.age)}` : PROFILE_PLACEHOLDERS.age}`,
    `- Training experience: ${text(profile.experience, PROFILE_PLACEHOLDERS.experience)}`,
    `- Personal goal: ${text(profile.goal, PROFILE_PLACEHOLDERS.goal)}`,
  ];
}

export function buildTrainingAnalysisPrompt(report: TrainingReport, profile: TrainingProfile): string {
  const lines: string[] = [];
  const push = (...items: string[]) => lines.push(...items);
  const t = report.totals;
  const f = report.frequency;

  push(
    '# Kettlebell Training Analysis Request',
    '',
    '## Your role',
    'Act as an experienced strength and conditioning coach who specialises in kettlebell training for experienced recreational athletes. Analyse the training record below carefully and honestly. Be specific, practical and evidence-based, and be explicit about the limits of what this data can tell you.',
    '',
    '## About me',
    ...profileLines(profile),
    '',
    '## How this data was recorded',
    'The data comes from my personal training log in a kettlebell training app. Please read these definitions before interpreting any number:',
    '- **Hunts** are the app\'s prescribed kettlebell workouts. Reps are the prescribed reps of each completed session (the app records a session as completed in full; it does not log partial sets or failed reps).',
    '- **Custom Workouts** are workouts I built myself from the same exercise library, logged with their exercises, reps and loads.',
    '- **Interval Timer** sessions count toward training time only — they record no exercises or loads.',
    '- **Stopwatch** sessions are plain timed sessions with no recorded content. They are NOT counted as workouts or training time anywhere below.',
    '- **Volume** is reps × the external load actually lifted. A two-kettlebell rep counts the weight of both bells (16 kg + 20 kg = 36 kg); a one-kettlebell rep counts one bell; bodyweight reps add no volume. Loaded carries are recorded in steps or feet, not reps.',
    '- **Movement patterns** come from the app\'s exercise library. A combination exercise counts toward every pattern it contains (e.g. Snatch → Thruster counts as ballistic, squat and press), so pattern totals overlap and are exposures, not a partition.',
    '- Repetitions of different exercises are NOT equivalent training stimuli: a swing, a press and a squat differ in load, range of motion and difficulty. Do not compare raw rep counts across exercises as if they were equal.',
    '- **Left/right** figures exist only where a workout step was explicitly labelled with a side (or prescribed "per hand"); everything else has no side information.',
    '',
    '## Reporting period',
    `- Period: ${report.periodLabel}${report.periodStart ? ` (${date(report.periodStart)} to ${date(report.generatedAt)})` : ` (through ${date(report.generatedAt)})`}`,
    `- First recorded session in this period: ${date(report.firstSessionAt)}`,
    `- Most recent session: ${date(report.lastSessionAt)}${f.daysSinceLastSession !== null ? ` (${f.daysSinceLastSession} days before this report)` : ''}`,
    `- Days covered: ${report.spanDays}`,
    ''
  );

  if (report.sufficiency === 'limited') {
    push(
      '> **Limited data:** this period contains fewer than 4 recorded workouts. Treat every pattern below as preliminary; say clearly which conclusions this little data cannot support.',
      ''
    );
  }

  push(
    '## 1. Training overview',
    `- Workouts completed: ${t.workouts} (Hunts: ${report.hunts.sessions}, Custom Workouts: ${report.custom.sessions})`,
    `- Interval Timer sessions: ${report.interval.sessions} (${minutesText(report.interval.minutes)})`,
    `- Total training sessions (workouts + interval timers): ${t.trainingSessions}`,
    `- Total training time: ${minutesText(t.minutes)}`,
    `- Average session duration: ${t.avgSessionMinutes !== null ? minutesText(t.avgSessionMinutes) : '—'}; average workout duration: ${t.avgWorkoutMinutes !== null ? minutesText(t.avgWorkoutMinutes) : '—'}`,
    `- Total recorded reps: ${int(t.reps)}`,
    `- Total training volume: ${int(t.volumeKg)} kg`,
    `- Hunts by equipment: one kettlebell ${report.hunts.oneBell}, two kettlebells ${report.hunts.twoBell}; ${report.hunts.customHunts} of the Hunts used a customised structure or load; ${report.hunts.monsters} different Hunt programmes`,
    `- Custom Workouts by equipment: one kettlebell ${report.custom.oneBell}, two kettlebells ${report.custom.twoBell}`
  );
  if (report.stopwatch.sessions > 0) {
    push(`- Excluded: ${report.stopwatch.sessions} Stopwatch session(s), ${minutesText(report.stopwatch.minutes)}, content unknown`);
  }
  push('');

  push(
    '## 2. Frequency and consistency',
    `- Average workouts per week: ${one(f.workoutsPerWeek)}; average training sessions per week: ${one(f.sessionsPerWeek)}`,
    `- Weeks with at least one session: ${f.activeWeeks} of ${f.weeks.length}`,
    `- Longest break between training days: ${f.longestGapDays !== null ? `${f.longestGapDays} days` : 'not enough sessions to tell'}`,
    ''
  );
  const recentWeeks = f.weeks.slice(-12);
  if (recentWeeks.length > 0) {
    push(
      `Weekly log${f.weeks.length > 12 ? ' (most recent 12 weeks)' : ''}:`,
      '',
      '| Week starting | Workouts | All sessions | Time |',
      '|---|---|---|---|',
      ...recentWeeks.map((week) => `| ${week.weekStart} | ${week.workouts} | ${week.sessions} | ${minutesText(week.minutes)} |`),
      ''
    );
  }
  if (f.months.length > 1) {
    push(
      'Monthly log:',
      '',
      '| Month | Workouts | All sessions | Time | Most used loads (sessions) |',
      '|---|---|---|---|---|',
      ...f.months.map((month) => `| ${month.month} | ${month.workouts} | ${month.sessions} | ${minutesText(month.minutes)} | ${month.loads.join(', ') || '—'} |`),
      ''
    );
  }

  push('## 3. Exercise statistics', '');
  if (report.exercises.length === 0) {
    push('No exercise-level data was recorded in this period.', '');
  } else {
    push(
      '| Exercise | Library category | Patterns | Sessions | Reps | Volume (kg) | 1-bell / 2-bell / bodyweight reps | Left / Right reps | First – last |',
      '|---|---|---|---|---|---|---|---|---|',
      ...report.exercises.map((row) => {
        const amount = row.reps > 0 ? int(row.reps) : row.steps > 0 ? `${int(row.steps)} steps` : row.distanceFt > 0 ? `${int(row.distanceFt)} ft` : '0';
        const sides = row.leftReps !== null && row.rightReps !== null ? `${one(row.leftReps)} / ${one(row.rightReps)}` : '—';
        return `| ${row.name} | ${row.category} | ${row.patterns.join(', ') || '—'} | ${row.sessions} | ${amount} | ${int(row.volumeKg)} | ${int(row.oneBellReps)} / ${int(row.twoBellReps)} / ${int(row.bodyweightReps)} | ${sides} | ${date(row.firstAt)} – ${date(row.lastAt)} |`;
      }),
      ''
    );
  }

  push('## 4. Movement pattern distribution', '');
  const totalPatternReps = report.patterns.reduce((sum, row) => sum + row.reps, 0);
  push(
    '| Pattern | Sessions | Rep exposures | Share of exposures | Volume of exercises containing it (kg) | Exercises |',
    '|---|---|---|---|---|---|',
    ...report.patterns.map((row) => {
      const carry = row.steps > 0 || row.distanceFt > 0 ? ` (+ ${row.steps > 0 ? `${int(row.steps)} steps` : `${int(row.distanceFt)} ft`})` : '';
      return `| ${row.label} | ${row.sessions} | ${int(row.reps)}${carry} | ${pct(row.reps, totalPatternReps)} | ${int(row.volumeKg)} | ${row.exerciseNames.join(', ') || 'none recorded'} |`;
    }),
    ''
  );
  const w = report.workType;
  const typed = w.ballisticReps + w.strengthReps + w.mixedReps + w.otherReps;
  push(
    'Ballistic vs strength work (each exercise counted once, by what it contains):',
    `- Ballistic-only exercises: ${int(w.ballisticReps)} reps (${pct(w.ballisticReps, typed)})`,
    `- Strength-only exercises (squat, press, push, pull, hinge, lunge): ${int(w.strengthReps)} reps (${pct(w.strengthReps, typed)})`,
    `- Combinations of ballistic and strength work: ${int(w.mixedReps)} reps (${pct(w.mixedReps, typed)})`,
    `- Other (carries, core, conditioning): ${int(w.otherReps)} reps (${pct(w.otherReps, typed)})`,
    ''
  );
  const untrained = report.patterns.filter((row) => row.sessions === 0).map((row) => row.label);
  if (untrained.length > 0) {
    push(`Patterns with no recorded work in this period: ${untrained.join('; ')}.`, '');
  }

  push('## 5. Equipment and loads', '');
  push(
    report.loads.ownedKettlebellsKg.length > 0
      ? `- Kettlebells I own: ${report.loads.ownedKettlebellsKg.map((kg) => `${one(kg)} kg`).join(', ')}`
      : '- Kettlebells I own: not recorded'
  );
  if (report.loads.usage.length === 0) {
    push('- No loaded workouts recorded in this period.', '');
  } else {
    push(
      '',
      '| Setup | External load per rep | Sessions | First used | Last used |',
      '|---|---|---|---|---|',
      ...report.loads.usage.map((usage) => `| ${usage.label} | ${one(usage.loadKg)} kg | ${usage.sessions} | ${date(usage.firstAt)} | ${date(usage.lastAt)} |`),
      ''
    );
  }

  push('## 6. Trends within the period', '');
  if (!report.trend) {
    push('Not enough data to compare trends (needs workouts spread over at least 4 weeks, with at least 3 in each half). Do not infer trends from this record.', '');
  } else {
    const { first, second } = report.trend;
    const share = (value: number | null) => (value === null ? '—' : `${Math.round(value * 100)}%`);
    const kg = (value: number | null) => (value === null ? '—' : `${one(value)} kg`);
    push(
      'Sessions split at the midpoint between the first and the last workout of the period.',
    '',
    '| Measure | First half | Second half |',
      '|---|---|---|',
      `| Workouts | ${first.workouts} | ${second.workouts} |`,
      `| Workouts per week | ${one(first.workoutsPerWeek)} | ${one(second.workoutsPerWeek)} |`,
      `| Average workout duration | ${first.avgWorkoutMinutes !== null ? minutesText(first.avgWorkoutMinutes) : '—'} | ${second.avgWorkoutMinutes !== null ? minutesText(second.avgWorkoutMinutes) : '—'} |`,
      `| Ballistic-only share of reps | ${share(first.ballisticRepShare)} | ${share(second.ballisticRepShare)} |`,
      `| Strength-only share of reps | ${share(first.strengthRepShare)} | ${share(second.strengthRepShare)} |`,
      `| Average one-bell load | ${kg(first.avgOneBellKg)} | ${kg(second.avgOneBellKg)} |`,
      `| Average two-bell load (both bells) | ${kg(first.avgTwoBellLoadKg)} | ${kg(second.avgTwoBellLoadKg)} |`,
      ''
    );
  }

  push('## 7. Known data limitations');
  push('- No heart rate, RPE trend, sleep, nutrition, injury history, mobility or technique data is included.');
  push('- Reps are prescribed reps of completed sessions; the app cannot tell me how hard each set felt or whether form held.');
  if (report.hunts.unreadable > 0) push(`- ${report.hunts.unreadable} Hunt(s) could not be broken down into exercises (their programme no longer exists); they count as sessions and time only.`);
  if (report.custom.withoutBreakdown > 0) push(`- ${report.custom.withoutBreakdown} Custom Workout(s) were saved without an exercise breakdown; they count as sessions and time only.`);
  push('- Interval Timer sessions add time but no exercise detail.');
  push('');

  push(
    '## What I would like from you',
    '1. Analyse my overall training history for this period.',
    '2. Evaluate my training frequency and consistency, including breaks.',
    '3. Identify the most and the least developed movement patterns according to this data.',
    '4. Point out possible imbalances and neglected areas (including left/right where data exists, and missing patterns).',
    '5. Analyse my exercise volume and how my loads have progressed.',
    '6. Evaluate the balance between ballistic and strength-oriented work.',
    '7. Tell me whether my training appears balanced overall, and why or why not.',
    '8. Recommend specific, prioritised improvements.',
    '9. Suggest which exercises or movement patterns deserve more attention, and which could be reduced.',
    '10. For every conclusion, state whether it is supported by the data or only a hypothesis.',
    '11. Recommend practical next steps that do not simply add more training volume — prefer reorganising, substituting or progressing what I already do.',
    '12. Consider recovery and long-term sustainability in your recommendations.',
    '',
    '## Ground rules',
    '- Do not make medical diagnoses, and do not claim to identify actual muscle weaknesses or injuries from exercise counts — rep counts show what I trained, not what is weak.',
    '- Separate your findings into three groups: **What the data clearly shows**, **What the data suggests**, and **What cannot be determined without more information**.',
    '- Do not treat repetitions of different exercises as equal stimulus, and remember that pattern totals overlap for combination exercises.',
    '- Where a bracketed placeholder appears in "About me", treat that detail as unknown rather than guessing it.',
    '- If something important is missing for a good recommendation, tell me exactly what to record or measure next.',
    '',
    '## Response format',
    '1. A short summary (3–5 sentences).',
    '2. The three groups of findings described above.',
    '3. Prioritised recommendations, each with its reasoning and how I would know it is working.',
    '4. A sample week showing how the recommendations could fit into my current training frequency.',
  );

  return lines.join('\n');
}
