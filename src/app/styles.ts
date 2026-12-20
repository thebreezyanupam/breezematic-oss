import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { ROOT } from '../config.js';
import { log } from '../log.js';
import { ART_STYLES, EFFECT_NAMES, RENDER_MODES, STYLE_NAMES } from '../schema.js';
import { MOOD_NAMES } from '../stages/score.js';
import { idFor } from './series.js';

/**
 * The added styles, each in a folder of its own under styles/.
 *
 *   styles/<id>/style.json    its name, the look it is built on, its settings
 *   styles/<id>/Look.tsx      optional: its own animation (src/remotion/packs.ts)
 *   styles/<id>/preview.mp4   optional, with preview.jpg: what the Store shows
 *
 * The folder is the whole style. Nothing else in the project names it, so
 * adding, changing or removing one touches that folder and nothing more.
 */

export const STYLES_DIR = path.join(ROOT, 'styles');
export const STYLE_FILE = 'style.json';
export const LOOKS = ['archive', 'documentary', 'whiteboard', 'painted', 'storybook'] as const;
/** Names the app's own looks go by, which a package cannot take. */
const TAKEN: readonly string[] = [...RENDER_MODES, 'cinematic', 'lore'];
export const STYLE_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export const styleSchema = z.object({
  name: z.string().trim().min(1).max(60),
  look: z.enum(LOOKS),
  about: z.string().max(200).default(''),
  /** Who made it, where it came from and on what terms, shown in the Store. */
  author: z.string().max(80).optional(),
  source: z.string().max(300).regex(/^https:\/\//).optional(),
  license: z.string().max(60).optional(),
  artStyle: z.enum(ART_STYLES).optional(),
  music: z.enum(['none', ...MOOD_NAMES] as [string, ...string[]]).optional(),
  captionScale: z.number().min(0.6).max(1).optional(),
  options: z
    .object({
      effect: z.enum(['none', ...EFFECT_NAMES]).optional(),
      effectStrength: z.number().min(10).max(100).optional(),
      subtitles: z.enum(['burned', 'minimal', 'kinetic', 'none']).optional(),
      style: z.enum(STYLE_NAMES).optional(),
      sfxAmount: z.enum(['full', 'big', 'off']).optional(),
      sfxDb: z.number().min(-12).max(8).optional(),
      boardTheme: z.enum(['light', 'dark']).optional(),
    })
    .default({}),
});
export type NewStyle = z.infer<typeof styleSchema>;
export type Style = NewStyle & { id: string; animated: boolean; preview: boolean };

export class StyleError extends Error {}

/** A style from the text of a file or of an answer. */
export function readStyle(text: string): NewStyle {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new StyleError('the style could not be read, because it is not valid JSON');
  }
  const read = styleSchema.safeParse(raw);
  if (!read.success) throw new StyleError(`the style has a setting this app does not know: ${read.error.issues[0]!.path.join('.') || 'the file'}`);
  return read.data;
}

const folder = (id: string, root: string): string => {
  if (!STYLE_ID.test(id)) throw new StyleError('that is not the name of a style');
  return path.join(root, id);
};

export function getStyle(id: string, root = STYLES_DIR): Style | null {
  if (!STYLE_ID.test(id) || TAKEN.includes(id)) return null;
  const at = folder(id, root);
  const file = path.join(at, STYLE_FILE);
  if (!fs.existsSync(file)) return null;
  try {
    return {
      ...readStyle(fs.readFileSync(file, 'utf8')), id,
      animated: fs.existsSync(path.join(at, 'Look.tsx')),
      preview: ['preview.mp4', 'preview.jpg'].every((name) => fs.existsSync(path.join(at, name))),
    };
  } catch (error) {
    // One broken package is left out. The others still work.
    log.warn(`styles: ${id} was left out (${(error as Error).message})`);
    return null;
  }
}

export function listStyles(root = STYLES_DIR): Style[] {
  if (!fs.existsSync(root)) return [];
  return fs.readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .flatMap((entry) => getStyle(entry.name, root) ?? [])
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** Writes a new package. Never over another one. */
export function addStyle(style: NewStyle, root = STYLES_DIR): Style {
  const there = fs.existsSync(root) ? fs.readdirSync(root) : [];
  const id = idFor(style.name, [...TAKEN, ...there]);
  const at = folder(id, root);
  fs.mkdirSync(at, { recursive: true });
  fs.writeFileSync(path.join(at, STYLE_FILE), `${JSON.stringify(style, null, 2)}\n`, 'utf8');
  log.info(`styles: added ${id}`);
  return getStyle(id, root)!;
}

export function removeStyle(id: string, root = STYLES_DIR): boolean {
  const at = folder(id, root);
  if (!fs.existsSync(path.join(at, STYLE_FILE))) return false;
  fs.rmSync(at, { recursive: true, force: true });
  log.info(`styles: removed ${id}`);
  return true;
}
