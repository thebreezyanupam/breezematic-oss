import { log } from '../log.js';
import { askJson } from '../polite.js';
import type { Candidate } from './picturematch.js';

/**
 * The free archives, each asked in its own way and answering in one shape.
 *
 * Wikimedia Commons for photographs and clips, the Internet Archive's
 * Prelinger and FedFlix films for old footage, NASA, the Metropolitan
 * Museum's open collection, and Openverse for the rest of the web. None needs
 * a key. Only public domain and plain attribution come through, because
 * anything else would put conditions on the finished video.
 *
 * An archive that is down, or has had enough of us, is an archive with
 * nothing in it: the others still answer.
 */

const COMMONS = 'https://commons.wikimedia.org/w/api.php';

const plain = (html: string): string => html.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();

async function ask<T>(url: string, options = {}): Promise<T | null> {
  return await askJson<T>(url, options).catch((error: unknown) => {
    log.debug(`pictures: ${new URL(url).host} did not answer (${(error as Error).message})`);
    return null;
  });
}

const OPEN = /^(cc0|public domain|pdm|cc by [0-9.]+)/i;
/** Files that are writing about a subject rather than a picture of it. */
const NOT_A_PICTURE = /\b(logo|wordmark|icon|emblem|seal of|flag of|coat of arms|diagram|chart|graph|map of|locator|screenshot|presentation|lecture|interview|webinar|talk|tutorial|podcast|conference|pronunciation)\b|\.(svg|gif|pdf|djvu)$/i;

type CommonsPage = {
  title?: string;
  index?: number;
  videoinfo?: {
    url?: string; descriptionurl?: string; thumburl?: string; width?: number; height?: number; duration?: number;
    extmetadata?: Record<string, { value?: string }>;
    derivatives?: { src?: string; type?: string; height?: number }[];
  }[];
};

function commonsCandidate(page: CommonsPage, wantsClip: boolean): Candidate | null {
  const info = page.videoinfo?.[0];
  const title = (page.title ?? '').replace(/^File:/, '');
  if (info?.thumburl === undefined || info.url === undefined || NOT_A_PICTURE.test(title)) return null;
  const licence = plain(info.extmetadata?.['LicenseShortName']?.value ?? '');
  if (!OPEN.test(licence) || /sa|nc|nd/i.test(licence.replace(/public domain/i, ''))) return null;
  const width = info.width ?? 0;
  const height = info.height ?? 0;
  const common = {
    file: '', title, licence, author: plain(info.extmetadata?.['Artist']?.value ?? '').slice(0, 120) || 'Unknown',
    source: info.descriptionurl ?? info.url, thumb: info.thumburl, ...(height > 0 ? { aspect: Math.round((width / height) * 100) / 100 } : {}),
  };
  if (!wantsClip) return width < 800 ? null : common;
  const duration = info.duration ?? 0;
  if (duration < 3 || duration > 3_600 || height < 480) return null;
  // The smallest copy that still fills the frame: a 4K original is a long wait for the same shot.
  const copies = (info.derivatives ?? []).filter((each) => each.src !== undefined && (each.height ?? 0) >= 700 && /video\/(webm|mp4)/.test(each.type ?? ''));
  copies.sort((a, b) => (a.height ?? 0) - (b.height ?? 0));
  // Commons takes its still from the middle of a clip.
  return { ...common, clip: { url: copies[0]?.src ?? info.url, durationSec: duration, height: Math.min(height, copies[0]?.height ?? height), atSec: duration / 2 } };
}

/** Public domain or attribution. Unasked, nine answers in ten are share-alike and no use here. */
export const USABLE_LICENCE = 'haslicense:unrestricted|attribution';

/** Photographs, clips, or both in one question, that Commons files under some words. Best match first. */
export async function commons(query: string, kind: 'photo' | 'clip' | 'both'): Promise<Candidate[]> {
  const clip = kind === 'clip';
  const type = { photo: 'bitmap', clip: 'video', both: 'bitmap|video' }[kind];
  const body = await ask<{ query?: { pages?: Record<string, CommonsPage> } }>(
    `${COMMONS}?action=query&generator=search&gsrsearch=${encodeURIComponent(`filetype:${type} ${USABLE_LICENCE} ${query}`)}` +
      `&gsrnamespace=6&gsrlimit=${clip ? 16 : 40}&prop=videoinfo&viprop=url|size|extmetadata${kind === 'photo' ? '' : '|derivatives'}&viurlwidth=1280&format=json&origin=*`,
  );
  return Object.values(body?.query?.pages ?? {})
    .sort((a, b) => (a.index ?? 0) - (b.index ?? 0))
    .flatMap((page) => commonsCandidate(page, /\.(webm|ogv|mpe?g|mp4)$/i.test(page.title ?? '')) ?? []);
}

/**
 * The picture at the top of each Wikipedia article a search finds.
 *
 * Somebody who knows the subject chose it, so it is nearly always right, and
 * it does not go through Commons' own search, which is often too busy to
 * answer.
 */
export async function articles(query: string): Promise<Candidate[]> {
  const found = await ask<{ query?: { pages?: Record<string, { index?: number; pageimage?: string }> } }>(
    `https://en.wikipedia.org/w/api.php?action=query&generator=search&gsrsearch=${encodeURIComponent(query)}&gsrlimit=12&prop=pageimages&piprop=name&pilicense=free&pilimit=12&format=json&origin=*`,
  );
  const names = Object.values(found?.query?.pages ?? {})
    .sort((a, b) => (a.index ?? 0) - (b.index ?? 0))
    .flatMap((page) => (page.pageimage === undefined || /\.(svg|gif|pdf|webm|ogv)$/i.test(page.pageimage) ? [] : [page.pageimage.replaceAll('_', ' ')]));
  const known = await Promise.all([...new Set(names)].map(describe));
  return known.flatMap((each) => each ?? []);
}

/**
 * What Commons says about a picture, asked for fifty at a time: every search
 * of a video finds its own dozen, and one question can cover them all.
 */
let waiting = new Map<string, ((found: Candidate | null) => void)[]>();
let asking: NodeJS.Timeout | undefined;
const TITLES = 50;
function describe(name: string): Promise<Candidate | null> {
  return new Promise((resolve) => {
    waiting.set(name, [...(waiting.get(name) ?? []), resolve]);
    clearTimeout(asking);
    asking = setTimeout(() => void askAbout(), waiting.size >= TITLES ? 0 : 1_500);
  });
}
async function askAbout(): Promise<void> {
  const all = [...waiting];
  waiting = new Map();
  for (let from = 0; from < all.length; from += TITLES) {
    const part = all.slice(from, from + TITLES);
    const body = await ask<{ query?: { pages?: Record<string, CommonsPage> } }>(
      `${COMMONS}?action=query&titles=${encodeURIComponent(part.map(([name]) => `File:${name}`).join('|'))}&prop=videoinfo&viprop=url|size|extmetadata&viurlwidth=1280&format=json&origin=*`,
      { last: true },
    );
    const found = new Map(Object.values(body?.query?.pages ?? {}).flatMap((page) => {
      const candidate = commonsCandidate(page, false);
      return candidate === null ? [] : [[candidate.title, candidate] as const];
    }));
    for (const [name, resolves] of part) for (const resolve of resolves) resolve(found.get(name) ?? null);
  }
}

const FILMS = 3;
const MOMENTS = 10;

/**
 * Old films: each one offered as a handful of moments.
 *
 * Only the two collections whose films are known to be in the public domain.
 * Anybody can upload to the Archive and tick that box, and people tick it on
 * films that came out last year.
 */
export async function films(query: string): Promise<Candidate[]> {
  const found = await ask<{ response?: { docs?: { identifier: string; title?: string; creator?: string | string[]; year?: string }[] } }>(
    `https://archive.org/advancedsearch.php?q=${encodeURIComponent(`(${query.replace(/[^\p{L}\p{N} ]/gu, ' ')}) AND mediatype:movies AND collection:(prelinger OR FedFlix)`)}` +
      `&fl[]=identifier,title,creator,year&rows=${FILMS}&output=json`,
  );
  const out: Candidate[] = [];
  for (const film of found?.response?.docs ?? []) {
    const item = await ask<{ files?: { name: string; format?: string; height?: string; length?: string }[] }>(`https://archive.org/metadata/${encodeURIComponent(film.identifier)}`);
    const files = item?.files ?? [];
    const copy = files
      .filter((file) => /\.mp4$/i.test(file.name) && Number(file.height ?? 0) >= 360)
      .sort((a, b) => Math.abs(Number(a.height) - 720) - Math.abs(Number(b.height) - 720))[0];
    const length = Number(copy?.length ?? 0);
    if (copy === undefined || !(length > 30)) continue;
    const at = (path: string): string => `https://archive.org/download/${encodeURIComponent(film.identifier)}/${path.split('/').map(encodeURIComponent).join('/')}`;
    const stills = files
      .flatMap((file) => {
        const second = file.format === 'Thumbnail' ? /_(\d{6})\.jpg$/.exec(file.name)?.[1] : undefined;
        return second === undefined ? [] : [{ name: file.name, second: Number(second) }];
      })
      // Past the titles and short of the end card.
      .filter((still) => still.second > Math.min(40, length * 0.1) && still.second < length - Math.min(30, length * 0.1))
      .sort((a, b) => a.second - b.second);
    const step = Math.max(1, stills.length / MOMENTS);
    for (let i = 0; i < stills.length; i += step) {
      const still = stills[Math.floor(i)]!;
      out.push({
        file: '', title: `${film.title ?? film.identifier}${film.year === undefined ? '' : ` (${film.year})`}, at ${Math.floor(still.second / 60)}:${String(still.second % 60).padStart(2, '0')}`,
        author: [film.creator ?? 'Unknown'].flat().join(', ').slice(0, 120), licence: 'Public domain (Internet Archive)', source: `https://archive.org/details/${film.identifier}`,
        thumb: at(still.name), aspect: 1.33, clip: { url: at(copy.name), durationSec: length, height: Number(copy.height), atSec: still.second },
      });
    }
  }
  return out;
}

/** NASA's own pictures. Ones it shows by somebody else's leave are left out. */
export async function nasa(query: string): Promise<Candidate[]> {
  type Item = { data?: { title?: string; nasa_id?: string; description?: string; secondary_creator?: string; photographer?: string }[]; links?: { href: string; width?: number; height?: number }[] };
  const body = await ask<{ collection?: { items?: Item[] } }>(`https://images-api.nasa.gov/search?q=${encodeURIComponent(query)}&media_type=image&page_size=16`);
  return (body?.collection?.items ?? []).flatMap((item) => {
    const about = item.data?.[0];
    const links = (item.links ?? []).filter((link) => /\.jpe?g$/i.test(link.href));
    const small = links.find((link) => /~(small|thumb)\./.test(link.href));
    const large = links.filter((link) => (link.width ?? 0) >= 900 && (link.width ?? 0) <= 4_000).sort((a, b) => a.width! - b.width!)[0];
    if (about?.title === undefined || small === undefined || large === undefined || /copyright|©|courtesy|getty|used with permission/i.test(about.description ?? '') || NOT_A_PICTURE.test(about.title)) return [];
    return [{
      file: '', title: about.title, author: about.secondary_creator ?? about.photographer ?? 'NASA', licence: 'Public domain (NASA)', source: `https://images.nasa.gov/details/${encodeURIComponent(about.nasa_id ?? '')}`,
      thumb: small.href, full: large.href, ...(large.height === undefined ? {} : { aspect: Math.round((large.width! / large.height) * 100) / 100 }),
    }];
  });
}

/** Paintings, prints and objects the Met has put in the public domain. */
export async function met(query: string): Promise<Candidate[]> {
  const base = 'https://collectionapi.metmuseum.org/public/collection';
  const found = await ask<{ objectIDs?: number[] | null }>(`${base}/v1.1/search?hasImages=true&isPublicDomain=true&limit=6&q=${encodeURIComponent(query)}`);
  const objects = await Promise.all((found?.objectIDs ?? []).slice(0, 6).map((id) =>
    ask<{ title?: string; isPublicDomain?: boolean; primaryImage?: string; primaryImageSmall?: string; artistDisplayName?: string; objectURL?: string }>(`${base}/v1/objects/${id}`)));
  return objects.flatMap((object) =>
    object?.isPublicDomain !== true || !object.primaryImageSmall || !object.primaryImage ? [] : [{
      file: '', title: object.title ?? 'Untitled', author: object.artistDisplayName || 'Unknown', licence: 'CC0 (The Metropolitan Museum of Art)', source: object.objectURL ?? base,
      thumb: object.primaryImageSmall, full: object.primaryImage,
    }]);
}

/** Openverse allows a handful of searches a day without an account, so it is asked once a video. */
export async function openverse(query: string): Promise<Candidate[]> {
  type Hit = { title?: string; url: string; thumbnail?: string; creator?: string; license: string; license_version?: string; foreign_landing_url?: string; width?: number; height?: number; mature?: boolean; source?: string };
  const body = await ask<{ results?: Hit[] }>(`https://api.openverse.org/v1/images/?q=${encodeURIComponent(query)}&license=cc0,pdm,by&page_size=20`);
  return (body?.results ?? []).flatMap((hit) =>
    // Commons has already been asked, and answers about its own files better.
    hit.mature === true || hit.source === 'wikimedia' || hit.thumbnail === undefined || (hit.width ?? 0) < 800 || NOT_A_PICTURE.test(hit.title ?? '') ? [] : [{
      file: '', title: hit.title ?? query, author: hit.creator ?? 'Unknown', licence: hit.license === 'by' ? `CC BY ${hit.license_version ?? ''}`.trim() : hit.license === 'cc0' ? 'CC0' : 'Public domain',
      source: hit.foreign_landing_url ?? hit.url, thumb: hit.thumbnail, full: hit.url, aspect: Math.round(((hit.width ?? 1) / (hit.height || 1)) * 100) / 100,
    }]);
}
