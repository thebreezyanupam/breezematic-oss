import { TEAR_MS } from '../reel.js';
import { rngFor } from '../rng.js';
import type { BeatSheet } from '../schema.js';
import { RATE, decay, hiss, join, make, musicGain, samplesOf, tone, type ReelSound } from './reelsound.js';

/**
 * The archive look's sound: weight on the huge words, and quiet everywhere else.
 *
 * Each huge word gets the same three things in the same order. Something pulls
 * in towards it, everything stops for a breath, and then it lands: a deep drop
 * with overtones a phone can play, struck iron and a cymbal. The breath is
 * what makes it heavy. Paper, pen, stamp and tear are only ever heard when
 * they are seen. All of it is made here, so there is nothing to credit.
 */

/** The breath before a hit. The pull-in is cut dead at its start, not faded. */
export const GAP_MS = 90;
/** Louder than the reel's, because here the hits are the edit. */
export const ARCHIVE_SFX_LUFS = -20;
const PULL_MS = 950;

/** The moments a huge word lands, and how hard. */
export function archiveHits(sheet: BeatSheet): { atMs: number; force: number }[] {
  return sheet.beats.flatMap((beat, index) => {
    const { shot } = beat;
    if (shot == null || shot.atMs === null) return [];
    if (shot.move === 'set' && shot.text !== '') return [{ atMs: shot.atMs, force: index === 0 ? 1 : 0.85 }];
    if (shot.move === 'slab') return [{ atMs: shot.atMs, force: 0.7 }];
    if (shot.move === 'hang') return [{ atMs: shot.atMs, force: 1 }];
    return [];
  });
}

const boom = (force: number): Float32Array => {
  let phase = 0;
  return make(2_200, (t) => {
    phase += (2 * Math.PI * (33 + 75 * Math.exp(-t * 11))) / RATE;
    const low = Math.tanh(2.6 * Math.sin(phase) * Math.exp(-t * 2.1)) * 0.62 + 0.3 * Math.sin(2 * phase + 0.4) * Math.exp(-t * 5) + 0.16 * Math.sin(4 * phase) * Math.exp(-t * 9);
    return low * Math.min(1, t * 900) * force;
  });
};

/** Iron: partials that belong to no chord, the high ones gone first. */
const iron = (pitch: number): Float32Array =>
  make(1_300, (t) => [1, 1.58, 2.41, 3.37, 4.72, 6.15].reduce((sum, ratio, i) => sum + (Math.sin(2 * Math.PI * pitch * ratio * t + i) * Math.exp(-t * (3.2 + i * 2.6))) / (i + 1.6), 0) * Math.min(1, t * 1_500) * 0.5);

/** With only the big moments wanted, the least time between two hits. */
const BIG_APART_MS = 7_000;

export function archiveSounds(sheet: BeatSheet): ReelSound[] {
  const rng = rngFor(sheet.meta.seed, 'archive-sound');
  const sounds: ReelSound[] = [];
  const add = (atMs: number, samples: Float32Array, db: number, pan = 0): void => {
    // Anything that would start before the video loses its beginning, never its place.
    const early = atMs < 0 ? Math.min(samples.length, samplesOf(-atMs)) : 0;
    sounds.push({ atMs: Math.max(0, atMs), samples: samples.subarray(early), db, pan, wide: pan !== 0 });
  };

  let last = -Infinity;
  for (const { atMs, force } of archiveHits(sheet)) {
    // This look hits every few seconds. Asked for only the big moments, it lets most of them pass.
    if (sheet.meta.sfxAmount === 'big' && atMs - last < BIG_APART_MS) continue;
    last = atMs;
    const pull = atMs - GAP_MS - PULL_MS;
    add(pull, hiss(PULL_MS, rng, (p) => 240 + 500 * p, (p) => 900 + 6_500 * p * p, (p) => p ** 2.4), -19 + 3 * force, -0.25);
    add(pull, make(PULL_MS, (t, p) => Math.sin(2 * Math.PI * (48 * t + 26 * t * t)) * p ** 2), -21 + 3 * force);
    add(atMs, boom(force), -6);
    add(atMs, iron(118 + rng() * 26), -17 + 2 * force, 0.15);
    add(atMs, hiss(90, rng, () => 120, () => 1_300, decay(5)), -9);
    add(atMs, hiss(1_900, rng, () => 1_500, (p) => 7_500 - 4_500 * p, decay(5)), -23 + 2 * force, -0.2);
  }

  for (const [index, beat] of sheet.beats.entries()) {
    const { shot } = beat;
    if (shot == null) continue;
    const at = shot.atMs ?? beat.startMs;
    const side = index % 2 === 0 ? -0.35 : 0.35;
    if (shot.move === 'copy' || shot.move === 'clipping') {
      // A page put down.
      const rustle = 50 + rng() * 30;
      add(beat.startMs - 30, join([0, hiss(150, rng, () => 1_000, (p) => 6_500 - 3_000 * p, (p) => Math.sin(Math.PI * p) * (0.6 + 0.4 * Math.sin(p * rustle)))], [70, hiss(60, rng, () => 160, () => 1_400, decay(6))]), -22, side);
    }
    if (shot.move === 'copy' && shot.text !== '') {
      add(at, join([0, hiss(70, rng, () => 90, () => 900, decay(5))], [0, tone(92, 160, 6)], [34, hiss(40, rng, () => 600, () => 3_000, decay(6))]), -11);
    } else if (shot.move === 'copy' && shot.hud) {
      add(at, hiss(430, rng, () => 1_500, () => 5_000, (p) => Math.sin(Math.PI * p) ** 0.6 * (0.45 + 0.55 * Math.abs(Math.sin(p * 11)))), -25, side);
    }
    if (shot.move === 'slab') {
      add(at + TEAR_MS - 20, hiss(520, rng, () => 900, (p) => 7_500 - 2_000 * p, (p) => Math.sin(Math.PI * p ** 0.5) * (0.35 + 0.65 * rng() ** 3)), -12, 0.1);
    }
    if (shot.move === 'hang' && /\?["')\]]*$/.test(shot.text)) {
      // The string going: a twang falling in pitch.
      let phase = 0;
      add(at + 820, make(420, (t, p) => {
        phase += (2 * Math.PI * (330 - 120 * Math.min(1, t / 0.3))) / RATE;
        return Math.sin(phase) * decay(6)(p);
      }), -17, 0.2);
    }
  }
  return sounds;
}

/** The reel's music, holding its breath with everything else before each hit. */
export function archiveMusicGain(sheet: BeatSheet, durationMs: number): (ms: number) => number {
  const base = musicGain(sheet, durationMs);
  const hits = archiveHits(sheet).map((hit) => hit.atMs);
  return (ms) => {
    let gain = base(ms);
    for (const hit of hits) {
      if (ms < hit - 220 || ms >= hit) continue;
      gain *= ms > hit - GAP_MS ? 0.15 : 1 - 0.85 * ((ms - hit + 220) / (220 - GAP_MS));
    }
    return gain;
  };
}
