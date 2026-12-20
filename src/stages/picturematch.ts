import { cache } from '../cache.js';
import { log } from '../log.js';
import { reportProgress } from '../progress.js';
import { CLIP_MODEL, clip, similarity } from '../providers/clip.js';
import type { CommonsImage } from './images.js';

/**
 * Pictures that show what the script is about, with no key and no cost.
 *
 * Two questions, kept apart. What is this video about: the phrases it uses
 * that have an encyclopedia article of their own ("visual agnosia", "octopus"),
 * which finds candidates even when the title is a metaphor. And does this
 * picture show it: answered by looking at the picture, never by its file name.
 * A beat with no good match repeats a good picture of the subject rather than
 * taking a stranger.
 */

export type Candidate = CommonsImage & {
  thumb?: string;
  /** Where the full picture is, when it is not the thumbnail's own address at a larger size. */
  full?: string;
  /** Width over height. */
  aspect?: number;
  /** A film rather than a photograph: where it is, and the second the thumbnail came from. */
  clip?: { url: string; durationSec: number; height: number; atSec: number };
};
export type Ranked = {
  image: Candidate;
  /** How well it shows what the video is about. */
  subject: number;
  /** How well it goes with each line. */
  beats: number[];
  /** Lines that name a thing this is a clear picture of, though the video is about something else. */
  mentions?: boolean[];
};

const MATCH_VERSION = 1;
const MAIN_SUBJECTS = 4;
const MAX_SUBJECTS = 10;
/** A thing one line mentions has to match its picture better than the subject does. */
const MENTION_FLOOR = 0.262;
const MAX_CANDIDATES = 130;
const MAX_USES = 2;

/** Cosine similarity under which a picture is not of the subject. Measured, see tests. */
export const SUBJECT_FLOOR = 0.235;

const COMMON = new Set(
  ('the a an and or but nor so yet of to in on at by for from with without into onto over under up down out off about as ' +
    'than then that this these those there here it its he she they them his her their him we us our you your i me my mine ' +
    'is are was were be been being am do does did done doing have has had having can could will would shall should may might must ' +
    'not no yes why how what when where who whom whose which while because if else though although until since every each any all ' +
    'some most more less least many much few lot lots one two three four five six seven eight nine ten first second third last next ' +
    'another other others same such own very really just only even still also too again ever never always often sometimes almost ' +
    'actually instead rather quite maybe perhaps however turns turned turn get gets got make makes made take takes took give gives ' +
    'go goes went come comes came know knows knew think thinks say says said tell call calls called show shows let lets need needs ' +
    'want wants use uses used using work works worked working keep keeps kept put find finds found look looks looking see sees seen ' +
    'seeing thing things something anything nothing everything someone anyone everyone people person man men woman women way ways ' +
    'time times day days year years new old big bigger biggest small smaller good better best bad worse worst great little long short ' +
    'high low different strange fascinating familiar extra enough fast slow hard easy around through between after before during ' +
    'against across away back part parts kind named like likes forgot remember remembers around two-thirds half whole ' +
    'matter matters nobody somebody everybody themselves itself himself herself yourself ourselves eleven twelve thirteen fifteen ' +
    'sixteen eighteen nineteen twenty thirty forty fifty sixty seventy eighty ninety hundred thousand million billion today tonight ' +
    'problem reason reminder sense making immediately perfectly understand understanding recognize recognizing receiving').split(' '),
);

/** "octopuses" and "octopus" are one subject. */
export function singular(word: string): string {
  if (word.length < 4 || /(ss|us|is)$/.test(word)) return word;
  if (/ies$/.test(word) && word.length > 4) return `${word.slice(0, -3)}y`;
  // glasses and octopuses lose two letters; horses, noses and lighthouses only one.
  if (/(sses|xes|zzes|ches|shes|[^aeo]uses)$/.test(word)) return word.slice(0, -2);
  return word.endsWith('s') ? word.slice(0, -1) : word;
}

export type Phrase = { text: string; score: number };

/**
 * Phrases that could be subjects, best first.
 *
 * A title word the script also says counts extra, and the first of those most:
 * "an octopus has three hearts" is about the octopus. One the script never
 * says is probably a figure of speech, and counts for little.
 */
export function phrasesFrom(topic: string, script: string): Phrase[] {
  const scores = new Map<string, number>();
  const read = (text: string, weight: number, into = scores): void => {
    for (const clause of text.toLowerCase().split(/[.,;:!?()"“”\n—–]+/)) {
      const words = clause.split(/[^\p{L}\p{N}'-]+/u).map((w) => w.replace(/['’]s$/, '')).filter(Boolean);
      const usable = (w: string | undefined): w is string => w !== undefined && w.length > 2 && !COMMON.has(w) && !/\d|'/.test(w);
      words.forEach((word, i) => {
        if (!usable(word)) return;
        const one = singular(word);
        into.set(one, (into.get(one) ?? 0) + weight);
        const next = words[i + 1];
        // A two-word phrase that has its own article is nearly always the point.
        if (usable(next)) {
          const two = `${word} ${singular(next)}`;
          into.set(two, (into.get(two) ?? 0) + weight * 2.5);
        }
      });
    }
  };
  read(script, 1);
  const titled = new Map<string, number>();
  read(topic, 1, titled);
  let lead = 4;
  for (const [phrase, count] of titled) {
    const said = scores.get(phrase);
    scores.set(phrase, said === undefined ? count * 0.5 : said + count * 2 + lead);
    if (said !== undefined && !phrase.includes(' ')) lead = 0;
  }
  return [...scores].map(([text, score]) => ({ text, score })).sort((a, b) => b.score - a.score || (a.text < b.text ? -1 : 1));
}

const TEXT_KINDS = ['a page of printed text', 'a poster with large words on it', 'a logo', 'a chart or a diagram with labels', 'a map', 'a screenshot of a website', 'a newspaper cartoon', 'a book cover'];
const PICTURE_KINDS = ['a photograph', 'a close-up photograph', 'a detailed illustration', 'a painting', 'a photograph of a person', 'a photograph of a place', 'a photograph of an object', 'a microscope photograph'];

/**
 * Which picture goes with which beat, given how well each matches.
 *
 * Highest score wins, a picture is used twice at most and never twice running.
 * Exported apart from the model so the rule can be tested without it.
 */
export function assign(ranked: readonly Ranked[], beats: number): (number | null)[] {
  const uses = ranked.map(() => 0);
  let previous = -1;
  return Array.from({ length: beats }, (_, beat) => {
    let best = -1;
    let bestScore = -Infinity;
    ranked.forEach((entry, i) => {
      const mentioned = entry.mentions?.[beat] === true;
      if ((entry.subject < SUBJECT_FLOOR && !mentioned) || uses[i]! >= MAX_USES || i === previous) return;
      const score = Math.max(entry.subject, mentioned ? MENTION_FLOOR + 0.03 : 0) + (entry.beats[beat] ?? 0) - uses[i]! * 0.05;
      if (score > bestScore) {
        best = i;
        bestScore = score;
      }
    });
    if (best < 0) return null;
    uses[best]!++;
    previous = best;
    return best;
  });
}

/**
 * What a video named after a real event is about.
 *
 * The event's own article settles what its words mean: the tank in the Great
 * Molasses Flood held molasses, and is not the kind with a gun. So only things
 * that article links to count as subjects, and the event itself comes first.
 */
export function subjectsOf(titles: readonly (string | null)[], event: { title: string; links: readonly string[] } | null): (string | null)[] {
  if (event === null) return [...titles];
  const known = new Set([event.title, ...event.links]);
  return [event.title, ...titles.map((title) => (title !== null && known.has(title) ? title : null))];
}

/** How a picture looks to the local model. Worked out once for each picture, ever. */
export async function vectorOf(url: string, fetchIt: () => Promise<Buffer>): Promise<number[]> {
  const { value } = await cache.json<number[]>('picture-vector', { v: MATCH_VERSION, model: CLIP_MODEL, url }, async () =>
    (await (await clip()).image(await fetchIt())).map((n) => Math.round(n * 1e5) / 1e5),
  );
  return value;
}

export async function matchPictures(options: {
  topic: string;
  script: string;
  beatTexts: readonly string[];
  /** The article each phrase is the title of, or null. */
  articlesFor: (phrases: readonly string[]) => Promise<(string | null)[]>;
  /** The article the whole title names, with what it links to, when there is one. */
  eventFor: (topic: string) => Promise<{ title: string; links: string[] } | null>;
  /** Openly licensed pictures on an article, then from a search on its name. */
  picturesFor: (title: string) => Promise<Candidate[]>;
  /** What the other archives have on a subject. Asked about the main one only. */
  moreFor?: (title: string) => Promise<Candidate[]>;
  vector: (image: Candidate) => Promise<number[]>;
}): Promise<Ranked[]> {
  const phrases = phrasesFrom(options.topic, options.script).slice(0, 50).map((p) => p.text);
  const event = await options.eventFor(options.topic);
  const [, ...titles] = event === null ? [null, ...(await options.articlesFor(phrases))] : subjectsOf(await options.articlesFor(phrases), event);
  const subjects = [...new Set([event?.title ?? null, ...titles].filter((t): t is string => t !== null))].slice(0, MAIN_SUBJECTS);
  if (subjects.length === 0) return [];
  log.info(`pictures: this is about ${subjects.join(', ')}`);

  // A line that names none of those gets the thing it does name: "show him a key".
  const mentioned = options.beatTexts.map((text) => {
    const own = new Set(phrasesFrom('', text).map((p) => p.text));
    const named = phrases.flatMap((phrase, i) => (own.has(phrase) && titles[i] != null ? [titles[i]!] : []));
    if (named.length === 0 || named.some((title) => subjects.includes(title))) return null;
    return named[0]!;
  });
  for (const title of mentioned) {
    if (title !== null && !subjects.includes(title) && subjects.length < MAX_SUBJECTS) subjects.push(title);
  }

  const pool = new Map<string, Candidate>();
  const lists = [];
  const more = options.moreFor?.(subjects[0]!) ?? Promise.resolve([]);
  for (const subject of subjects) {
    // One question an archive had no time for is not a reason to give up on the rest.
    lists.push(await options.picturesFor(subject).catch((error: unknown) => {
      log.debug(`pictures: nothing for ${subject} (${(error as Error).message})`);
      return [];
    }));
    reportProgress((0.6 * lists.length) / subjects.length);
  }
  lists.push(await more);
  // Dealt a few from each in turn, so the first article cannot crowd out the rest.
  for (let at = 0; pool.size < MAX_CANDIDATES && lists.some((list) => at < list.length); at += 1) {
    lists.forEach((list, i) => {
      // The main subject gets three places for every one the others get.
      const take = i === 0 || i === subjects.length ? list.slice(at * 3, at * 3 + 3) : list.slice(at, at + 1);
      for (const image of take) if (image.thumb !== undefined && pool.size < MAX_CANDIDATES) pool.set(image.title, image);
    });
  }

  const model = await clip();
  const kinds = await model.text([...PICTURE_KINDS, ...TEXT_KINDS]);
  const about = await model.text(subjects.map((s) => `a photo of ${s.toLowerCase()}`));
  const lines = await model.text(options.beatTexts.map((text) => `a photo of ${subjects[0]!.toLowerCase()}: ${text}`));

  const ranked: Ranked[] = [];
  let looked = 0;
  const queue = [...pool.values()];
  const worker = async (): Promise<void> => {
    for (let image = queue.shift(); image !== undefined; image = queue.shift()) {
      try {
        const vector = await options.vector(image);
        looked++;
        reportProgress(0.6 + (0.3 * looked) / pool.size);
        const scores = kinds.map((kind) => similarity(vector, kind));
        const picture = Math.max(...scores.slice(0, PICTURE_KINDS.length));
        const text = Math.max(...scores.slice(PICTURE_KINDS.length));
        // Mostly words: a poster, a page, a chart. Never a picture of the subject.
        if (text > picture + 0.005) continue;
        // Some words: a labelled diagram is only worth using when nothing cleaner is there.
        const wordy = Math.max(0, text - picture + 0.02);
        // The main subject counts in full; the others only when they match clearly better.
        const subject = Math.max(...about.slice(0, MAIN_SUBJECTS).map((a, i) => similarity(vector, a) - (i === 0 ? 0 : 0.015))) - wordy;
        const mentions = mentioned.map((title) => {
          const at = title === null ? -1 : subjects.indexOf(title);
          return at >= 0 && similarity(vector, about[at]!) - wordy >= MENTION_FLOOR;
        });
        ranked.push({ image, subject, beats: lines.map((line) => similarity(vector, line)), mentions });
      } catch (error) {
        log.debug(`pictures: could not check ${image.title} (${(error as Error).message})`);
      }
    }
  };
  await Promise.all([worker(), worker(), worker(), worker()]);
  ranked.sort((a, b) => b.subject - a.subject || (a.image.title < b.image.title ? -1 : 1));
  const good = ranked.filter((entry) => entry.subject >= SUBJECT_FLOOR).length;
  log.info(`pictures: looked at ${looked}, kept ${good} that show the subject`);
  return ranked;
}
