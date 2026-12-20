import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import sharp from 'sharp';
import { cache, hashFile } from '../cache.js';
import { log } from '../log.js';
import { cutOutSubject, subjectMatte } from '../providers/localvision.js';
import {
  REEL,
  bare,
  carriesMeaning,
  countriesIn,
  dateIn,
  deniedIn,
  numberIn,
  reelLines,
  type ReelShot,
  type ReelTransition,
  type ReelWord,
} from '../reel.js';
import { rngFor } from '../rng.js';
import { isFootageFile, type BeatImage, type Word } from '../schema.js';
import { IMAGE_DIR, getJson } from './images.js';
import type { Pause } from './reelvoice.js';

type Timed = { text: string; startMs: number; endMs: number };
/** What a phrase says, when, and the picture found for it. */
export type ReelBeat = { startMs: number; endMs: number; words: Timed[]; image: BeatImage | null };

const DROP_MS = 2_150;
/** A shorter reel than this has no room for a title card. */
const DROP_NEEDS_MS = 20_000;
const LAST_BREATH_MS = 450;
const MAX_CUTOUTS = 4;
const MAX_BRACKETS = 3;
const MAX_EVIDENCE = 2;
const MAX_STRIKES = 2;

const ends = (text: string | undefined): boolean => /[.!?]["')\]]*$/.test(text ?? '');

/**
 * The pauses that are there on purpose: one after the hook, where the title
 * drops, and a breath before the last line.
 */
export function reelPauses(tokens: readonly Timed[], words: readonly Word[]): { drop: Pause | null; breath: Pause | null } {
  const total = words.at(-1)?.endMs ?? 0;
  const wordAt = (endMs: number): number => words.findLastIndex((word) => word.startMs < endMs - 20);
  const stops = tokens.filter((token, index) => index < tokens.length - 1 && ends(token.text));
  const pauseAfter = (token: Timed | undefined, ms: number): Pause | null => {
    if (token === undefined) return null;
    const afterWord = wordAt(token.endMs);
    return afterWord < 0 || afterWord >= words.length - 1 ? null : { afterWord, ms };
  };
  const hook =
    total < DROP_NEEDS_MS
      ? undefined
      : stops
          .filter((token) => token.endMs >= 5_000 && token.endMs <= 13_000)
          .sort((a, b) => Math.abs(a.endMs - 9_000) - Math.abs(b.endMs - 9_000))[0];
  const drop = pauseAfter(hook, DROP_MS);
  const final = stops.at(-1);
  const breath = pauseAfter(final !== undefined && final.endMs > total * 0.6 ? final : undefined, LAST_BREATH_MS);
  return { drop, breath: breath?.afterWord === drop?.afterWord ? null : breath };
}

const TURNS = /^(but|so|think|imagine|and that|that is|that's|which means|this means|now|here's)\b/i;

/** The line the story turns on: where the script says so, or the sentence nearest seven tenths in. */
export function turnOf(beats: readonly ReelBeat[]): number | null {
  const total = beats.at(-1)?.endMs ?? 0;
  const late = beats.filter(
    (beat, index) => index > 0 && ends(beats[index - 1]!.words.at(-1)?.text) && beat.startMs > total * 0.5 && beat.startMs < total * 0.88,
  );
  const marked = late.find((beat) => TURNS.test(beat.words.map((word) => word.text).join(' ')));
  const nearest = [...late].sort((a, b) => Math.abs(a.startMs - total * 0.7) - Math.abs(b.startMs - total * 0.7))[0];
  return (marked ?? nearest)?.startMs ?? null;
}

/** The title card: the topic when it is short enough to be a title, else what the script is about. */
export function reelTitle(topic: string, words: readonly string[]): string {
  const plain = topic.replace(/[.!?]+$/, '').trim();
  if (plain.length <= 34 && plain.split(/\s+/).length <= 6) return plain;
  const count = new Map<string, number>();
  for (const word of words) if (carriesMeaning(word)) count.set(bare(word), (count.get(bare(word)) ?? 0) + 1);
  const said = (word: string): number => count.get(bare(word)) ?? 0;
  const best = plain.split(/\s+/).filter(carriesMeaning).sort((a, b) => said(b) - said(a) || b.length - a.length)[0];
  return best === undefined ? plain.split(/\s+/).slice(0, 4).join(' ') : `The ${best.replace(/[^\p{L}\p{N}'-]/gu, '')}`;
}

let countries: Map<string, string> | null = null;
function knownCountries(): Map<string, string> {
  if (countries === null) {
    const atlas = JSON.parse(fs.readFileSync(createRequire(import.meta.url).resolve('world-atlas/countries-50m.json'), 'utf8')) as {
      objects: { countries: { geometries: { properties: { name: string } }[] } };
    };
    countries = new Map(atlas.objects.countries.geometries.map(({ properties }) => [properties.name.toLowerCase(), properties.name]));
  }
  return countries;
}

/* ---------------------------------------------------------------- evidence -- */

type Passage = { title: string; sentences: string[] };

const stem = (word: string): string => bare(word).replace(/(ies|es|s|ing|ed)$/, '');
const contentOf = (text: string): Set<string> =>
  new Set(text.split(/\s+/).filter(carriesMeaning).map(stem).filter((word) => word.length > 2));

/**
 * The sentence in an article that says what this line says, if one does.
 *
 * Strict on purpose. A highlighted passage is a claim that the source backs
 * the narration, so most of the line's own words have to be in it, and a
 * number in the line has to be in the sentence.
 */
export function findEvidence(claim: string, passages: readonly Passage[]): { passage: Passage; at: number } | null {
  const wanted = contentOf(claim);
  if (wanted.size < 3) return null;
  const numbers = claim.match(/\d[\d,.]*\d|\d/g) ?? [];
  let best: { passage: Passage; at: number } | null = null;
  let bestScore = 0.55;
  for (const passage of passages) {
    for (const [at, sentence] of passage.sentences.entries()) {
      if (sentence.length < 40 || sentence.length > 230) continue;
      const has = contentOf(sentence);
      const shared = [...wanted].filter((word) => has.has(word)).length;
      if (shared < 3 || numbers.some((number) => !sentence.includes(number))) continue;
      const score = shared / wanted.size + shared / has.size / 10;
      if (score > bestScore) {
        bestScore = score;
        best = { passage, at };
      }
    }
  }
  return best;
}

async function passagesFor(topic: string): Promise<Passage[]> {
  const api = 'https://en.wikipedia.org/w/api.php?format=json&formatversion=2&action=query';
  const { value } = await cache.json<Passage[]>('reel-articles', { v: 1, topic }, async () => {
    const search = (await getJson(`${api}&list=search&srlimit=3&srprop=&srsearch=${encodeURIComponent(topic)}`)) as {
      query?: { search?: { title: string }[] };
    };
    const found: Passage[] = [];
    for (const { title } of search.query?.search ?? []) {
      const page = (await getJson(`${api}&prop=extracts&explaintext=1&titles=${encodeURIComponent(title)}`)) as {
        query?: { pages?: { extract?: string }[] };
      };
      const sentences = (page.query?.pages?.[0]?.extract ?? '')
        .split(/\n+/)
        .filter((line) => !line.startsWith('='))
        .flatMap((line) => line.split(/(?<=[.!?])\s+(?=[A-Z0-9])/))
        .map((sentence) => sentence.trim())
        .filter((sentence) => sentence !== '');
      found.push({ title, sentences: sentences.slice(0, 400) });
    }
    return found;
  });
  return value;
}

/* ---------------------------------------------------------------- subjects -- */

type Cut = { cutout: ReelShot['cutout']; subject: ReelShot['subject'] };

/** Whether a cut-out is one clean thing, not scraps or a smear. */
async function cleanCut(file: string): Promise<boolean> {
  const { data, info } = await sharp(file).ensureAlpha().extractChannel(3).resize(160, 160, { fit: 'inside' }).raw().toBuffer({ resolveWithObject: true });
  const seen = new Uint8Array(data.length);
  let solid = 0;
  let soft = 0;
  let largest = 0;
  for (let i = 0; i < data.length; i++) {
    if (data[i]! > 30 && data[i]! < 225) soft++;
    if (data[i]! <= 128 || seen[i] === 1) continue;
    const queue = [i];
    seen[i] = 1;
    for (let at = 0; at < queue.length; at++) {
      const p = queue[at]!;
      const x = p % info.width;
      for (const n of [x > 0 ? p - 1 : -1, x < info.width - 1 ? p + 1 : -1, p - info.width, p + info.width]) {
        if (n < 0 || n >= data.length || seen[n] === 1 || data[n]! <= 128) continue;
        seen[n] = 1;
        queue.push(n);
      }
    }
    solid += queue.length;
    largest = Math.max(largest, queue.length);
  }
  return solid > 0 && largest / solid > 0.93 && soft / solid < 0.2;
}

/** The subject cut out with a white paper edge, and where it stands in the picture. */
export async function cutFor(file: string): Promise<Cut> {
  const source = path.join(IMAGE_DIR, file);
  if (!fs.existsSync(source)) return { cutout: null, subject: null };
  const name = `reel-${path.parse(file).name}.png`;
  const out = path.join(IMAGE_DIR, name);
  const work = async (): Promise<Cut> => {
    const { width = 0, height = 0 } = await sharp(source).metadata();
    const matteFile = `${out}.matte.png`;
    const matte = await subjectMatte(source, matteFile);
    fs.rmSync(matteFile, { force: true });
    // Too small is a speck, and something that fills the frame has no edge to cut round.
    if (!matte.ok || width === 0 || matte.share < 0.05 || matte.share > 0.7) return { cutout: null, subject: null };
    const { box } = matte;
    const subject = { width, height, ...box };
    const touching = [box.left < 0.01, box.top < 0.01, box.right > 0.99].filter(Boolean).length;
    if (matte.share < 0.07 || touching > 1) return { cutout: null, subject };
    const cut = await cutOutSubject(source, out, { border: 0.014 });
    return { cutout: cut.ok && (await cleanCut(out)) ? { file: name, width: cut.width, height: cut.height } : null, subject };
  };
  const { value } = await cache.json('reel-cut', { v: 3, picture: hashFile(source) }, work);
  // The measurements are cached, the file is not; make it again if it has gone.
  return value.cutout !== null && !fs.existsSync(out) ? await work() : value;
}

/* ------------------------------------------------------------------- shots -- */

const ACCENTS = [REEL.red, REEL.gold, REEL.ice, REEL.red, REEL.lime, REEL.teal] as const;
/** Mostly one shot flowing into the next. The digital cuts are the spice: about one in seven. */
const ROTATION: readonly ReelTransition[] = ['slide', 'dissolve', 'hard', 'dissolve', 'slide', 'pixel', 'dissolve', 'slide', 'hard', 'dissolve', 'slide', 'dissolve', 'glitch', 'slide', 'dissolve', 'hard', 'slide', 'dissolve', 'blocks', 'dissolve'];

/**
 * One visual idea for every phrase, chosen from what the phrase says.
 *
 * A date decodes, a number counts, a country lights up on a map, a denial is
 * crossed out, a claim an article backs up shows the article. Everything else
 * is a picture, cut out where it has a clean subject, and the words set large
 * where there is no picture. Rules rather than a model, so it needs no key and
 * the same script always makes the same edit.
 */
export async function directReel(options: {
  topic: string;
  seed: number;
  force: boolean;
  english: boolean;
  beats: readonly ReelBeat[];
}): Promise<{ shots: ReelShot[]; credits: BeatImage[] }> {
  cache.setForce(options.force);
  const { beats } = options;
  const rng = rngFor(options.seed, 'reel');
  const weight = new Map<string, number>();
  for (const word of beats.flatMap((beat) => beat.words)) weight.set(bare(word.text), (weight.get(bare(word.text)) ?? 0) + 1);

  // Which sentence each phrase belongs to: the colour changes with the sentence, and evidence is about a whole one.
  const sentences: string[] = [''];
  const sentenceOf = beats.map((beat) => {
    const at = sentences.length - 1;
    sentences[at] += beat.words.map((word) => `${word.text} `).join('');
    if (ends(beat.words.at(-1)?.text)) sentences.push('');
    return at;
  });
  const lastSentence = sentenceOf.at(-1) ?? 0;

  let passages: Passage[] = [];
  if (options.english) {
    try {
      passages = await passagesFor(options.topic);
    } catch (error) {
      log.warn(`reel: no article to quote (${(error as Error).message})`);
    }
  }

  const shots: ReelShot[] = [];
  const credits: BeatImage[] = [];
  const quoted = new Set<string>();
  const cutFiles = new Set<string>();
  let cutouts = 0;
  let brackets = 0;
  let strikes = 0;
  let turn = Math.floor(rng() * ROTATION.length);

  for (const [index, beat] of beats.entries()) {
    const texts = beat.words.map((word) => word.text);
    const hidden = new Set<number>();
    const hide = (from: number, to: number): void => {
      for (let i = from; i <= to; i++) hidden.add(i);
    };
    const at = (word: number): number => Math.max(beat.startMs, beat.words[word]!.startMs - 20);
    const previous = shots[index - 1];
    const sentence = sentenceOf[index]!;
    const last = index === beats.length - 1;

    const shot: ReelShot = {
      move: 'photo', accent: ACCENTS[(Math.floor(sentence / 2) + options.seed) % ACCENTS.length]!, tint: null, transition: 'hard',
      captions: 'line', lines: [], atMs: null, text: '', label: '', value: null, prefix: '', suffix: '',
      cutout: null, subject: null, hud: false, places: [], evidence: null,
    };

    const date = dateIn(texts);
    const number = numberIn(texts);
    const places = countriesIn(texts, knownCountries()).slice(0, 6);
    const denied = strikes < MAX_STRIKES && previous?.move !== 'strike' ? deniedIn(texts) : null;

    if (last && texts.length <= 9) {
      Object.assign(shot, { move: 'focus', captions: 'none', text: texts.join(' '), atMs: beat.startMs });
    } else if (date !== null && previous?.move !== 'date') {
      Object.assign(shot, { move: 'date', text: date.text, atMs: at(date.from) });
      hide(date.from, date.to);
    } else if (places.length > 0) {
      Object.assign(shot, {
        move: 'map', captions: 'sticker', atMs: at(places[0]!.from), label: places[0]!.said.toUpperCase().slice(0, 60),
        places: places.map(({ name, from }) => ({ name, atMs: at(from) })),
      });
      for (const place of places) hide(place.from, place.to);
    } else if (number !== null && !(previous?.move === 'stat' && number.value < 12)) {
      // What there are that many of, when the next word or two say.
      const noun: string[] = [];
      for (let i = number.to + 1; i < texts.length && noun.length < 2 && !/[.,!?;:]$/.test(texts[i - 1]!) && carriesMeaning(texts[i]!); i++) {
        noun.push(texts[i]!);
      }
      const after = number.to + noun.length + 1;
      // "35 miles per hour" is one unit.
      if (noun.length === 1 && bare(texts[after] ?? '') === 'per' && texts[after + 1] !== undefined) noun.push(texts[after]!, texts[after + 1]!);
      const keep = noun.join(' ').length <= 22 ? noun : noun.slice(0, 1);
      Object.assign(shot, {
        move: number.value >= 12 && previous?.move !== 'counter' ? 'counter' : 'stat', atMs: at(number.from),
        value: number.value, prefix: number.prefix, suffix: number.suffix,
        label: keep.join(' ').replace(/[.,!?;:]+$/, '').toUpperCase().slice(0, 60),
      });
      hide(number.from, number.to + keep.length);
    } else if (denied !== null) {
      strikes++;
      Object.assign(shot, { move: 'strike', text: texts[denied]!.replace(/[.,!?;:]+$/, ''), atMs: at(denied) });
      hidden.add(denied);
    }

    // An article that says the same thing.
    if (shot.move === 'photo' && index > 1 && credits.length < MAX_EVIDENCE && !quoted.has(`s${sentence}`) && beat.endMs - beat.startMs > 1_000) {
      const found = findEvidence(sentences[sentence]!, passages);
      const quote = found === null ? '' : found.passage.sentences[found.at]!;
      if (found !== null && !quoted.has(quote)) {
        quoted.add(quote).add(`s${sentence}`);
        const { title, sentences: around } = found.passage;
        Object.assign(shot, {
          move: 'evidence',
          atMs: beat.startMs + 300,
          evidence: {
            title, quote, source: `WIKIPEDIA · ${title.toUpperCase()}`,
            before: around[found.at - 1]?.slice(0, 260) ?? '', after: around[found.at + 1]?.slice(0, 260) ?? '',
          },
        });
        credits.push({
          file: `article-${credits.length}`, title: `"${title}" (article text)`, author: 'Wikipedia contributors', licence: 'CC BY-SA 4.0',
          source: `https://en.wikipedia.org/wiki/${encodeURIComponent(title.replace(/ /g, '_'))}`,
        });
      }
    }

    if (shot.move === 'photo' && beat.image === null) shot.move = 'type';
    if (shot.move === 'photo' && !isFootageFile(beat.image!.file)) {
      const file = beat.image!.file;
      const wantsCut = cutouts < MAX_CUTOUTS && previous?.move !== 'cutout' && !cutFiles.has(file);
      const wantsHud = brackets < MAX_BRACKETS && previous?.hud !== true && beat.endMs - beat.startMs > 1_100;
      if (wantsCut || wantsHud) {
        const { cutout, subject } = await cutFor(file);
        shot.subject = subject;
        if (wantsCut && cutout !== null) {
          cutouts++;
          cutFiles.add(file);
          Object.assign(shot, { move: 'cutout', cutout });
        } else if (wantsHud && subject !== null) {
          brackets++;
          shot.hud = true;
        }
      }
      if (shot.move === 'photo' && rng() < 0.45) shot.tint = shot.accent;
    }
    if (shot.move === 'type') Object.assign(shot, { captions: 'none', text: texts.join(' '), atMs: beat.startMs });

    const words: ReelWord[] = beat.words.map((word, i) => ({ ...word, endMs: Math.max(word.startMs + 1, word.endMs), hidden: hidden.has(i) }));
    shot.lines = reelLines(words, weight);
    if (shot.hud) {
      const named = shot.lines.flatMap((line) => (line.accent === null ? [] : [line.words[line.accent]!]))[0];
      // A label is a claim about the picture, so only a word the picture's own title uses.
      const shown = named !== undefined && contentOf((beat.image?.title ?? '').replace(/[^\p{L}\p{N}]+/gu, ' ')).has(stem(named.text));
      shot.label = shown ? named.text.replace(/[^\p{L}\p{N}' -]/gu, '').toUpperCase() : '';
      shot.hud = shown;
      shot.atMs = named === undefined ? beat.startMs + 200 : Math.max(beat.startMs, named.startMs - 20);
    }
    // The recap: the sentence before the last one, typed out.
    if (sentence === lastSentence - 1 && beats.length > 10 && shot.captions === 'line' && (shot.move === 'photo' || shot.move === 'cutout')) {
      shot.captions = 'mono';
    }

    if (index > 0) {
      let next = ROTATION[(index + turn) % ROTATION.length]!;
      if (next !== 'hard' && next === previous?.transition) next = ROTATION[(index + ++turn) % ROTATION.length]!;
      // A cut-out already flies in on its own, so the colour behind it fades up rather than sliding too.
      if (next === 'slide' && shot.move === 'cutout') next = 'dissolve';
      // The same picture again is one long shot: anything between the two would show the join.
      const file = beat.image?.file;
      if (file !== undefined && file === beats[index - 1]?.image?.file && shot.move === 'photo' && previous?.move === 'photo') next = 'hard';
      shot.transition = next;
    }
    shots.push(shot);
  }

  const counts = new Map<string, number>();
  for (const shot of shots) counts.set(shot.move, (counts.get(shot.move) ?? 0) + 1);
  log.info(`reel: ${shots.length} shots, ${[...counts].map(([move, count]) => `${count} ${move}`).join(', ')}`);
  return { shots, credits };
}
