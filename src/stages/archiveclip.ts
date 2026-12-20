import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { ffmpeg } from '../ffmpeg.js';
import { userAgent } from '../polite.js';
import { VIDEO_DIR } from './footage.js';

/**
 * A few seconds out of an archive film.
 *
 * The file is opened where it is and only the part wanted is read, so a shot
 * from a half-hour film costs a few megabytes. The part is then searched for
 * cuts, because a film's own edit in the middle of one of ours looks like a
 * mistake: what is kept is one unbroken shot, or nothing.
 */

/** Kept past the line, for the next shot to arrive over. */
const SPARE_SEC = 0.7;
const CUT = 0.24;

export type ClipSource = { url: string; durationSec: number; height: number; atSec: number };

/** The unbroken stretch to use: the one the still came from if it is long enough, otherwise the longest. */
export function steadyStretch(cuts: readonly number[], length: number, need: number, at: number): number | null {
  const edges = [0, ...cuts.filter((cut) => cut > 0 && cut < length).sort((a, b) => a - b), length];
  const stretches = edges.slice(1).map((to, i) => ({ from: edges[i]! + (i === 0 ? 0 : 0.08), to: to - 0.08 })).filter((each) => each.to - each.from >= need);
  if (stretches.length === 0) return null;
  const best = stretches.find((each) => at >= each.from && at <= each.to) ?? stretches.reduce((a, b) => (b.to - b.from > a.to - a.from ? b : a));
  return Math.min(Math.max(best.from, at - need / 2), best.to - need);
}

const THREADS = ['-threads', String(Math.max(2, Math.min(6, Math.floor(os.cpus().length / 2))))];

/** The clip's file name under public/videos, or null when there is no clean shot to be had there. */
export async function cutClip(source: ClipSource, needMs: number): Promise<string | null> {
  const need = needMs / 1000 + SPARE_SEC;
  if (source.durationSec < need) return null;
  const id = crypto.createHash('sha256').update(JSON.stringify([source.url, Math.round(source.atSec), Math.ceil(need * 2), 1])).digest('hex').slice(0, 24);
  const name = `${id}.mp4`;
  const destination = path.join(VIDEO_DIR, name);
  if (fs.existsSync(destination)) return name;

  const from = Math.max(0, Math.min(source.durationSec - need, source.atSec - need - 1));
  const length = Math.min(source.durationSec - from, need * 2 + 3);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'breezematic-clip-'));
  const raw = path.join(dir, 'raw.mp4');
  try {
    await ffmpeg(['-hide_banner', '-user_agent', userAgent(), '-rw_timeout', '20000000', '-ss', from.toFixed(2), '-i', source.url, '-t', length.toFixed(2), '-an', '-sn',
      '-vf', "scale=-2:'min(1080,ih)',fps=30,format=yuv420p", '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '17', ...THREADS, raw]);
    const { stderr } = await ffmpeg(['-hide_banner', '-i', raw, '-vf', `select='gt(scene,${CUT})',showinfo`, '-an', '-f', 'null', '-']);
    const cuts = [...stderr.matchAll(/pts_time:([\d.]+)/g)].map((match) => Number(match[1]));
    const start = steadyStretch(cuts, length, need, source.atSec - from);
    if (start === null) return null;
    fs.mkdirSync(VIDEO_DIR, { recursive: true });
    const part = path.join(dir, 'part.mp4');
    // A key frame twice a second, so drawing any one frame of it is quick.
    await ffmpeg(['-hide_banner', '-ss', start.toFixed(2), '-i', raw, '-t', need.toFixed(2), '-an', '-c:v', 'libx264', '-preset', 'fast', '-crf', '18', '-g', '15', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', ...THREADS, part]);
    if (fs.statSync(part).size < 10_000) return null;
    fs.copyFileSync(part, destination);
    return name;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
