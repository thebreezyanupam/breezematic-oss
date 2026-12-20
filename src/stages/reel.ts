import path from 'node:path';
import { workDir } from '../config.js';
import { readConnection } from '../providers/youtube.js';
import { ARCHIVE_BEAT_MAX_MS, REEL_BEAT_MS, TEAR_HOLD_MS, bare, carriesMeaning, inseparable } from '../reel.js';
import { parseBeatSheet, type BeatImage, type BeatSheet, type ScriptDraft, type Word } from '../schema.js';
import { timeDisplayTokens, type TimedToken } from './plan.js';
import { directArchive } from './archiveplan.js';
import { directReel, reelPauses, reelTitle, turnOf } from './reelplan.js';
import { pauseVoice, pauseWords, tightenVoice, type Pause } from './reelvoice.js';

/**
 * The documentary reel's own steps, in the order the pipeline takes them: the
 * voice tightened, the meant pauses put back, the script cut into phrases, and
 * a shot directed for each one.
 */

/** Keeps a phrase from being a flash: shorter than this joins its neighbour in the sentence. */
const SHORTEST_MS = 650;
/** Where the cut to the next phrase falls, ahead of its first word. */
const CUT_LEAD_MS = 50;
const OPENS = /^(and|but|or|so|because|when|while|where|which|that|who|if|than|as|until|before|after|with|without|into|from|for|in|on|at|by|to|through|across|between)$/;

export async function reelVoice<T extends { audioPath: string; alignPath: string; durationMs: number }>(voice: T, slug: string): Promise<T> {
  const audioPath = path.join(workDir(slug), 'voice-reel.wav');
  const alignPath = path.join(workDir(slug), 'voice-reel-16k.wav');
  const { durationMs } = await tightenVoice(voice.audioPath, audioPath, alignPath);
  return { ...voice, audioPath, alignPath, durationMs };
}

/** One sentence into phrases of about a second or two, split where a reader would breathe. */
function phrasesOf(sentence: readonly TimedToken[], longest: number): TimedToken[][] {
  const first = sentence[0]!;
  const span = sentence.at(-1)!.endMs - first.startMs;
  if (span <= longest || sentence.length < 4) return [[...sentence]];
  let best = -1;
  let bestScore = Infinity;
  for (let i = 2; i <= sentence.length - 2; i++) {
    const before = sentence[i - 1]!;
    const left = before.endMs - first.startMs;
    const right = sentence.at(-1)!.endMs - sentence[i]!.startMs;
    if (Math.min(left, right) < SHORTEST_MS || inseparable(before.text, sentence[i]!.text)) continue;
    let score = Math.abs(left - right) / span;
    if (/[,;:]$/.test(before.text)) score -= 0.6;
    else if (OPENS.test(bare(sentence[i]!.text))) score -= 0.25;
    // "the / octopus" is not a place anyone pauses.
    if (!carriesMeaning(before.text) && !/[,;:]$/.test(before.text)) score += 0.35;
    if (score < bestScore) {
      bestScore = score;
      best = i;
    }
  }
  return best < 0 ? [[...sentence]] : [...phrasesOf(sentence.slice(0, best), longest), ...phrasesOf(sentence.slice(best), longest)];
}

/** The whole script in phrases. A cut always falls at the end of a sentence. */
export function reelPhrases(tokens: readonly TimedToken[], longest: number = REEL_BEAT_MS.max): TimedToken[][] {
  const sentences: TimedToken[][] = [[]];
  tokens.forEach((token, index) => {
    sentences.at(-1)!.push(token);
    if (/[.!?]["')\]]*$/.test(token.text) && index < tokens.length - 1) sentences.push([]);
  });
  return sentences.filter((sentence) => sentence.length > 0).flatMap((sentence) => phrasesOf(sentence, longest));
}

export type ReelTiming = {
  words: Word[];
  addedMs: number;
  beats: ScriptDraft['beats'];
  drop: { startMs: number; endMs: number } | null;
};

export function reelTiming(audioPath: string, fullText: string, aligned: readonly Word[], archive = false): ReelTiming {
  const { drop: titled, breath } = reelPauses(timeDisplayTokens(fullText, aligned), aligned);
  // The archive look has no title card: it opens on its first set and stays in the story.
  const drop = archive ? null : titled;
  const pauses = [drop, breath].filter((pause): pause is Pause => pause !== null);
  pauseVoice(audioPath, aligned, pauses);
  const words = pauseWords(aligned, pauses);
  return {
    words,
    addedMs: pauses.reduce((sum, pause) => sum + pause.ms, 0),
    beats: reelPhrases(timeDisplayTokens(fullText, words), archive ? ARCHIVE_BEAT_MAX_MS : REEL_BEAT_MS.max).map((phrase) => ({
      text: phrase.map((token) => token.text).join(' '),
      template_hint: null,
      emphasis_word: null,
    })),
    drop: drop === null ? null : { startMs: words[drop.afterWord]!.endMs, endMs: words[drop.afterWord + 1]!.startMs - CUT_LEAD_MS },
  };
}

/** How long a wall of letters stays after it lands: the hit, the settle, and time to read it. */
const HERO_HOLD_MS = 1_100;
/** It may land this much before its word, and the next picture may come this much after its own first word. */
const HERO_EARLY_MS = 350;
const HERO_LATE_MS = 500;

/**
 * Gives every huge word its time on screen.
 *
 * A line often ends on the word it is built round, and the cut came with the
 * next line: the letters were gone in a third of a second. They land a touch
 * early and the cut comes a touch late, which the ear forgives and the eye needs.
 */
export function holdHeroes(
  beats: { startMs: number; endMs: number }[],
  shots: { move: string; text: string; atMs: number | null }[],
): void {
  shots.forEach((shot, i) => {
    const beat = beats[i]!;
    if (shot.move !== 'set' || shot.text === '' || shot.atMs === null) return;
    const short = (): number => HERO_HOLD_MS - (beat.endMs - shot.atMs!);
    if (short() <= 0) return;
    shot.atMs -= Math.max(0, Math.min(HERO_EARLY_MS, short(), shot.atMs - beat.startMs - 200));
    const next = beats[i + 1];
    if (next === undefined) return;
    const room = Math.min(next.endMs - 900, (shots[i + 1]!.atMs ?? Infinity) - 150) - next.startMs;
    const late = Math.max(0, Math.min(HERO_LATE_MS, short(), room));
    beat.endMs += late;
    next.startMs += late;
  });
}

export async function reelSheet(options: {
  sheet: BeatSheet;
  images: readonly (BeatImage | null)[];
  drop: ReelTiming['drop'];
  topic: string;
  force: boolean;
}): Promise<{ sheet: BeatSheet; credits: BeatImage[] }> {
  const { sheet, drop } = options;
  const tokens = timeDisplayTokens(sheet.script.fullText, sheet.words);
  let cursor = 0;
  const beats = sheet.beats.map((beat, index) => {
    const count = beat.lines.reduce((sum, line) => sum + line.text.split(/\s+/).filter(Boolean).length, 0);
    const said = tokens.slice(cursor, cursor + count);
    cursor += count;
    return { beat, words: said, image: options.images[index] ?? null, startMs: beat.startMs, endMs: beat.endMs };
  });
  // Every cut falls just ahead of the word it cuts to.
  for (let i = 1; i < beats.length; i++) {
    const first = beats[i]!.words[0];
    if (first === undefined) continue;
    const at = drop !== null && first.startMs > drop.startMs && first.startMs <= drop.endMs + 200 ? drop.endMs : first.startMs - CUT_LEAD_MS;
    if (at <= beats[i - 1]!.startMs + 100 || at >= beats[i]!.endMs - 100) continue;
    beats[i]!.startMs = at;
    beats[i - 1]!.endMs = at;
  }

  const { shots, credits } = await (sheet.meta.mode === 'archive' ? directArchive : directReel)({
    topic: options.topic,
    seed: sheet.meta.seed,
    force: options.force,
    english: sheet.meta.language === 'en',
    beats: beats.map(({ startMs, endMs, words, image }) => ({ startMs, endMs, words: words.map(({ text, startMs: s, endMs: e }) => ({ text, startMs: s, endMs: e })), image })),
  });
  // A torn card stays up until it has come apart, unless the next shot's own moment is too close.
  shots.forEach((shot, i) => {
    const next = beats[i + 1];
    if (shot.move !== 'slab' || next === undefined) return;
    const room = Math.min(next.endMs - 700, (shots[i + 1]!.atMs ?? Infinity) - 120) - next.startMs;
    const hold = Math.max(0, Math.min(TEAR_HOLD_MS, room));
    beats[i]!.endMs += hold;
    next.startMs += hold;
  });
  if (sheet.meta.mode === 'archive') holdHeroes(beats, shots);
  return {
    credits,
    sheet: parseBeatSheet({
      ...sheet,
      reel: {
        drop: drop === null ? null : { ...drop, title: reelTitle(options.topic, tokens.map((token) => token.text)).slice(0, 80), label: readConnection()?.channelTitle?.slice(0, 80) ?? '' },
        turnMs: turnOf(beats),
      },
      beats: beats.map(({ beat, image, startMs, endMs }, index) => ({
        ...beat,
        startMs,
        endMs,
        background: { ...beat.background, image },
        shot: shots[index] ?? null,
      })),
    }),
  };
}
