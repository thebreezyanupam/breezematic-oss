import { env } from './config.js';
import { log } from './log.js';

/**
 * Asking the free archives at a pace they allow.
 *
 * Wikimedia gives an app that says nobody to contact ten questions a minute,
 * across all its sites, and twenty times that to one with an address in its
 * name. CONTACT_URL is that address. It is left empty until somebody fills it
 * in, because it is sent to every archive with every request.
 */

const TIMEOUT_MS = 20_000;
/** A minute's window, and a little for the two clocks not agreeing. */
const LONGEST_WAIT_MS = 70_000;
const WINDOW_MS = 61_000;
const PER_WINDOW = 10;

export const userAgent = (): string => `BreezeMatic/0.1 (local video tool; ${env.CONTACT_URL ?? 'https://github.com/'})`;

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** Wikipedia, Commons and Wikidata count as one. */
const houseOf = (host: string): string => (/(wikimedia|wikipedia|wikidata)\.org$/.test(host) ? 'wikimedia' : host);
const GAP_MS: Record<string, number> = { wikimedia: 250, 'api.openverse.org': 400 };

type House = { turn: Promise<unknown>; asked: number[]; limited: boolean; closedUntil: number };
const houses = new Map<string, House>();

/**
 * Commons' search has its own bad hours, when it answers everything with an
 * apology, and every apology uses up one of the ten. After two in a row the
 * search is left alone for a few minutes and the other sources carry on.
 */
const SEARCH_REST_MS = 4 * 60_000;
const isSearch = (url: string): boolean => /commons\.wikimedia\.org.*(generator|list)=search/.test(url);
let apologies = 0;
let searchClosedUntil = 0;

/** How long until another question fits in the minute, once a limit is known to apply. */
export function waitFor(asked: readonly number[], now: number): number {
  const recent = asked.filter((at) => now - at < WINDOW_MS);
  return recent.length < PER_WINDOW ? 0 : recent[recent.length - PER_WINDOW]! + WINDOW_MS - now;
}

/** One question at a time to each archive. Throws when it will not answer. */
export async function askJson<T>(url: string): Promise<T> {
  const name = houseOf(new URL(url).host);
  const house = houses.get(name) ?? { turn: Promise.resolve(), asked: [], limited: false, closedUntil: 0 };
  houses.set(name, house);
  const turn = house.turn.then(async (): Promise<T> => {
    for (let attempt = 0; ; attempt++) {
      if (house.closedUntil > Date.now()) throw new Error(`${name} has asked for a rest`);
      if (isSearch(url) && searchClosedUntil > Date.now()) throw new Error(`${name}'s search is too busy`);
      if (house.limited) await sleep(waitFor(house.asked, Date.now()));
      house.asked = [...house.asked.slice(-PER_WINDOW), Date.now()];
      const response = await fetch(url, { headers: { 'User-Agent': userAgent(), Accept: 'application/json' }, signal: AbortSignal.timeout(TIMEOUT_MS) });
      await sleep(GAP_MS[name] ?? 120);
      const limited = response.status === 429 || response.status === 503;
      if (response.ok) {
        const body = (await response.json()) as T;
        // Wikimedia says it is too busy with a 200 and an apology where the answer goes.
        const code = (body as { error?: { code?: string } } | null)?.error?.code;
        if (code === undefined) {
          if (isSearch(url)) apologies = 0;
          return body;
        }
        const busy = /busy|ratelimited|maxlag/.test(code);
        if (!busy) throw new Error(`${name} said ${code}`);
        if (isSearch(url) && ++apologies >= 2) {
          apologies = 0;
          searchClosedUntil = Date.now() + SEARCH_REST_MS;
          log.info("pictures: Wikimedia's search is too busy just now; using the other archives");
        }
        if (attempt === 3) throw new Error(`${name} is too busy`);
        await sleep(4_000);
        continue;
      }
      if (!limited || attempt === 3) throw new Error(`${name} responded ${response.status}`);
      const wait = (Number.parseFloat(response.headers.get('retry-after') ?? '') || 5 * (attempt + 1)) * 1000;
      if (wait > LONGEST_WAIT_MS) {
        house.closedUntil = Date.now() + wait;
        throw new Error(`${name} has asked for a rest`);
      }
      if (name === 'wikimedia' && !house.limited) log.info('pictures: Wikimedia is limiting how fast it can be asked, so this takes a minute or two');
      house.limited = true;
      await sleep(wait + 500);
    }
  });
  house.turn = turn.catch(() => null);
  return await turn;
}
