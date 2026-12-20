import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AUDIO, resolveFromRoot } from '../config.js';
import { ffmpeg } from '../ffmpeg.js';
import { dbToLinear, measureLoudness } from '../loudness.js';
import { log } from '../log.js';
import { REEL_SILENCE_MS } from '../reel.js';
import { rngFor, type Rng } from '../rng.js';
import type { BeatSheet } from '../schema.js';

/**
 * The reel's sound: the voice on top, the music thin until the story turns,
 * and soft effects on about one cut in three.
 *
 * Every effect is made here from noise, sines and envelopes, so there is no
 * library to download and nothing to credit. They are quiet, low-passed and
 * rotated so no two cuts in a row sound alike, because a sound on every cut is
 * the first thing that makes an edit tiring.
 *
 * The music is arranged rather than ducked: it stops dead at the title, comes
 * back low, and opens up at the turn.
 */

export const RATE = AUDIO.sampleRate;
const VOICE_LUFS = -14.5;
/** Against the level the person chose, whose default is -22: -28 under the story, -23.5 after the turn. */
const STORY_DB = -6;
const TURN_DB = -1.5;
const SFX_LUFS = -27;
/** What counts as a big moment: the hits. The ticks, whooshes and paper all sit below this. */
const BIG_DB = -20;
/** Transition sounds start this long before the cut they belong to. */
const CUT_LEAD_MS = 80;
const PANS = [-0.65, 0.5, -0.3, 0.7, -0.55, 0.25, 0.6, -0.7, 0.35, -0.15] as const;

type Sound = (rng: Rng) => Float32Array;
export const samplesOf = (ms: number): number => Math.round((ms / 1000) * RATE);

/** Fills a buffer from a function of the time in seconds and of how far through it is. */
export function make(ms: number, at: (t: number, p: number) => number): Float32Array {
  const out = new Float32Array(samplesOf(ms));
  for (let i = 0; i < out.length; i++) out[i] = at(i / RATE, i / out.length);
  return out;
}

/** Noise between two frequencies, which may move. One pole each way, run twice: soft shoulders, no ring. */
export function hiss(ms: number, rng: Rng, low: (p: number) => number, high: (p: number) => number, shape: (p: number) => number): Float32Array {
  const state = [0, 0, 0, 0];
  return make(ms, (_, p) => {
    const up = 1 - Math.exp((-2 * Math.PI * Math.min(8_000, high(p))) / RATE);
    const down = 1 - Math.exp((-2 * Math.PI * low(p)) / RATE);
    state[0]! += up * (rng() * 2 - 1 - state[0]!);
    state[1]! += up * (state[0]! - state[1]!);
    state[2]! += down * (state[1]! - state[2]!);
    state[3]! += down * (state[1]! - state[2]! - state[3]!);
    return (state[1]! - state[2]! - state[3]!) * 3 * shape(p);
  });
}

const swell = (peak: number) => (p: number): number => (p < peak ? (p / peak) ** 2 : ((1 - p) / (1 - peak)) ** 2);
export const decay = (speed: number) => (p: number): number => Math.min(1, p * 60) * Math.exp(-p * speed);
export const join = (...parts: [number, Float32Array][]): Float32Array => {
  const out = new Float32Array(Math.max(...parts.map(([ms, part]) => samplesOf(ms) + part.length)));
  for (const [ms, part] of parts) part.forEach((value, i) => { out[samplesOf(ms) + i]! += value; });
  return out;
};

export const tone = (hz: number, ms: number, speed: number): Float32Array => make(ms, (t, p) => Math.sin(2 * Math.PI * hz * t) * decay(speed)(p));
const subHit: Sound = () => make(1_100, (t, p) => Math.sin(2 * Math.PI * (48 * t + 5 * (1 - Math.exp(-t * 18)))) * decay(5)(p));
const bell = (hz: number): Float32Array =>
  make(1_500, (t, p) => [1, 2.01, 2.76, 5.4].reduce((sum, partial, i) => sum + (Math.sin(2 * Math.PI * hz * partial * t) * Math.exp(-p * (4 + i * 4))) / (i + 1.5), 0) * Math.min(1, p * 300) * 0.6);
const pluck = (hz: number): Float32Array => make(420, (t, p) => (Math.sin(2 * Math.PI * hz * t) + 0.35 * Math.sin(4 * Math.PI * hz * t)) * decay(9)(p) * 0.7);
const key: Sound = (rng) => hiss(34, rng, () => 900, () => 5_200, decay(6));
const tick: Sound = (rng) => hiss(22, rng, () => 2_200, () => 7_000, decay(6));
const blip: Sound = () => make(90, (t, p) => Math.sin(2 * Math.PI * (p < 0.4 ? 1_180 : 1_560) * t) * Math.sin(Math.PI * p) * 0.6);
const marker: Sound = (rng) => hiss(360, rng, () => 1_100, (p) => 3_400 + 1_800 * p, (p) => Math.sin(Math.PI * p) * (0.7 + 0.3 * Math.sin(p * 46)));
const tapeStop: Sound = () => make(420, (_, p) => Math.sin(2 * Math.PI * 190 * (p - 0.48 * p * p) * 0.42) * (1 - p) ** 0.7 * 0.8);
const reverse = (ms: number): Sound => (rng) => hiss(ms, rng, () => 180, (p) => 500 + 5_000 * p * p, (p) => p ** 2.6);

/** The soft transition sounds, each with how loud it sits in the pool. */
const CUTS: readonly { make: Sound; db: number }[] = [
  { db: -27, make: (rng) => hiss(320, rng, () => 420, (p) => 1_400 + 3_800 * Math.sin(Math.PI * p), swell(0.4)) },
  { db: -23, make: (rng) => join([0, hiss(26, rng, () => 1_500, () => 6_500, decay(6))], [58, hiss(40, rng, () => 900, () => 5_000, decay(6))]) },
  { db: -26, make: (rng) => hiss(260, rng, () => 1_300, (p) => 3_000 + 3_200 * p, (p) => swell(0.62)(p) * (0.6 + 0.4 * Math.sin(p * 90))) },
  { db: -24, make: (rng) => join([0, hiss(18, rng, () => 700, () => 4_200, decay(5))], [0, tone(210, 60, 8)]) },
  { db: -26, make: (rng) => hiss(420, rng, () => 110, (p) => 420 + 900 * Math.sin(Math.PI * p), swell(0.45)) },
  { db: -28, make: (rng) => hiss(150, rng, (p) => 900 + 1_700 * p, (p) => 2_200 + 4_800 * p, (p) => Math.sin(Math.PI * p)) },
  { db: -30, make: (rng) => hiss(190, rng, () => 1_000, () => 6_000, (p) => (Math.floor(p * 13) % 3 === 0 ? 0.25 : 0.8) * (1 - p)) },
  { db: -26, make: (rng) => hiss(210, rng, () => 900, (p) => 5_400 - 2_600 * p, (p) => swell(0.3)(p) * (0.65 + 0.35 * Math.sin(p * 70))) },
  { db: -31, make: () => make(110, (t, p) => Math.sin(2 * Math.PI * (1_500 + 900 * p) * t) * Math.sin(Math.PI * p) * 0.6) },
  { db: -24, make: (rng) => join([0, tone(150, 90, 9)], [0, hiss(30, rng, () => 300, () => 2_400, decay(7))]) },
];

export type ReelSound = { atMs: number; samples: Float32Array; db: number; pan: number; wide: boolean };

/** Every effect in the reel, each on the moment the picture does the thing it belongs to. */
export function reelSounds(sheet: BeatSheet): ReelSound[] {
  const rng = rngFor(sheet.meta.seed, 'reel-sound');
  const sounds: ReelSound[] = [];
  let panAt = 0;
  const add = (atMs: number, samples: Float32Array, db: number, centre = false): void => {
    sounds.push({ atMs: Math.max(0, atMs), samples, db, pan: centre ? 0 : PANS[panAt++ % PANS.length]! * 0.8, wide: !centre });
  };
  const drop = sheet.reel?.drop ?? null;

  // About one cut in three, never two running, never the same sound twice running.
  let pool = Math.floor(rng() * CUTS.length);
  let quiet = 2;
  for (const [index, beat] of sheet.beats.entries()) {
    const { shot } = beat;
    if (shot == null) continue;
    const at = shot.atMs ?? beat.startMs;
    if (index > 0 && beat.startMs !== drop?.endMs) {
      if (quiet >= 2) {
        const cut = CUTS[pool++ % CUTS.length]!;
        add(beat.startMs - CUT_LEAD_MS, cut.make(rng), cut.db);
        quiet = 0;
      } else quiet++;
    }
    switch (shot.move) {
      case 'stat':
        add(at - 420, reverse(420)(rng), -27);
        add(at, subHit(rng), -16, true);
        break;
      case 'counter': {
        const land = Math.max(beat.startMs + 530, at + 300);
        for (let t = beat.startMs + 60; t < land; t += 75) add(t, tick(rng), -31);
        add(land, subHit(rng), -17, true);
        break;
      }
      case 'map':
        add(shot.places[0]!.atMs, subHit(rng), -19, true);
        shot.places.forEach((place, i) => add(place.atMs, pluck(440 * 1.12 ** i), -22));
        break;
      case 'evidence':
        add(at, marker(rng), -26);
        break;
      case 'strike':
        add(at + 60, marker(rng), -25);
        break;
      case 'date':
        for (let i = 0; i < 5; i++) add(at + i * 85, tick(rng), -30);
        break;
      case 'focus':
        add(at, subHit(rng), -16, true);
        add(at, bell(660), -28);
        break;
      default:
        if (shot.hud) add(at, blip(rng), -30);
    }
    if (shot.captions === 'mono') {
      for (const word of shot.lines.flatMap((line) => line.words)) {
        for (let t = word.startMs, n = 0; t < word.endMs && n < word.text.length; t += 95, n++) add(t, key(rng), -30);
      }
    }
  }

  if (drop !== null) {
    add(drop.startMs - 260, tapeStop(rng), -18, true);
    const from = drop.startMs + REEL_SILENCE_MS;
    const length = drop.endMs - from;
    // Ends hard on the cut: no tail, so the story starts in the clear.
    const drone = make(length, (t, p) => [55, 82.4, 110.3].reduce((sum, hz, i) => sum + Math.sin(2 * Math.PI * hz * t + Math.sin(t * (1.3 + i)) * 0.5) / (i + 1.4), 0) * Math.min(1, p * 40, (1 - p) * 200) * (0.85 - 0.35 * p) * 0.7);
    add(from, drone, -19, true);
    add(from, subHit(rng), -11, true);
    add(from, bell(660).subarray(0, samplesOf(length)), -26, true);
    add(drop.endMs - 500, reverse(500)(rng), -25, true);
  }
  return sounds;
}

/** A small room on the effects: four combs and two all-passes, kept dark. */
function room(dry: Float32Array, offset: number): Float32Array {
  const wet = new Float32Array(dry.length);
  for (const delay of [1_557, 1_617, 1_491, 1_422]) {
    const line = new Float32Array(delay + offset);
    const feedback = 10 ** ((-3 * (delay + offset)) / RATE / 1.4);
    let dark = 0;
    for (let i = 0, at = 0; i < dry.length; i++, at = (at + 1) % line.length) {
      const heard = line[at]!;
      dark += 0.45 * (heard - dark);
      line[at] = dry[i]! + dark * feedback;
      wet[i]! += heard * 0.25;
    }
  }
  for (const delay of [225, 556]) {
    const line = new Float32Array(delay + offset);
    for (let i = 0, at = 0; i < wet.length; i++, at = (at + 1) % line.length) {
      const heard = line[at]!;
      const into = wet[i]! + heard * 0.5;
      line[at] = into;
      wet[i] = heard - into * 0.5;
    }
  }
  return wet;
}

type Stereo = [Float32Array, Float32Array];

function effectsStem(sounds: readonly ReelSound[], length: number): Stereo {
  const dry: Stereo = [new Float32Array(length), new Float32Array(length)];
  sounds.forEach((sound, index) => {
    const gain = dbToLinear(sound.db);
    const angle = ((sound.pan + 1) * Math.PI) / 4;
    const start = samplesOf(sound.atMs);
    // One side a few milliseconds late widens a sound without moving it.
    const late = sound.wide ? samplesOf((index * 5) % 18) : 0;
    const sides = [[Math.cos(angle), index % 2 === 0 ? late : 0], [Math.sin(angle), index % 2 === 0 ? 0 : late]] as const;
    sides.forEach(([level, delay], side) => {
      const out = dry[side]!;
      for (let i = 0; i < sound.samples.length && start + delay + i < length; i++) out[start + delay + i]! += sound.samples[i]! * gain * level * Math.SQRT2;
    });
  });
  return dry.map((side, index) => {
    const wet = room(side, index * 23);
    return side.map((value, i) => value + 0.2 * wet[i]!);
  }) as Stereo;
}

/** How loud the music is at each moment, as a gain over its story level. */
export function musicGain(sheet: BeatSheet, durationMs: number): (ms: number) => number {
  const drop = sheet.reel?.drop ?? null;
  const turn = sheet.reel?.turnMs ?? null;
  const lift = dbToLinear(TURN_DB - STORY_DB);
  const ramp = (ms: number, from: number, length: number): number => Math.min(1, Math.max(0, (ms - from) / length));
  return (ms) => {
    let gain = ramp(ms, 0, 400) * (1 - ramp(ms, durationMs - 2_500, 2_500));
    if (drop !== null && ms < drop.endMs) gain *= 1 - ramp(ms, drop.startMs - 80, 80);
    else if (drop !== null) gain *= ramp(ms, drop.endMs, 50);
    if (turn !== null) gain *= 1 + (lift - 1) * ramp(ms, turn - 100, 600);
    return gain;
  };
}

async function decode(file: string, length: number, before: string[] = []): Promise<Stereo> {
  const raw = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'breezematic-reel-')), 'stem.f32');
  try {
    await ffmpeg([...before, '-i', file, '-ar', String(RATE), '-ac', '2', '-t', (length / RATE).toFixed(3), '-f', 'f32le', raw]);
    const bytes = fs.readFileSync(raw);
    const out: Stereo = [new Float32Array(length), new Float32Array(length)];
    for (let i = 0; i < length && i * 8 + 8 <= bytes.length; i++) {
      out[0][i] = bytes.readFloatLE(i * 8);
      out[1][i] = bytes.readFloatLE(i * 8 + 4);
    }
    return out;
  } finally {
    fs.rmSync(path.dirname(raw), { recursive: true, force: true });
  }
}

export function writeStereo(file: string, [left, right]: Stereo): void {
  const bytes = Buffer.alloc(44 + left.length * 4);
  bytes.write('RIFF', 0, 'ascii');
  bytes.writeUInt32LE(36 + left.length * 4, 4);
  bytes.write('WAVEfmt ', 8, 'ascii');
  bytes.writeUInt32LE(16, 16);
  bytes.writeUInt16LE(1, 20);
  bytes.writeUInt16LE(2, 22);
  bytes.writeUInt32LE(RATE, 24);
  bytes.writeUInt32LE(RATE * 4, 28);
  bytes.writeUInt16LE(4, 32);
  bytes.writeUInt16LE(16, 34);
  bytes.write('data', 36, 'ascii');
  bytes.writeUInt32LE(left.length * 4, 40);
  for (let i = 0; i < left.length; i++) {
    bytes.writeInt16LE(Math.round(Math.max(-1, Math.min(1, left[i]!)) * 32_767), 44 + i * 4);
    bytes.writeInt16LE(Math.round(Math.max(-1, Math.min(1, right[i]!)) * 32_767), 46 + i * 4);
  }
  fs.writeFileSync(file, bytes);
}

/** The three stems and their sum, written into the video's folder. The sum still needs mastering. */
export async function mixReel(
  sheet: BeatSheet,
  options: {
    durationMs: number;
    dir: string;
    /** Another look's effects, how loud they sit and how its music moves, in place of the reel's. */
    sounds?: ReelSound[];
    sfxLufs?: number;
    music?: (ms: number) => number;
  },
): Promise<{ summed: string; music: string | undefined; sfx: string; placed: number }> {
  const length = samplesOf(options.durationMs);
  const target = (lufs: number): { lufs: number; truePeakDb: number } => ({ lufs, truePeakDb: AUDIO.stemTruePeakDb });
  const sum: Stereo = [new Float32Array(length), new Float32Array(length)];
  const addTo = (stem: Stereo, gain: (i: number) => number): void => {
    for (let i = 0; i < length; i++) {
      const g = gain(i);
      sum[0][i]! += stem[0][i]! * g;
      sum[1][i]! += stem[1][i]! * g;
    }
  };
  // A headroom of 6 dB in the sum; the master brings it all back up.
  const headroom = dbToLinear(-6);

  const voiceFile = resolveFromRoot(sheet.voice.audioPath);
  const voice = await measureLoudness(voiceFile, target(VOICE_LUFS));
  const voiceGain = dbToLinear(VOICE_LUFS - voice.integratedLufs) * headroom;
  addTo(await decode(voiceFile, length), () => voiceGain);

  let music: string | undefined;
  const track = sheet.music.trackPath.trim() === '' ? '' : resolveFromRoot(sheet.music.trackPath);
  if (track !== '' && fs.existsSync(track)) {
    music = track;
    const measured = await measureLoudness(track, target(sheet.music.levelLufs));
    const base = dbToLinear(sheet.music.levelLufs + STORY_DB - measured.integratedLufs) * headroom;
    const level = options.music ?? musicGain(sheet, options.durationMs);
    addTo(await decode(track, length, ['-stream_loop', '-1', '-ss', (sheet.music.startOffsetMs / 1000).toFixed(3)]), (i) => base * level((i / RATE) * 1000));
  }

  const { sfxAmount, sfxDb } = sheet.meta;
  const made = sfxAmount === 'off' ? [] : (options.sounds ?? reelSounds(sheet));
  const sounds = sfxAmount === 'big' ? made.filter((sound) => sound.db >= BIG_DB) : made;
  const sfxLufs = options.sfxLufs ?? SFX_LUFS;
  const sfx = path.join(options.dir, 'reel-sfx.wav');
  const effects = effectsStem(sounds, length);
  writeStereo(sfx, effects);
  // Measured with the gate in mind: mostly silence, so the lift is kept within reason.
  // Silence has no loudness to measure.
  if (sounds.length > 0) {
    const measured = await measureLoudness(sfx, target(sfxLufs));
    const sfxGain = dbToLinear(Math.max(-12, Math.min(12, sfxLufs - measured.integratedLufs)) + sfxDb) * headroom;
    addTo(effects, () => sfxGain);
  }

  const summed = path.join(options.dir, 'reel-mix.wav');
  writeStereo(summed, sum);
  log.info(`reel: ${sounds.length} sounds made, voice at ${VOICE_LUFS}, music at ${sheet.music.levelLufs + STORY_DB} then ${sheet.music.levelLufs + TURN_DB} LUFS`);
  return { summed, music, sfx, placed: sounds.length };
}
