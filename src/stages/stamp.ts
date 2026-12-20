import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { beatSheetPath, dirs, workDir } from '../config.js';
import type { BeatSheet } from '../schema.js';

/**
 * Which sheet a finished short was made from.
 *
 * The editor saves as you go, so the sheet and the video drift apart until the
 * video is updated. These say by how much: the picture has to be drawn again,
 * or only the sound has to be mixed again, or nothing does.
 */
export type Behind = 'picture' | 'sound' | null;

type Stamp = { picture?: string; sound?: string };

const stampPath = (slug: string): string => path.join(workDir(slug), 'made.json');
const hash = (value: unknown): string => crypto.createHash('sha1').update(JSON.stringify(value)).digest('hex');

function hashes(sheet: BeatSheet): Required<Stamp> {
  const { sfxCues, warSfxDb, ...meta } = sheet.meta;
  const { music, sfx, voice, ...rest } = sheet;
  return { picture: hash({ ...rest, meta }), sound: hash({ music, sfx, voice, sfxCues, warSfxDb }) };
}

function read(slug: string): Stamp | null {
  try {
    return JSON.parse(fs.readFileSync(stampPath(slug), 'utf8')) as Stamp;
  } catch {
    return null;
  }
}

/** Called when a short's picture has been drawn, or its sound mixed. */
export function stampMade(sheet: BeatSheet, part: keyof Stamp): void {
  fs.writeFileSync(stampPath(sheet.meta.slug), JSON.stringify({ ...read(sheet.meta.slug), [part]: hashes(sheet)[part] }), 'utf8');
}

/** How far the finished video is behind its sheet. */
export function behind(sheet: BeatSheet): Behind {
  const { slug } = sheet.meta;
  const video = path.join(dirs.out, `${slug}.mp4`);
  if (!fs.existsSync(video)) return 'picture';
  let made = read(slug);
  if (made === null) {
    // Made before there were stamps: it is up to date if nothing was saved since.
    if (fs.statSync(beatSheetPath(slug)).mtimeMs > fs.statSync(video).mtimeMs) return 'picture';
    made = hashes(sheet);
    fs.writeFileSync(stampPath(slug), JSON.stringify(made), 'utf8');
  }
  const now = hashes(sheet);
  return made.picture !== now.picture ? 'picture' : made.sound !== now.sound ? 'sound' : null;
}
