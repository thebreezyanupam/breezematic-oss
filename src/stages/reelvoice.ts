import fs from 'node:fs';
import { ffmpeg } from '../ffmpeg.js';
import { log } from '../log.js';
import { concatFloat32, readWavPcm16, writeWavPcm16 } from '../wav.js';
import type { Word } from '../schema.js';

/**
 * The reading, cut the way a reel editor cuts it.
 *
 * Every pause comes down to about an eighth of a second, so there is never a
 * hole between two thoughts. The few pauses that are meant, the drop after the
 * hook and the breath before the last line, are put back afterwards, where the
 * edit wants them.
 */
const RATE = 48_000;
const WINDOW = RATE / 100;
/** Quieter than this, against the reading's own peak, is a pause. */
const QUIET = 10 ** (-42 / 20);
const PAUSE_MS = 180;
/** Kept at each side of a cut, so no word loses its first or last breath. */
const PAD = Math.round(RATE * 0.06);
const GAP = Math.round(RATE * 0.01);
const FADE = Math.round(RATE * 0.012);

function faded(samples: Float32Array): Float32Array {
  const out = Float32Array.from(samples);
  const span = Math.min(FADE, Math.floor(out.length / 2));
  for (let i = 0; i < span; i++) {
    out[i] = out[i]! * (i / span);
    out[out.length - 1 - i] = out[out.length - 1 - i]! * (i / span);
  }
  return out;
}

/** The same samples, at 48 kHz, with every pause shortened. */
export function tighten(samples: Float32Array): Float32Array {
  let peak = 0;
  for (const sample of samples) peak = Math.max(peak, Math.abs(sample));
  if (peak === 0) return samples;
  const speech: [number, number][] = [];
  for (let w = 0; w * WINDOW < samples.length; w++) {
    let sum = 0;
    const from = w * WINDOW;
    const to = Math.min(samples.length, from + WINDOW);
    for (let i = from; i < to; i++) sum += samples[i]! ** 2;
    if (Math.sqrt(sum / (to - from)) <= QUIET * peak) continue;
    const last = speech[speech.length - 1];
    if (last !== undefined && (w - last[1] - 1) * 10 < PAUSE_MS) last[1] = w;
    else speech.push([w, w]);
  }
  if (speech.length === 0) return samples;
  const pieces: Float32Array[] = [];
  for (const [from, to] of speech) {
    if (pieces.length > 0) pieces.push(new Float32Array(GAP));
    pieces.push(faded(samples.subarray(Math.max(0, from * WINDOW - PAD), Math.min(samples.length, (to + 1) * WINDOW + PAD))));
  }
  return concatFloat32(pieces);
}

export async function tightenVoice(source: string, out: string, alignOut: string): Promise<{ durationMs: number }> {
  const wav = (rate: number): string[] => ['-ar', String(rate), '-ac', '1', '-c:a', 'pcm_s16le', '-f', 'wav'];
  await ffmpeg(['-i', source, ...wav(RATE), out]);
  const { samples } = readWavPcm16(out);
  const tight = tighten(samples);
  writeWavPcm16(out, tight, RATE);
  await ffmpeg(['-i', out, ...wav(16_000), alignOut]);
  log.info(`voice: pauses tightened, ${(samples.length / RATE).toFixed(1)}s -> ${(tight.length / RATE).toFixed(1)}s`);
  return { durationMs: Math.round((tight.length / RATE) * 1000) };
}

/** Silence put in after a word. The words after it move along by as much. */
export type Pause = { afterWord: number; ms: number };

export function pauseWords(words: readonly Word[], pauses: readonly Pause[]): Word[] {
  return words.map((word, index) => {
    const shift = pauses.reduce((sum, pause) => sum + (index > pause.afterWord ? pause.ms : 0), 0);
    return { ...word, startMs: word.startMs + shift, endMs: word.endMs + shift };
  });
}

export function pauseVoice(file: string, words: readonly Word[], pauses: readonly Pause[]): void {
  if (pauses.length === 0) return;
  const { samples, rate } = readWavPcm16(file);
  const pieces: Float32Array[] = [];
  let from = 0;
  for (const pause of [...pauses].sort((a, b) => a.afterWord - b.afterWord)) {
    const before = words[pause.afterWord]!;
    const after = words[pause.afterWord + 1]!;
    // Aligned word edges are close, not exact, so the cut goes at the quietest moment near the join.
    const middle = (before.endMs + after.startMs) / 2;
    let at = Math.round((middle / 1000) * rate);
    let quietest = Infinity;
    for (let ms = Math.max(before.startMs + 60, middle - 160); ms <= Math.min(after.endMs - 60, middle + 160); ms += 5) {
      const centre = Math.round((ms / 1000) * rate);
      let sum = 0;
      for (let i = centre - 480; i < centre + 480; i++) sum += (samples[i] ?? 0) ** 2;
      if (sum < quietest) {
        quietest = sum;
        at = centre;
      }
    }
    pieces.push(faded(samples.subarray(from, at)), new Float32Array(Math.round((pause.ms / 1000) * rate)));
    from = at;
  }
  pieces.push(faded(samples.subarray(from)));
  const temporary = `${file}.part`;
  writeWavPcm16(temporary, concatFloat32(pieces), rate);
  fs.renameSync(temporary, file);
}
