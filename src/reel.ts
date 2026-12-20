import { z } from 'zod';

/**
 * The documentary reel, as data.
 *
 * A black-first, word-driven edit: something new about once a second, cut on
 * the words rather than on the music. Shared by the planner that picks a move
 * for each phrase, the renderer that draws it and the mix that puts a sound
 * under it, so the three cannot disagree about when a thing happens. Nothing
 * here touches Node or the browser.
 *
 *   photo     a black-and-white or duotone picture, pushing in
 *   cutout    its subject cut out on flat colour, with a paper edge
 *   evidence  a passage from a real article, the sentence highlighted
 *   map       a dark map, the country lit and pinned on its word
 *   stat      one giant number
 *   counter   a number ticking up to its value as it is said
 *   date      a date or a year decoding into place
 *   strike    a word set large, then crossed out
 *   type      the phrase itself, set large on paper or flat colour
 *   focus     the last line, coming into focus
 */
export const REEL_MOVES = ['photo', 'cutout', 'evidence', 'map', 'stat', 'counter', 'date', 'strike', 'type', 'focus'] as const;
export type ReelMove = (typeof REEL_MOVES)[number];
/**
 * The archive look's shots. It is cut by the phrase and captioned by the word
 * like the reel, so it shares the sheet; what is on screen is its own.
 *
 *   copy      a picture or clip run through a photocopier, one thing ringed in red
 *   clipping  its subject cut out of the photocopy and laid on paper
 *   set       a dark room with the subject standing in it and one huge word behind
 *   slab      a word on a black card over red, torn in two
 *   hang      the last line, its last word hung by itself
 */
export const ARCHIVE_MOVES = ['copy', 'clipping', 'set', 'slab', 'hang'] as const;
export type ArchiveMove = (typeof ARCHIVE_MOVES)[number];
/** The looks cut by the phrase, from a tightened reading, with their own sound. */
export const isReel = (mode: string): boolean => mode === 'documentary' || mode === 'archive';

/** How long a denied word is on its card before the card tears. */
export const TEAR_MS = 240;
/** How far a torn card may run into the next phrase: the word is usually the last one said. */
export const TEAR_HOLD_MS = 420;

export const REEL_TRANSITIONS = ['hard', 'slide', 'dissolve', 'pixel', 'glitch', 'blocks'] as const;
export type ReelTransition = (typeof REEL_TRANSITIONS)[number];

export const REEL = {
  black: '#07090c',
  white: '#f4efe6',
  ink: '#111111',
  paper: '#e9e7e1',
  red: '#ff3b2f',
  gold: '#f3c36a',
  lime: '#9acd32',
  teal: '#2f8f9d',
  ice: '#9fe8ff',
  highlighter: '#ffe14a',
} as const;

const ms = z.number().int().nonnegative();
const share = z.number().min(0).max(1);
const hex = z.string().regex(/^#[0-9a-f]{6}$/i);

export const reelWordSchema = z
  .object({
    text: z.string().min(1),
    startMs: ms,
    endMs: ms,
    /** A graphic already shows this word, so the caption leaves it out. */
    hidden: z.boolean(),
  })
  .strict();
export type ReelWord = z.infer<typeof reelWordSchema>;

export const reelLineSchema = z
  .object({ startMs: ms, words: z.array(reelWordSchema).min(1).max(8), accent: z.number().int().nonnegative().nullable() })
  .strict();
export type ReelLine = z.infer<typeof reelLineSchema>;

export const reelShotSchema = z
  .object({
    move: z.enum([...REEL_MOVES, ...ARCHIVE_MOVES]),
    accent: hex,
    /** Colour multiplied over the black and white, or null for plain. */
    tint: hex.nullable(),
    transition: z.enum(REEL_TRANSITIONS),
    captions: z.enum(['line', 'sticker', 'mono', 'none']),
    lines: z.array(reelLineSchema),
    /** When the shot's own event lands: the number, the pin, the stroke. */
    atMs: ms.nullable(),
    text: z.string().max(160),
    label: z.string().max(60),
    value: z.number().finite().nullable(),
    prefix: z.string().max(4),
    suffix: z.string().max(8),
    /** The subject on a transparent ground, under public/images. */
    cutout: z.object({ file: z.string().min(1), width: z.number().positive(), height: z.number().positive() }).strict().nullable(),
    /** The subject in the picture, for the crop and the corner brackets, in shares of its size. */
    subject: z
      .object({ width: z.number().positive(), height: z.number().positive(), left: share, top: share, right: share, bottom: share })
      .strict()
      .nullable(),
    hud: z.boolean(),
    /** Archive only: how bright the picture is on the whole, which is where the photocopier splits black from white. */
    level: share.optional(),
    places: z.array(z.object({ name: z.string().min(1), atMs: ms }).strict()).max(6),
    evidence: z
      .object({ title: z.string().min(1), before: z.string(), quote: z.string().min(1), after: z.string(), source: z.string().min(1) })
      .strict()
      .nullable(),
  })
  .strict();
export type ReelShot = z.infer<typeof reelShotSchema>;

/** What belongs to the whole reel rather than to one shot. */
export const reelSchema = z
  .object({
    /** The voice stops, a beat of silence, then the title on a stinger. */
    drop: z.object({ startMs: ms, endMs: ms, title: z.string().min(1).max(80), label: z.string().max(80) }).strict().nullable(),
    /** Where the music opens up. */
    turnMs: ms.nullable(),
  })
  .strict();
export type Reel = z.infer<typeof reelSchema>;

/** A phrase: long enough to read a picture, short enough that the next one is never far off. */
export const REEL_BEAT_MS = { min: 800, max: 2_300 } as const;
/** An archive shot holds longer: its words hang, swing and settle before the cut. */
export const ARCHIVE_BEAT_MAX_MS = 3_300;
/** After the last word: the hold, and the fade to black inside it. */
export const REEL_TAIL_MS = 1_000;
export const REEL_FADE_MS = 400;
/** The quiet between the hook's last word and the stinger. */
export const REEL_SILENCE_MS = 150;

/** A line of captions is two to five words, broken where the sentence breaks. */
const LINE_WORDS = 5;
const LINE_CHARS = 25;

const PLAIN = new Set(
  ('a an the and or but nor so yet if then than as at by for from in into of off on onto out over to up with without is are was were be been being am do does did has have had ' +
    'it its this that these those there here he she they them his her their our we us you your i me my who whom which what when where why how not no yes can could will would shall ' +
    'should may might must just very really also even only ever still about because while until after before again more most much many some any every each other another such same own ' +
    'too get gets got go goes going make makes made take takes took come comes came keep keeps thing things way one two like say says said know let lets put all both few ' +
    'per inside outside another nobody everybody everyone somebody someone anything nothing something stood moved changed helped sounds looked seemed became called')
    .split(' '),
);

export const bare = (word: string): string =>
  word.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/’/g, "'").replace(/[^\p{L}\p{N}']+/gu, '').replace(/^'|'s$|'$/g, '');

export const carriesMeaning = (word: string): boolean => {
  const key = bare(word);
  return key.length > 2 && !PLAIN.has(key) && !/n't$|'(re|ve|ll|d|m)$/.test(key);
};

/**
 * Lines of two to five words, with the one word in each that carries it.
 *
 * The word is the longest that means something, with a word the whole script
 * keeps coming back to put ahead of one it says once. A line of small words
 * gets no accent, which is better than an italic "because".
 */
export function reelLines(words: readonly ReelWord[], weight: ReadonlyMap<string, number>): ReelLine[] {
  const groups: ReelWord[][] = [];
  let current: ReelWord[] = [];
  for (const word of words) {
    const chars = current.reduce((sum, each) => sum + each.text.length + 1, 0) + word.text.length;
    if (current.length >= LINE_WORDS || (current.length > 0 && chars > LINE_CHARS)) {
      groups.push(current);
      current = [];
    }
    current.push(word);
    if (/[.!?;:,]$/.test(word.text) && current.length >= 2) {
      groups.push(current);
      current = [];
    }
  }
  if (current.length > 0) groups.push(current);
  // A word left alone at the end joins the line before it when there is room.
  const last = groups[groups.length - 1];
  const before = groups[groups.length - 2];
  if (last?.length === 1 && before !== undefined && before.length <= LINE_WORDS && !/[.!?]$/.test(before[before.length - 1]!.text)) {
    before.push(...last);
    groups.pop();
  }
  return groups.map((group) => {
    let accent: number | null = null;
    let best = 3;
    group.forEach((word, index) => {
      if (word.hidden || !carriesMeaning(word.text)) return;
      const key = bare(word.text);
      // The end of a phrase is where a reader leans: "crushed BUILDINGS".
      const stress = index === group.length - 1 || /[.,!?;:]$/.test(word.text) ? 2 : 0;
      const score = Math.min(key.length, 9) + Math.min(3, (weight.get(key) ?? 1) - 1) * 1.5 + stress;
      if (score > best) {
        best = score;
        accent = index;
      }
    });
    return { startMs: group[0]!.startMs, words: group, accent };
  });
}

/* ---------------------------------------------------------------- numbers -- */

const UNITS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13,
  fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19,
};
const TENS: Record<string, number> = { twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };
const SCALES: Record<string, number> = { hundred: 100, thousand: 1_000, million: 1e6, billion: 1e9, trillion: 1e12 };

export type SaidNumber = { value: number; from: number; to: number; prefix: string; suffix: string };

export const isYear = (text: string): boolean => /^(1[0-9]|20)\d\d$/.test(text);

/**
 * The first quantity in a phrase, in digits or in words.
 *
 * "One" on its own is nearly always a pronoun, and a year is a date, so
 * neither counts. A big scale stays a letter: "4.2 million" is 4.2M, which
 * fits a phone and reads faster than seven digits.
 */
export function numberIn(words: readonly string[]): SaidNumber | null {
  const ended = (at: number): boolean => /[.,!?;:]$/.test(words[at] ?? '');
  for (let i = 0; i < words.length; i++) {
    const raw = words[i]!;
    let value: number;
    let to = i;
    let prefix = '';
    let suffix = '';
    const digits = /^([$£€])?(\d[\d,]*(?:\.\d+)?)(%|[kmb]|°[cf]?)?[.,!?;:]*$/i.exec(raw.replace(/^["'(]+/, ''));
    if (digits !== null) {
      value = Number(digits[2]!.replace(/,/g, ''));
      prefix = digits[1] ?? '';
      suffix = (digits[3] ?? '').toUpperCase();
      if (prefix === '' && suffix === '' && isYear(digits[2]!.replace(/,$/, ''))) continue;
    } else {
      // "ninety-five" arrives as one word, "ninety five" as two.
      const parts = raw.toLowerCase().replace(/[^a-z-]/g, '').split('-').filter((part) => part !== '');
      const head = TENS[parts[0] ?? ''] ?? UNITS[parts[0] ?? ''];
      if (head === undefined || bare(raw) === 'one' || parts.length > 2) continue;
      const tens = TENS[parts[0]!] !== undefined;
      if (parts.length === 2 && (!tens || UNITS[parts[1]!] === undefined)) continue;
      value = head + (parts.length === 2 ? UNITS[parts[1]!]! : 0);
      const next = UNITS[bare(words[i + 1] ?? '')];
      if (parts.length === 1 && tens && !ended(i) && next !== undefined && next < 10) {
        value += next;
        to = i + 1;
      }
    }
    if (!ended(to)) {
      const scale = bare(words[to + 1] ?? '');
      if (SCALES[scale] !== undefined) {
        to++;
        if (SCALES[scale]! <= 1000) value *= SCALES[scale]!;
        else suffix = scale[0]!.toUpperCase();
      }
    }
    if (!ended(to)) {
      const unit = bare(words[to + 1] ?? '');
      if (unit === 'percent' || unit === 'degrees') {
        suffix = unit === 'percent' ? '%' : '°';
        to++;
      }
    }
    return { value, from: i, to, prefix, suffix };
  }
  return null;
}

const MONTHS = /^(january|february|march|april|may|june|july|august|september|october|november|december)$/;

/** Whether two words belong to one date or one quantity, so no cut may fall between them. */
export function inseparable(before: string, after: string): boolean {
  const a = bare(before);
  const b = bare(after);
  const day = /^\d{1,2}(st|nd|rd|th)?$/;
  if (MONTHS.test(a) && (day.test(b) || isYear(b))) return true;
  if (day.test(a) && (MONTHS.test(b) || (isYear(b) && before.endsWith(',')))) return true;
  if (/[.,!?;:]$/.test(before)) return false;
  return SCALES[b] !== undefined || /^[$£€]?\d/.test(before) || TENS[a] !== undefined || SCALES[a] !== undefined || (UNITS[a] !== undefined && a !== 'one');
}

/** "October 12, 2026", "March 1983", "In 1969": what it says, and which words say it. */
export function dateIn(words: readonly string[]): { text: string; from: number; to: number } | null {
  const day = (word: string | undefined): boolean => /^\d{1,2}(st|nd|rd|th)?$/.test(bare(word ?? ''));
  for (let i = 0; i < words.length; i++) {
    const key = bare(words[i]!);
    if (MONTHS.test(key) && /^[A-Z]/.test(words[i]!)) {
      const from = day(words[i - 1]) ? i - 1 : i;
      let to = i;
      if (from === i && day(words[to + 1])) to++;
      if (isYear(bare(words[to + 1] ?? ''))) to++;
      // "May" and "March" are ordinary words until a number stands beside them.
      if (from === to) continue;
      return { text: words.slice(from, to + 1).join(' ').replace(/[.,!?;:]/g, '').toUpperCase(), from, to };
    }
    if (isYear(key) && !/^[$£€]/.test(words[i]!)) return { text: key, from: i, to: i };
  }
  return null;
}

/** "Not a brain", "no bombs": the word a negation is about, when it ends the phrase. */
export function deniedIn(words: readonly string[]): number | null {
  for (let i = 0; i < words.length - 1; i++) {
    if (!/^(not|no|never)$/.test(bare(words[i]!))) continue;
    let at = i + 1;
    while (at < words.length && /^(a|an|the|your|their|about|for)$/.test(bare(words[at]!))) at++;
    const word = words[at];
    if (word === undefined || !carriesMeaning(word) || bare(word).length > 12) continue;
    if (at === words.length - 1 || /[.,!?;:]$/.test(word)) return at;
  }
  return null;
}

/* ------------------------------------------------------------------ places -- */

/** Other names for a country, as Natural Earth spells it. */
export const COUNTRY_ALIASES: Readonly<Record<string, string>> = {
  'united states': 'United States of America', america: 'United States of America', usa: 'United States of America',
  uk: 'United Kingdom', britain: 'United Kingdom', 'great britain': 'United Kingdom', england: 'United Kingdom',
  scotland: 'United Kingdom', wales: 'United Kingdom', 'soviet union': 'Russia', ussr: 'Russia', 'czech republic': 'Czechia',
  holland: 'Netherlands', burma: 'Myanmar', persia: 'Iran', 'ivory coast': "Côte d'Ivoire",
};
/** Names that are more often a person or a bird. */
const NOT_A_PLACE = new Set(['jordan', 'chad', 'georgia', 'turkey', 'guinea', 'niger', 'mali', 'togo']);

/** The countries a phrase names, each with the words that name it. `known` maps a lowercase name to its spelling. */
export function countriesIn(words: readonly string[], known: ReadonlyMap<string, string>): { name: string; said: string; from: number; to: number }[] {
  const found: { name: string; said: string; from: number; to: number }[] = [];
  for (let i = 0; i < words.length; i++) {
    if (!/^["'(]?\p{Lu}/u.test(words[i]!)) continue;
    for (const span of [3, 2, 1]) {
      if (i + span > words.length) continue;
      const said = words.slice(i, i + span).join(' ').replace(/['’]s\b/g, '').replace(/[^\p{L}' -]/gu, '').trim();
      const key = said.toLowerCase();
      const name = COUNTRY_ALIASES[key] ?? known.get(key);
      if (name === undefined || NOT_A_PLACE.has(key)) continue;
      if (!found.some((each) => each.name === name)) found.push({ name, said, from: i, to: i + span - 1 });
      i += span - 1;
      break;
    }
  }
  return found;
}

/** The captions as a subtitle file. */
export function reelSrt(lines: readonly ReelLine[], untilMs: number): string {
  const part = (n: number, size = 2): string => String(n).padStart(size, '0');
  const stamp = (at: number): string => {
    const t = Math.max(0, Math.round(at));
    return `${part(Math.floor(t / 3_600_000))}:${part(Math.floor(t / 60_000) % 60)}:${part(Math.floor(t / 1000) % 60)},${part(t % 1000, 3)}`;
  };
  return lines
    .map((line, index) => {
      const end = Math.min(lines[index + 1]?.startMs ?? untilMs, (line.words.at(-1)?.endMs ?? line.startMs) + 400);
      return `${index + 1}\n${stamp(line.startMs)} --> ${stamp(Math.max(end, line.startMs + 200))}\n${line.words.map((word) => word.text).join(' ')}\n`;
    })
    .join('\n');
}
