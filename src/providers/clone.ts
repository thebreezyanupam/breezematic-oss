import { env } from '../config.js';
import * as hosted from './chatterbox.js';
import * as local from './chatterbox-local.js';

/**
 * Reading in a copied voice, on this computer when it can.
 *
 * Both are Chatterbox. The local one is free and private and reads English;
 * the hosted one needs a fal key, costs about two cents a passage, and is what
 * is left for a script the local one cannot read.
 */

/** Letters outside the Latin alphabet: the local model has never heard them. */
const beyondLatin = (text: string): boolean => /[^\p{Script=Latin}\P{L}]/u.test(text);

export const isFree = (): boolean => local.isInstalled();
export const isConfigured = (): boolean => local.isInstalled() || hosted.isConfigured();

const readsHere = (text: string): boolean => local.isInstalled() && !(beyondLatin(text) && hosted.isConfigured());

/** What read it, for the cache: the same words from the other model are a different reading. */
export const modelFor = (text: string): string => (readsHere(text) ? local.MODEL : env.CLONE_MODEL);

/** Null when the hosted limits apply. */
export const passagesFor = (text: string): string[] | null => (readsHere(text) ? local.passagesOf(text) : null);

export async function speak(options: { text: string; reference: string; seed: number }): Promise<Buffer> {
  if (!readsHere(options.text)) return hosted.speak(options);
  if (beyondLatin(options.text)) throw new Error('a copied voice reads English on this computer; another language needs a fal key');
  return local.speak(options);
}
