import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { ffmpeg } from '../ffmpeg.js';
import { log } from '../log.js';
import { bare, carriesMeaning, dateIn, deniedIn, numberIn, reelLines, type ReelShot, type ReelWord } from '../reel.js';
import { rngFor } from '../rng.js';
import { isFootageFile, type BeatImage } from '../schema.js';
import { VIDEO_DIR } from './footage.js';
import { IMAGE_DIR } from './images.js';
import { cutFor, type ReelBeat } from './reelplan.js';

const MAX_SLABS = 2;
const MAX_CUTS = 8;
/** Longer than this will not fill the wall at a size worth calling huge. */
const HERO_CHARS = 11;

export type Hero = { text: string; from: number; to: number };

/**
 * The one word a set is built round: a number if the phrase has one, else the
 * word that carries it, leaning towards the end, where the voice lands.
 */
export function heroOf(texts: readonly string[], weight: ReadonlyMap<string, number>, leftMs?: (at: number) => number): Hero | null {
  const number = numberIn(texts);
  if (number !== null) {
    return { text: `${number.prefix}${number.value.toLocaleString('en-US')}${number.suffix}`, from: number.from, to: number.to };
  }
  let best: Hero | null = null;
  let score = 0;
  texts.forEach((text, at) => {
    const word = text.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{M}\p{N}]+$/gu, '');
    if (!carriesMeaning(text) || word.length < 3 || word.length > HERO_CHARS) return;
    const said = Math.min(3, (weight.get(bare(text)) ?? 1) - 1) * 1.2;
    // Letters this big need time to land and be read, so a word said just before the cut loses to one with room after it.
    const room = leftMs === undefined || leftMs(at) >= 900 ? 0 : leftMs(at) >= 500 ? -3 : -6;
    const each = Math.min(word.length, 8) + said + (at === texts.length - 1 ? 3 : 0) + at / texts.length + room;
    if (each > score) {
      score = each;
      best = { text: word.toUpperCase(), from: at, to: at };
    }
  });
  return best;
}

/** What the last line hangs by itself: its last word, with the one before when the last is a small one. */
export function tailOf(texts: readonly string[]): number {
  const last = texts.length - 1;
  return last > 0 && !carriesMeaning(texts[last]!) ? last - 1 : last;
}

/** A picture's own title, when it reads like one and not like a camera's file name. */
export function captionOf(image: BeatImage | null): string {
  if (image === null || !/^https?:/.test(image.source)) return '';
  const title = image.title.replace(/\.[a-z0-9]{2,4}$/i, '').replace(/_/g, ' ').replace(/\s*\([^)]*\)/g, '').replace(/\s+/g, ' ').trim();
  const readable = title.length >= 8 && title.length <= 52 && /\p{L}{3,} \S*\p{L}{2,}/u.test(title) && !/\d{5,}|\d+-[A-Z]-|https?:/.test(title);
  return readable ? title.toUpperCase() : '';
}

/** The middle of a picture's greys: the photocopier splits black from white there. */
async function levelOf(file: string): Promise<number | undefined> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'breezematic-level-'));
  try {
    let source = path.join(IMAGE_DIR, file);
    if (isFootageFile(file)) {
      source = path.join(dir, 'frame.png');
      await ffmpeg(['-i', path.join(VIDEO_DIR, file), '-frames:v', '1', source]);
    }
    const { data } = await sharp(source).flatten({ background: '#ffffff' }).greyscale().resize(64, 64, { fit: 'fill' }).raw().toBuffer({ resolveWithObject: true });
    const sorted = [...data].sort((a, b) => a - b);
    // Below the middle, so there is more paper than ink.
    return Math.min(0.75, Math.max(0.12, sorted[Math.floor(sorted.length * 0.42)]! / 255));
  } catch (error) {
    log.warn(`archive: could not measure ${file} (${(error as Error).message})`);
    return undefined;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * The archive edit: paper and dark in turn.
 *
 * A photocopy, then a set, then a photocopy, so each makes the other look like
 * itself. A number always gets a set, because it is the biggest word there is;
 * a date is stamped on a photocopy; a denial is a card torn in two. Rules
 * rather than a model, so the same script always makes the same edit.
 */
export async function directArchive(options: {
  topic: string;
  seed: number;
  force: boolean;
  english: boolean;
  beats: readonly ReelBeat[];
}): Promise<{ shots: ReelShot[]; credits: BeatImage[] }> {
  const { beats } = options;
  const rng = rngFor(options.seed, 'archive');
  const weight = new Map<string, number>();
  for (const word of beats.flatMap((beat) => beat.words)) weight.set(bare(word.text), (weight.get(bare(word.text)) ?? 0) + 1);

  const shots: ReelShot[] = [];
  const clipped = new Set<string>();
  const standing = new Set<string>();
  let slabs = 0;
  let cuts = 0;
  let rings = rng() < 0.5 ? 1 : 0;

  for (const [index, beat] of beats.entries()) {
    const texts = beat.words.map((word) => word.text);
    const at = (word: number): number => Math.max(beat.startMs, beat.words[word]!.startMs - 20);
    const previous = shots[index - 1];
    const paperBefore = previous?.move === 'copy' || previous?.move === 'clipping';
    const file = beat.image?.file ?? null;
    const clip = file !== null && isFootageFile(file);
    const hidden = new Set<number>();
    const hide = (from: number, to: number): void => {
      for (let i = from; i <= to; i++) hidden.add(i);
    };

    const shot: ReelShot = {
      move: 'copy', accent: '#d6222a', tint: null, transition: 'hard', captions: 'line', lines: [], atMs: null, text: '', label: '',
      value: null, prefix: '', suffix: '', cutout: null, subject: null, hud: false, places: [], evidence: null,
    };

    const date = dateIn(texts);
    const denied = slabs < MAX_SLABS && previous?.move !== 'slab' ? deniedIn(texts) : null;
    const hero = heroOf(texts, weight, (word) => beat.endMs - beat.words[word]!.startMs);
    const counted = date === null && numberIn(texts) !== null;
    const wantsSet = hero !== null && (counted || index === 0 || paperBefore || file === null);

    if (index === beats.length - 1 && texts.length <= 12) {
      const tail = tailOf(texts);
      Object.assign(shot, { move: 'hang', text: texts.slice(tail).join(' '), atMs: at(tail) });
      hide(tail, texts.length - 1);
    } else if (denied !== null && !counted) {
      slabs++;
      Object.assign(shot, { move: 'slab', text: texts[denied]!.replace(/[.,!?;:]+$/, '').toUpperCase(), atMs: at(denied) });
      hidden.add(denied);
    } else if (date !== null && file !== null) {
      Object.assign(shot, { text: date.text, atMs: at(date.from) });
      hide(date.from, date.to);
    } else if (date !== null) {
      Object.assign(shot, { move: 'set', text: date.text, atMs: at(date.from) });
      hide(date.from, date.to);
    } else if (wantsSet && !(clip && !paperBefore && !counted)) {
      Object.assign(shot, { move: 'set', text: hero.text.slice(0, 160), atMs: at(hero.from) });
      hide(hero.from, hero.to);
    } else if (file === null) {
      // Nothing to show and no word to build on: the line hangs alone in the dark.
      Object.assign(shot, { move: 'set', atMs: null });
    }

    if (file !== null && (shot.move === 'copy' || shot.move === 'set')) {
      if (shot.move === 'copy') shot.level = await levelOf(file);
      if (!clip && cuts < MAX_CUTS) {
        const { cutout, subject } = await cutFor(file);
        shot.subject = subject;
        const used = shot.move === 'set' ? standing : clipped;
        if (cutout !== null && !used.has(file)) {
          if (shot.move === 'set' || (shot.text === '' && previous?.move !== 'clipping')) {
            cuts++;
            used.add(file);
            shot.cutout = cutout;
            if (shot.move === 'copy') shot.move = 'clipping';
          }
        }
      }
      if (shot.move === 'copy') {
        shot.label = captionOf(beat.image).slice(0, 60);
        // One red mark to a shot, and not on every one: a stamp is already red.
        if (shot.text === '' && shot.subject !== null && rings++ % 2 === 0) shot.hud = true;
      }
    }

    const words: ReelWord[] = beat.words.map((word, i) => ({ ...word, endMs: Math.max(word.startMs + 1, word.endMs), hidden: hidden.has(i) }));
    shot.lines = reelLines(words, weight);
    if (shot.atMs === null && (shot.hud || shot.move === 'clipping')) {
      const named = shot.lines.flatMap((line) => (line.accent === null ? [] : [line.words[line.accent]!]))[0];
      shot.atMs = Math.max(beat.startMs + 200, Math.min(beat.endMs - 500, (named?.startMs ?? beat.startMs) - 20));
    }
    shots.push(shot);
  }

  const counts = new Map<string, number>();
  for (const shot of shots) counts.set(shot.move, (counts.get(shot.move) ?? 0) + 1);
  log.info(`archive: ${shots.length} shots, ${[...counts].map(([move, count]) => `${count} ${move}`).join(', ')}`);
  return { shots, credits: [] };
}
