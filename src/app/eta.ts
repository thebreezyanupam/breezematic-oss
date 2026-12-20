import fs from 'node:fs';
import path from 'node:path';
import { dirs } from '../config.js';

/**
 * How long a video has left.
 *
 * Every finished video leaves behind how long each of its steps took, so the
 * answer is what this computer does with this look and this voice rather than
 * a guess. Until there is one to go by, the numbers below are used: they came
 * from making videos on an ordinary laptop.
 */

export type EtaJob = { kind: string; look: string; engine: string; words: number; /** The script is being written too, not only read. */ writes: boolean };
type Sample = EtaJob & { steps: Record<string, number> };

/** The steps of each kind of video, in order: a fixed part, and a part for every word read, in ms. */
type Cost = readonly [fixed: number, perWord: number];
const STEPS: Record<string, Record<string, Cost>> = {
  make: { script: [2_000, 0], voice: [4_000, 150], align: [3_000, 25], plan: [100_000, 200], render: [8_000, 260], mix: [5_000, 10] },
  book: { essay: [1_000, 0], voice: [5_000, 120], align: [4_000, 30], pictures: [60_000, 60], cutouts: [8_000, 0], edit: [4_000, 4], render: [8_000, 260], mix: [8_000, 15] },
  lore: { saga: [60_000, 30], still: [20_000, 0], voice: [5_000, 120], bed: [5_000, 4], assemble: [10_000, 12] },
};
STEPS['produce'] = { render: STEPS['make']!['render']!, mix: STEPS['make']!['mix']! };

/** Voices that take longer than the one that comes with the app. */
const SLOW_VOICE: Record<string, number> = { clone: 4, gemini: 1.5 };

/** The steps that write the words, when they are not already written. */
const WRITING = ['script', 'essay'];
const WRITING_COST: Cost = [15_000, 30];

const FILE = (): string => path.join(dirs.work, 'run-times.json');
const KEEP = 60;

export function readTimes(): Sample[] {
  try {
    const { samples } = JSON.parse(fs.readFileSync(FILE(), 'utf8')) as { samples?: Sample[] };
    return Array.isArray(samples) ? samples : [];
  } catch {
    return [];
  }
}

/** A little above the middle: finishing early is a nice surprise, and running over is not. */
const usual = (values: readonly number[]): number => [...values].sort((a, b) => a - b)[Math.floor(values.length * 0.7)]!;

/** How long each step should take, in order. */
export function expected(job: EtaJob, samples: readonly Sample[]): Map<string, number> {
  const costs = STEPS[job.kind] ?? STEPS['make']!;
  const like = samples.filter((each) => each.kind === job.kind || (job.kind === 'produce' && each.kind === 'make'));
  return new Map(
    Object.entries(costs).map(([step, cost]) => {
      const [fixed, perWord] = job.writes && WRITING.includes(step) ? WRITING_COST : cost;
      const guess = (words: number): number => fixed + perWord * words;
      // The voice decides how long reading takes, and the look how long drawing does.
      const comparable = (each: Sample): boolean => {
        if (step === 'voice') return each.engine === job.engine;
        if (WRITING.includes(step)) return each.writes === job.writes;
        return step === 'align' || step === 'mix' || each.look === job.look;
      };
      const same = like.filter((each) => each.steps[step] !== undefined && comparable(each)).slice(-5);
      // The newest is the truth. One much slower or faster than it was another version of the app, or a bad day.
      const newest = same.at(-1);
      const rate = (each: Sample): number => each.steps[step]! / guess(each.words);
      const recent = same.filter((each) => rate(each) <= rate(newest!) * 2.5 && rate(each) >= rate(newest!) / 2.5);
      if (same.length === 0) return [step, guess(job.words) * (step === 'voice' ? (SLOW_VOICE[job.engine] ?? 1) : 1)];
      // What it took before, scaled to the length of this one.
      return [step, usual(recent.map((each) => (each.steps[step]! * guess(job.words)) / guess(each.words)))];
    }),
  );
}

/**
 * The same estimate, fit to be watched.
 *
 * An honest estimate goes up as well as down, and a clock that does that looks
 * broken. So this one only counts down: when there turns out to be more to do
 * it runs slower, when there is less it runs faster, and it arrives at nothing
 * when the work does. The bar is the same clock seen from the other side.
 */
export class Pace {
  private remaining = 1;
  private shown: number | null = null;
  private last = 0;

  tick(leftMs: number, now = Date.now()): { leftMs: number; done: number; late: boolean } {
    const left = Math.max(leftMs, 400);
    if (this.shown === null) this.shown = left;
    else {
      const passed = Math.exp(-(now - this.last) / left);
      this.shown *= passed;
      this.remaining *= passed;
    }
    this.last = now;
    // Too far out for a number to mean anything, which is better said than shown.
    return { leftMs: Math.round(this.shown), done: Math.min(0.99, 1 - this.remaining), late: left > 20_000 && left > this.shown * 2.5 };
  }
}

/** Follows one run and says how long is left. */
export class Eta {
  private readonly plan: Map<string, number>;
  private readonly steps: Record<string, number> = {};
  private step: string | null = null;
  private since = 0;
  private done = 0;

  constructor(private readonly job: EtaJob, private readonly samples = readTimes()) {
    this.plan = expected(job, samples);
  }

  stage(name: string, now = Date.now()): void {
    this.close(now);
    this.step = name;
    this.since = now;
    this.done = 0;
  }

  /** How far through the step it is, 0 to 1, for the steps that know. */
  progress(value: number): void {
    this.done = Math.max(this.done, Math.min(1, value));
  }

  leftMs(now = Date.now()): number {
    const names = [...this.plan.keys()];
    const at = this.step === null ? -1 : names.indexOf(this.step);
    // A step that is not in the plan leaves the ones already seen out of it.
    const later = names.filter((name, i) => (at === -1 ? !(name in this.steps) : i > at)).reduce((sum, name) => sum + this.plan.get(name)!, 0);
    if (this.step === null) return later;
    const spent = now - this.since;
    const should = this.plan.get(this.step) ?? spent;
    if (this.done > 0.02) {
      // Near the start the pace so far says little; by a third of the way it says everything.
      const trust = Math.min(1, this.done * 3);
      const whole = trust * (spent / this.done) + (1 - trust) * Math.max(should, spent);
      return later + whole * (1 - this.done);
    }
    // Running over: it may well run over some more.
    return later + Math.max(should - spent, spent * 0.15);
  }

  /** Remembers how long everything took, and says so. Never throws: this is a nicety. */
  finish(now = Date.now()): Record<string, number> {
    this.close(now);
    this.step = null;
    try {
      fs.writeFileSync(FILE(), `${JSON.stringify({ samples: [...this.samples, { ...this.job, steps: this.steps }].slice(-KEEP) })}\n`, 'utf8');
    } catch {
      // The next estimate is a little worse, and the video is fine.
    }
    return { ...this.steps };
  }

  private close(now: number): void {
    if (this.step !== null) this.steps[this.step] = (this.steps[this.step] ?? 0) + now - this.since;
  }
}
