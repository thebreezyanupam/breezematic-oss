import { AUDIO, env } from '../config.js';
import { cache } from '../cache.js';
import { log } from '../log.js';
import { rngFor } from '../rng.js';
import { writeWavPcm16 } from '../wav.js';

/**
 * A generated music bed, so a video has a score without anyone having to go
 * and find one. A real file dropped in assets/music always wins; this is what
 * plays when there is nothing there.
 *
 * It is written sample by sample rather than assembled out of FFmpeg sources
 * because the envelopes are the whole difference between a chord pad and a
 * bank of test tones. Everything is seeded, so a topic always scores the same.
 */

const SAMPLE_RATE = AUDIO.sampleRate;

/** Semitones above the root, and whether the triad is minor. */
type Chord = { offset: number; minor: boolean };

/** Natural-minor progressions that sit under narration without pulling focus. */
const PROGRESSIONS: ReadonlyArray<readonly Chord[]> = [
  // i - VI - III - VII
  [{ offset: 0, minor: true }, { offset: 8, minor: false }, { offset: 3, minor: false }, { offset: 10, minor: false }],
  // i - iv - VI - VII
  [{ offset: 0, minor: true }, { offset: 5, minor: true }, { offset: 8, minor: false }, { offset: 10, minor: false }],
  // i - VII - VI - VII
  [{ offset: 0, minor: true }, { offset: 10, minor: false }, { offset: 8, minor: false }, { offset: 10, minor: false }],
  // i - III - VII - iv
  [{ offset: 0, minor: true }, { offset: 3, minor: false }, { offset: 10, minor: false }, { offset: 5, minor: true }],
];

/**
 * The moods a person can ask for by name. Without one, the topic's seed picks
 * from the progressions above, as it always has.
 */
type Mood = { bpm: number; root: number; progression: readonly Chord[]; pulse: number; pluck: number };
export const MOODS = {
  // I - V - vi - IV, slow, hardly any beat
  calm: { bpm: 66, root: 48, pulse: 0.35, pluck: 0.05, progression: [{ offset: 0, minor: false }, { offset: 7, minor: false }, { offset: 9, minor: true }, { offset: 5, minor: false }] },
  // I - IV - vi - V, quick, with plucked notes on top
  upbeat: { bpm: 112, root: 50, pulse: 1, pluck: 0.16, progression: [{ offset: 0, minor: false }, { offset: 5, minor: false }, { offset: 9, minor: true }, { offset: 7, minor: false }] },
  // i - VI - iv - i, low and unresolved
  tense: { bpm: 84, root: 41, pulse: 1.3, pluck: 0.06, progression: [{ offset: 0, minor: true }, { offset: 8, minor: false }, { offset: 5, minor: true }, { offset: 0, minor: true }] },
} as const satisfies Record<string, Mood>;
export const MOOD_NAMES = Object.keys(MOODS) as (keyof typeof MOODS)[];
export const isMood = (name: string | undefined): name is keyof typeof MOODS => name !== undefined && Object.hasOwn(MOODS, name);

/** Roots low enough to stay under a voice. A2 through E3. */
const ROOTS = [45, 47, 48, 50, 52];

const MINOR_TRIAD = [0, 3, 7];
const MAJOR_TRIAD = [0, 4, 7];

function midiToHz(midi: number): number {
  return 440 * 2 ** ((midi - 69) / 12);
}

/**
 * A saw thinned to its first few harmonics — warmer than a sine, far softer
 * than a real saw, and it will not alias at these pitches.
 */
function voice(phase: number): number {
  return (
    Math.sin(phase) +
    Math.sin(phase * 2) * 0.5 +
    Math.sin(phase * 3) * 0.28 +
    Math.sin(phase * 4) * 0.14 +
    Math.sin(phase * 5) * 0.07
  );
}

/** Raised cosine in and out, so no chord change ever clicks. */
function window(position: number, attack: number, release: number): number {
  if (position <= 0 || position >= 1) return 0;
  if (position < attack) return 0.5 - 0.5 * Math.cos((position / attack) * Math.PI);
  if (position > 1 - release) {
    return 0.5 - 0.5 * Math.cos(((1 - position) / release) * Math.PI);
  }
  return 1;
}

export type ScoreOptions = {
  seed: number;
  durationMs: number;
  bpm?: number;
  force?: boolean;
  mood?: keyof typeof MOODS;
};

export async function generateScore(options: ScoreOptions): Promise<string> {
  const mood: Mood | null = options.mood === undefined ? null : MOODS[options.mood];
  const bpm = options.bpm ?? mood?.bpm ?? env.MUSIC_BPM;
  const rng = rngFor(options.seed, 'score');

  const progression = mood?.progression ?? PROGRESSIONS[Math.floor(rng() * PROGRESSIONS.length)] ?? PROGRESSIONS[0]!;
  const root = mood?.root ?? ROOTS[Math.floor(rng() * ROOTS.length)] ?? 45;
  const progressionIndex = PROGRESSIONS.indexOf(progression);

  const key = {
    bpm,
    root,
    progressionIndex,
    durationMs: options.durationMs,
    rate: SAMPLE_RATE,
    version: 1,
    ...(options.mood === undefined ? {} : { mood: options.mood }),
  };

  cache.setForce(options.force === true);
  const result = await cache.file('score', key, '.wav', async (destination) => {
    log.info(`score: generating a ${bpm} bpm bed in ${noteName(root)} minor`);
    // A fresh stream off the same seed, so the noise layer is reproducible too.
    const noiseRng = rngFor(options.seed, 'score-air');
    writeWavPcm16(
      destination,
      render(root, progression, bpm, options.durationMs, noiseRng, mood?.pulse ?? 1, mood?.pluck ?? 0),
      SAMPLE_RATE,
    );
  });

  return result.path;
}

const NOTES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
function noteName(midi: number): string {
  return NOTES[midi % 12] ?? '?';
}

function render(
  root: number,
  progression: readonly Chord[],
  bpm: number,
  durationMs: number,
  noiseRng: () => number,
  pulse: number,
  pluck: number,
): Float32Array {
  const secondsPerBeat = 60 / bpm;
  // Two bars a chord: long enough to feel like harmony rather than a riff.
  const chordSeconds = secondsPerBeat * 8;
  // A tail past the end so the mix stage never runs out of bed to duck.
  const totalSeconds = durationMs / 1000 + 2;
  const length = Math.ceil(totalSeconds * SAMPLE_RATE);

  const out = new Float32Array(length);
  const chordCount = Math.ceil(totalSeconds / chordSeconds) + 1;
  const overlap = Math.min(1.2, chordSeconds * 0.35);

  // ---- pad -----------------------------------------------------------------
  for (let index = 0; index < chordCount; index++) {
    const chord = progression[index % progression.length]!;
    const triad = chord.minor ? MINOR_TRIAD : MAJOR_TRIAD;
    const start = index * chordSeconds - overlap;
    const span = chordSeconds + overlap * 2;

    const from = Math.max(0, Math.floor(start * SAMPLE_RATE));
    const to = Math.min(length, Math.ceil((start + span) * SAMPLE_RATE));

    for (const step of triad) {
      const midi = root + chord.offset + step;
      const hz = midiToHz(midi);
      // Two oscillators a few cents apart: the beating between them is what
      // stops a held chord sounding like an organ test tone.
      const a = (2 * Math.PI * hz * 0.997) / SAMPLE_RATE;
      const b = (2 * Math.PI * hz * 1.003) / SAMPLE_RATE;

      for (let i = from; i < to; i++) {
        const position = (i / SAMPLE_RATE - start) / span;
        const envelope = window(position, 0.35, 0.4);
        if (envelope === 0) continue;
        const sample = voice(i * a) + voice(i * b);
        out[i] = (out[i] ?? 0) + sample * envelope * 0.05;
      }
    }
  }

  // ---- sub pulse on the beat ----------------------------------------------
  const beatSamples = Math.round(secondsPerBeat * SAMPLE_RATE);
  const subDecay = 0.32 * SAMPLE_RATE;
  for (let beat = 0; beat * beatSamples < length; beat++) {
    const chord = progression[Math.floor(beat / 8) % progression.length]!;
    const hz = midiToHz(root + chord.offset - 12);
    const step = (2 * Math.PI * hz) / SAMPLE_RATE;
    const at = beat * beatSamples;
    // Downbeats carry; the beats between them only breathe.
    const strength = (beat % 4 === 0 ? 0.3 : 0.12) * pulse;

    for (let i = 0; i < subDecay && at + i < length; i++) {
      const envelope = Math.exp(-i / (subDecay * 0.32)) * strength;
      out[at + i] = (out[at + i] ?? 0) + Math.sin(i * step) * envelope;
    }
  }

  // ---- plucked notes, climbing the chord twice a beat ----------------------
  if (pluck > 0) {
    const ring = 0.5 * SAMPLE_RATE;
    for (let note = 0; (note * beatSamples) / 2 < length; note++) {
      const chord = progression[Math.floor(note / 16) % progression.length]!;
      const triad = chord.minor ? MINOR_TRIAD : MAJOR_TRIAD;
      const step = [0, 1, 2, 3, 2, 1][note % 6]!;
      const hz = midiToHz(root + chord.offset + 24 + (step === 3 ? 12 : triad[step]!));
      const turn = (2 * Math.PI * hz) / SAMPLE_RATE;
      const at = Math.round((note * beatSamples) / 2);
      for (let i = 0; i < ring && at + i < length; i++) {
        // Up fast but not at once, so a note starts without a click.
        const envelope = Math.min(1, i / 120) * Math.exp(-i / (ring * 0.22)) * pluck;
        out[at + i] = (out[at + i] ?? 0) + (Math.sin(i * turn) + Math.sin(i * turn * 2) * 0.3) * envelope;
      }
    }
  }

  // ---- air ----------------------------------------------------------------
  // Lowpassed noise, barely audible, but it stops the bed sounding synthetic.
  let noise = 0;
  for (let i = 0; i < length; i++) {
    noise += (noiseRng() * 2 - 1 - noise) * 0.02;
    const fade = window(i / length, 0.06, 0.12);
    out[i] = (out[i] ?? 0) + noise * 0.16 * fade;
  }

  // ---- master --------------------------------------------------------------
  let peak = 0;
  for (let i = 0; i < length; i++) {
    // Soft clip before measuring, so the loudest moments round over rather
    // than square off.
    out[i] = Math.tanh((out[i] ?? 0) * 1.2);
    const magnitude = Math.abs(out[i]!);
    if (magnitude > peak) peak = magnitude;
  }
  const gain = peak > 0 ? 0.55 / peak : 1;
  for (let i = 0; i < length; i++) out[i] = (out[i] ?? 0) * gain;

  return out;
}
