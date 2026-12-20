/**
 * Who does the picture work of a video: an AI service or this computer.
 *
 * Ambient, like the spending record's slug, because exactly one video is made
 * at a time and the stages that ask are a long way from where it was chosen.
 */

/**
 * archives    photographs and film from free archives, and nothing else
 * auto        the same, with the free drawing service filling in what they lack
 * cloudflare  every picture drawn, free
 * gemini      every picture drawn by Gemini, with the same characters throughout
 * fal         every picture drawn by fal.ai
 */
export const PICTURE_MAKERS = ['auto', 'archives', 'cloudflare', 'gemini', 'fal'] as const;
export type PictureMaker = (typeof PICTURE_MAKERS)[number];
export const PICTURE_BRAINS = ['ai', 'device'] as const;
export type PictureBrain = (typeof PICTURE_BRAINS)[number];

export type Engines = {
  maker: PictureMaker;
  /** Who reads the script and decides what to search the archives for. */
  finder: PictureBrain;
  /** Who looks at what was found, or drawn, and says whether it is right. */
  checker: PictureBrain;
};

const USUAL: Engines = { maker: 'auto', finder: 'ai', checker: 'ai' };
let current: Engines = USUAL;

export const engines = (): Engines => current;
export function setEngines(next: { [K in keyof Engines]?: Engines[K] | undefined }): void {
  current = { maker: next.maker ?? USUAL.maker, finder: next.finder ?? USUAL.finder, checker: next.checker ?? USUAL.checker };
}

/** Things worth telling whoever asked for the video, shown with it when it is done. */
let notes: string[] = [];
export const clearNotes = (): void => { notes = []; raw = ''; };
export const addNote = (note: string): void => { if (!notes.includes(note)) notes.push(note); };
/** Exactly what a service answered when it refused, for the details under a plain message. */
let raw = '';
export const keepRaw = (answer: string): void => { raw = answer; };
export const rawAnswer = (): string => raw;
export const takeNotes = (): string[] => [...notes];
