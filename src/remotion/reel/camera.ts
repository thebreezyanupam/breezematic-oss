import type { Beat } from '../../schema.js';
import type { ReelShot, ReelTransition } from '../../reel.js';
import { EX, easeInOut, msToFrame, ramp } from '../explainer/theme.js';

/**
 * Where the camera is on a picture.
 *
 * It only ever moves in, at one speed, with a slow lean on the word that
 * matters. It never jumps closer and never pulls back, and when the next shot
 * is the same picture it carries on from where it was, because a zoom that
 * starts over reads as the edit slipping.
 */

const START = 1.06;
const PER_SECOND = 0.045;
const LEAN = 0.05;
const LEAN_FRAMES = 22;

export type Framing = {
  /** How close the camera already is when the shot opens. */
  start: number;
  /** How much of the clip earlier shots have shown. */
  played: number;
  subject: ReelShot['subject'];
  tint: string | null;
};

export const PLAIN_FRAMING: Framing = { start: START, played: 0, subject: null, tint: null };

/** The frame the camera starts to lean in on, or null when the shot is too short for it. */
export function leanFrom(beat: Beat, shot: ReelShot, length: number): number | null {
  const accent = shot.lines.flatMap((line) => (line.accent === null ? [] : [line.words[line.accent]!.startMs])).at(-1);
  if (accent === undefined) return null;
  const from = Math.round(msToFrame(accent - beat.startMs));
  return from > 6 && from + LEAN_FRAMES <= length ? from : null;
}

export const zoomAt = (frame: number, start: number, lean: number | null): number =>
  start + (frame / EX.fps) * PER_SECOND + (lean === null ? 0 : LEAN * ramp(frame, lean, LEAN_FRAMES, easeInOut));

const pictured = (beat: Beat): string | null => {
  const { shot } = beat;
  if (shot == null || !(shot.move === 'photo' || shot.move === 'date' || (shot.move === 'cutout' && shot.cutout === null))) return null;
  return beat.background.image?.file ?? null;
};

/** The framing of every shot, joined up wherever the same picture runs on. */
export function framings(beats: readonly Beat[], lengths: readonly number[]): Framing[] {
  const out: Framing[] = [];
  for (let index = 0; index < beats.length; index++) {
    const file = pictured(beats[index]!);
    const shot = beats[index]!.shot;
    if (file === null || shot == null) {
      out.push(PLAIN_FRAMING);
      continue;
    }
    const joined = index > 0 && pictured(beats[index - 1]!) === file && beats[index - 1]!.endMs === beats[index]!.startMs;
    if (joined) {
      const before = out[index - 1]!;
      const length = lengths[index - 1]!;
      out.push({ ...before, start: zoomAt(length, before.start, leanFrom(beats[index - 1]!, beats[index - 1]!.shot!, length)), played: before.played + length });
      continue;
    }
    // One crop for the whole run: the first shot in it that knows where the subject is.
    let subject = shot.subject;
    for (let next = index + 1; subject === null && next < beats.length && pictured(beats[next]!) === file; next++) subject = beats[next]!.shot!.subject;
    out.push({ start: START, played: 0, subject, tint: shot.tint });
  }
  return out;
}

/** How long the old shot stays under the new one, in frames. Nothing for a cut. */
export const OVERLAP: Record<ReelTransition, number> = { hard: 0, pixel: 0, glitch: 0, blocks: 0, slide: 12, dissolve: 9 };
