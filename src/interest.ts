/**
 * How many people are interested in something now.
 *
 * Counted as people opening its English Wikipedia article, day by day. It is
 * free, it is a real count, and it moves when something is in the air. It is
 * interest in the subject, not views of videos about it, and the page says so.
 */
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { MODELS, dirs } from './config.js';
import { log } from './log.js';
import { askJson } from './polite.js';
import { generate, toInt32Seed } from './providers/model.js';

/** `week`: readers in the last seven counted days. `usual`: a normal week over the two months before. */
export type Interest = { week: number; usual: number; days: number[] };
export type NowIdea = { topic: string; hook: string; article: string; reason: string; category: string };

const FILE = () => path.join(dirs.cache, 'topics.json');
const FRESH_MS = 12 * 60 * 60_000;
const DAY_MS = 24 * 60 * 60_000;

const storeSchema = z.object({
  readers: z.record(z.string(), z.object({ at: z.number(), days: z.array(z.number()) })).default({}),
  now: z.object({ day: z.string(), ideas: z.array(z.object({ topic: z.string(), hook: z.string(), article: z.string(), reason: z.string(), category: z.string() })) }).nullable().default(null),
});
type Store = z.infer<typeof storeSchema>;

function read(): Store {
  try {
    return storeSchema.parse(JSON.parse(fs.readFileSync(FILE(), 'utf8')));
  } catch {
    return { readers: {}, now: null };
  }
}
function keep(change: (store: Store) => void): void {
  const store = read();
  change(store);
  try {
    fs.mkdirSync(path.dirname(FILE()), { recursive: true });
    fs.writeFileSync(FILE(), JSON.stringify(store));
  } catch (error) {
    log.debug(`topics: could not be kept (${(error as Error).message})`);
  }
}

/** Null when there is too little to say anything about. */
export function measure(days: readonly number[]): Interest | null {
  if (days.length < 21) return null;
  const sum = (list: readonly number[]): number => list.reduce((total, each) => total + each, 0);
  const before = days.slice(0, -7);
  const week = sum(days.slice(-7));
  return week === 0 ? null : { week, usual: Math.round(sum(before) / before.length * 7), days: days.slice(-30) };
}

/** Many readers count, and so does having more than usual. */
export function strength(interest: Interest | null): number {
  if (interest === null) return 0;
  return Math.log10(interest.week + 1) + 1.3 * Math.max(-1, Math.min(2, Math.log2(interest.week / Math.max(1, interest.usual))));
}

type Views = {
  continue?: Record<string, string>;
  query?: {
    normalized?: { from: string; to: string }[];
    redirects?: { from: string; to: string }[];
    pages?: Record<string, { title: string; missing?: string; pageviews?: Record<string, number | null> }>;
  };
};

/**
 * Readers of each article. With `quiet` nothing is asked and only what is
 * already known comes back: a video being made needs those few questions more.
 */
export async function interestIn(articles: readonly string[], { quiet = false } = {}): Promise<Map<string, Interest | null>> {
  const known = read().readers;
  const wanted = [...new Set(articles.filter((each) => each !== '' && !each.includes('|')))];
  const stale = wanted.filter((each) => Date.now() - (known[each]?.at ?? 0) > FRESH_MS);
  const found: Store['readers'] = {};
  try {
    for (let from = 0; !quiet && from < stale.length; from += 50) {
      const batch = stale.slice(from, from + 50);
      const days = new Map<string, number[]>();
      const alias = new Map<string, string>();
      let next: Record<string, string> = {};
      // It answers for a few at a time and says where to carry on.
      for (let turn = 0; turn < 8; turn++) {
        const query = new URLSearchParams({ action: 'query', format: 'json', redirects: '1', prop: 'pageviews', pvipdays: '60', titles: batch.join('|'), ...next });
        const answer = await askJson<Views>(`https://en.wikipedia.org/w/api.php?${query.toString()}`);
        for (const { from: old, to } of [...(answer.query?.normalized ?? []), ...(answer.query?.redirects ?? [])]) alias.set(old, to);
        for (const page of Object.values(answer.query?.pages ?? {})) {
          if (page.pageviews === undefined) continue;
          // The newest day or two are not counted yet.
          const counts = Object.entries(page.pageviews).sort(([a], [b]) => a.localeCompare(b)).map(([, views]) => views);
          while (counts.length > 0 && counts.at(-1) === null) counts.pop();
          days.set(page.title, counts.map((each) => each ?? 0));
        }
        if (answer.continue === undefined) break;
        next = answer.continue;
      }
      for (const title of batch) {
        const once = alias.get(title) ?? title;
        found[title] = { at: Date.now(), days: days.get(alias.get(once) ?? once) ?? [] };
      }
    }
  } catch (error) {
    log.warn(`topics: the reader counts are not to be had just now (${(error as Error).message})`);
  }
  if (Object.keys(found).length > 0) keep((store) => { store.readers = { ...store.readers, ...found }; });
  return new Map(wanted.map((each) => [each, measure((found[each] ?? known[each])?.days ?? [])]));
}

/* ------------------------------------------------------------- popular now */

type Page = { titles?: { normalized?: string }; description?: string; extract?: string };
type Feed = { mostread?: { articles?: (Page & { views: number })[] } };
type Anniversary = { selected?: { text: string; year: number; pages?: Page[] }[] };
type Lead = { article: string; about: string; reason: string };

const two = (value: number): string => String(value).padStart(2, '0');

/** What people are reading about, and what happened on this and the next days. */
async function leads(now: Date): Promise<Lead[]> {
  const out: Lead[] = [];
  const told = (page: Page): string => `${page.description ?? ''}. ${(page.extract ?? '').slice(0, 420)}`;
  const day = `${now.getUTCFullYear()}/${two(now.getUTCMonth() + 1)}/${two(now.getUTCDate())}`;
  const feed = await askJson<Feed>(`https://api.wikimedia.org/feed/v1/wikipedia/en/featured/${day}`);
  for (const page of (feed.mostread?.articles ?? []).slice(0, 50)) {
    if (page.titles?.normalized !== undefined) out.push({ article: page.titles.normalized, about: told(page), reason: 'Among the most read on Wikipedia' });
  }
  for (let ahead = 0; ahead < 4; ahead++) {
    const date = new Date(now.getTime() + ahead * DAY_MS);
    const { selected = [] } = await askJson<Anniversary>(`https://api.wikimedia.org/feed/v1/wikipedia/en/onthisday/selected/${two(date.getUTCMonth() + 1)}/${two(date.getUTCDate())}`);
    const when = date.toLocaleDateString('en-US', { month: 'long', day: 'numeric', timeZone: 'UTC' });
    for (const { text, year, pages = [] } of selected) {
      const page = pages[0];
      if (page?.titles?.normalized !== undefined) out.push({ article: page.titles.normalized, about: `${year}: ${text} ${told(page)}`, reason: `${date.getUTCFullYear() - year} years ago on ${when}` });
    }
  }
  return out;
}

const picksSchema = z.object({ picks: z.array(z.object({ id: z.number().int(), subject: z.string().catch(''), topic: z.string().min(3).max(140), hook: z.string().min(3).max(400) })) });

/**
 * A few ideas that are in the air today. Worked out once a day: the list is
 * Wikipedia's, the choosing and the first lines are the AI's, from that text alone.
 */
export async function popularNow({ quiet = false, subjects = [] as readonly string[], examples = '' } = {}): Promise<NowIdea[]> {
  const now = new Date();
  const day = now.toISOString().slice(0, 10);
  const last = read().now;
  if (last?.day === day) return last.ideas;
  if (quiet) return [];
  const found = await leads(now);
  if (found.length === 0) return [];
  const response = await generate({
    model: MODELS.llm.script,
    systemInstruction: 'You choose subjects for 30-50 second explainer videos that strangers watch to the end. You return JSON and nothing else.',
    prompt: `These are in the air today: what many people are reading about, and anniversaries coming up.

${found.map((each, id) => `${id}. ${each.article} (${each.reason}): ${each.about}`).join('\n')}

Choose the best 6, at most 8, for a channel that explains the hidden reason behind disasters, accidents, science, nature, history and unsolved cases. Put the strongest first. Choose fewer when fewer fit.

Leave out: films, series, games, music, sport, celebrities, politics, elections, wars going on now, crimes or deaths of the last five years, anybody accused and not convicted, lists, and anything where there is no surprising how or why.

For each:
- id: its number.
- subject: one of ${subjects.join(', ')}.
- topic: the title, three to nine plain words, no full stop. It says what happened or asks why.
- hook: the first sentence spoken, under 22 words, plain and exact. It makes a stranger need to know how or why. It does not repeat the title or sum the event up.
No "tragic", "sudden", "massive", "deadly", "largest" or "history" in either. They should sound like these:
${examples}
Use only what the text above says. Add no number, name or cause that is not in it.`,
    temperature: 0.6,
    seed: toInt32Seed(Date.now()),
    maxOutputTokens: 4096,
    responseSchema: {
      type: 'object',
      properties: { picks: { type: 'array', items: { type: 'object', properties: { id: { type: 'integer' }, subject: { type: 'string' }, topic: { type: 'string' }, hook: { type: 'string' } }, required: ['id', 'subject', 'topic', 'hook'] } } },
      required: ['picks'],
    },
    purpose: "Choosing from today's popular topics",
  });
  const ideas: NowIdea[] = [];
  for (const { id, subject, topic, hook } of picksSchema.parse(JSON.parse(response.text)).picks) {
    const lead = found[id];
    if (lead === undefined || ideas.some((each) => each.article === lead.article)) continue;
    ideas.push({ topic: topic.trim().replace(/\.$/, ''), hook: hook.trim(), article: lead.article, reason: lead.reason, category: subjects.includes(subject) ? subject : 'any' });
  }
  keep((store) => { store.now = { day, ideas }; });
  return ideas;
}
