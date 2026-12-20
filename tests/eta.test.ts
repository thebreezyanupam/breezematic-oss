import { describe, expect, it } from 'vitest';
import { Eta, Pace, expected, type EtaJob } from '../src/app/eta.js';

const job: EtaJob = { kind: 'make', look: 'documentary', engine: 'kokoro', words: 100, writes: false };
const past = (over: Partial<EtaJob>, steps: Record<string, number>) => ({ ...job, ...over, steps });

describe('expected', () => {
  it('goes by the same look and the same voice, scaled to the length', () => {
    const samples = [past({ words: 100 }, { render: 60_000 }), past({ look: 'kinetic' }, { render: 5_000 }), past({ engine: 'clone' }, { voice: 90_000 })];
    expect(expected(job, samples).get('render')).toBeCloseTo(60_000);
    expect(expected({ ...job, words: 200 }, samples).get('render')!).toBeGreaterThan(90_000);
    expect(expected(job, samples).get('voice')!).toBeLessThan(90_000);
    expect(expected({ ...job, engine: 'clone' }, samples).get('voice')).toBeCloseTo(90_000);
  });
  it('allows for the writing when there is no script', () => {
    expect(expected({ ...job, writes: true }, []).get('script')!).toBeGreaterThan(expected(job, []).get('script')!);
  });
});

describe('Eta', () => {
  it('counts down as steps finish and goes by the real pace once there is one', () => {
    const eta = new Eta(job, []);
    const start = eta.leftMs(0);
    eta.stage('plan', 0);
    expect(eta.leftMs(0)).toBeLessThan(start);
    expect(eta.leftMs(20_000)).toBeLessThan(eta.leftMs(0));
    eta.stage('render', 30_000);
    eta.progress(0.5);
    // Half drawn in 40 seconds: 40 more, and the sound.
    expect(eta.leftMs(70_000)).toBeCloseTo(40_000 + expected(job, []).get('mix')!);
  });
  it('never says a step is over before it is', () => {
    const eta = new Eta(job, []);
    eta.stage('mix', 0);
    expect(eta.leftMs(60_000)).toBeGreaterThan(5_000);
  });
});

describe('Pace', () => {
  it('only ever counts down and only ever fills up, however the estimate moves', () => {
    const pace = new Pace();
    const estimates = [50, 49, 40, 60, 75, 74, 73, 30, 45, 44, 20, 10, 5, 2, 1];
    let before = pace.tick(60_000, 0);
    estimates.forEach((seconds, i) => {
      const next = pace.tick(seconds * 1000, (i + 1) * 1000);
      expect(next.leftMs).toBeLessThan(before.leftMs);
      expect(next.done).toBeGreaterThan(before.done);
      before = next;
    });
  });
  it('is an ordinary clock when the estimate is right', () => {
    const pace = new Pace();
    for (let second = 0; second <= 45; second++) pace.tick((60 - second) * 1000, second * 1000);
    const { leftMs, done } = pace.tick(14_000, 46_000);
    expect(Math.abs(leftMs - 14_000)).toBeLessThan(1_500);
    expect(Math.abs(done - 46 / 60)).toBeLessThan(0.03);
  });
  it('says it is late rather than sit on a number that is no longer true', () => {
    const pace = new Pace();
    pace.tick(10_000, 0);
    expect(pace.tick(60_000, 1000).late).toBe(true);
  });
});
