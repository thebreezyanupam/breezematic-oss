import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ROOT } from '../config.js';

/** Sample videos given for a new style. Out of git, and out of work/, where every folder is a video. */
export const SAMPLES_DIR = path.join(ROOT, '.local', 'style-samples');
export const SAMPLE_EXT = new Set(['.mp4', '.mov', '.webm', '.m4v', '.mkv', '.gif']);

/** A name that is safe on a disk and in a sentence, or null when it is not a video. */
export function sampleName(raw: string): string | null {
  const extension = path.extname(raw).toLowerCase();
  if (!SAMPLE_EXT.has(extension)) return null;
  const base = path.basename(raw, path.extname(raw)).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
  return `${base || 'sample'}${extension}`;
}

const answers = (bin: string, args: string[]): Promise<string | null> =>
  new Promise((resolve) => execFile(bin, args, { windowsHide: true, timeout: 5_000 }, (error, out) => resolve(error ? null : out.trim())));

async function opens(scheme: string): Promise<boolean> {
  if (process.platform === 'win32') return (await answers('reg', ['query', `HKCR\\${scheme}\\shell\\open\\command`, '/ve'])) !== null;
  if (process.platform === 'darwin') return scheme === 'claude' && ['/Applications', path.join(os.homedir(), 'Applications')].some((dir) => fs.existsSync(path.join(dir, 'Claude.app')));
  return Boolean(await answers('xdg-mime', ['query', 'default', `x-scheme-handler/${scheme}`]));
}

/**
 * Which Claude Code a link on this computer opens: the Claude app, the one in
 * the terminal, or neither. Both take a prompt and a folder, and neither sends
 * the prompt by itself.
 */
export async function claudeHere(): Promise<'app' | 'terminal' | null> {
  if (await opens('claude')) return 'app';
  return (await opens('claude-cli')) ? 'terminal' : null;
}
