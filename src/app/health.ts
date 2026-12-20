import { spawn } from 'node:child_process';
import dns from 'node:dns/promises';
import fs from 'node:fs';
import path from 'node:path';
import { MODELS, ROOT, assetDirs, dirs, env, hasModel, whisperDirs } from '../config.js';
import { claudeHere } from './claude.js';
import { isAccountId } from '../providers/cloudflare.js';
import { whisperExecutable } from '../stages/align.js';
import { canDrawPanels, drawers } from '../stages/storybook.js';

/**
 * Whether a copy of the app has what it needs to make a video.
 *
 * Three kinds of thing, because they need three different answers. Some have
 * to be installed by hand. Some the app fetches by itself the first time it
 * needs them, so not having them is not a fault, only a longer first video.
 * The rest switch something extra on.
 */
export type HealthItem = {
  id: string;
  label: string;
  /** "later": comes by itself on first use. "off": optional, and not set up. */
  state: 'ok' | 'missing' | 'later' | 'off';
  detail: string;
  /** What to do about it, when there is something to do. */
  fix?: string;
  /** Where to do it: a page of the app or a website. */
  link?: string;
};
export type Health = { ready: boolean; groups: { id: 'needed' | 'downloads' | 'optional'; items: HealthItem[] }[] };

const FFMPEG_FIX = process.platform === 'win32'
  ? 'Open PowerShell, run: winget install Gyan.FFmpeg, then close BreezeMatic and start it again.'
  : process.platform === 'darwin'
    ? 'Run: brew install ffmpeg, then start BreezeMatic again.'
    : 'Install the ffmpeg package, then start BreezeMatic again.';

/** The first line a program says about itself, or null when it will not start. */
function versionOf(bin: string): Promise<string | null> {
  return new Promise((resolve) => {
    const child = spawn(bin, ['-version'], { windowsHide: true, timeout: 10_000 });
    let said = '';
    child.stdout.on('data', (data: Buffer) => { said += data.toString(); });
    child.on('error', () => resolve(null));
    child.on('close', (code) => resolve(code === 0 ? (said.split(/\r?\n/)[0] ?? '') : null));
  });
}

async function program(id: string, label: string, bin: string): Promise<HealthItem> {
  const said = await versionOf(bin);
  if (said === null) return { id, label, state: 'missing', detail: 'Not found on this computer', fix: FFMPEG_FIX, link: 'https://ffmpeg.org/download.html' };
  return { id, label, state: 'ok', detail: /version ([\w.]+)/.exec(said)?.[1] ?? 'Installed' };
}

function writable(dir: string): boolean {
  const probe = path.join(dir, `.write-probe-${process.pid}`);
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(probe, '');
    fs.rmSync(probe);
    return true;
  } catch {
    return false;
  }
}

/** Whether a folder holds a file of at least this many bytes: a model, not just its settings. */
function holds(dir: string, bytes: number): boolean {
  try {
    return fs.readdirSync(dir, { withFileTypes: true, recursive: true }).some((entry) => entry.isFile() && fs.statSync(path.join(entry.parentPath, entry.name)).size >= bytes);
  } catch {
    return false;
  }
}

const MB = 1_000_000;

export async function checkHealth(): Promise<Health> {
  const [major = 0, minor = 0] = process.versions.node.split('.').map(Number);
  const node = major > 22 || (major === 22 && minor >= 5);
  const [ffmpeg, ffprobe, online, disk, claude] = await Promise.all([
    program('ffmpeg', 'FFmpeg', env.FFMPEG_BIN),
    program('ffprobe', 'FFprobe', env.FFPROBE_BIN),
    dns.lookup('commons.wikimedia.org').then(() => true, () => false),
    fs.promises.statfs(ROOT).then((each) => each.bavail * each.bsize, () => null),
    claudeHere(),
  ]);
  const locked = Object.entries(dirs).filter(([name]) => name !== 'root').map(([, dir]) => dir).filter((dir) => !writable(dir));
  const free = disk === null ? null : disk / 1e9;

  const needed: HealthItem[] = [
    { id: 'node', label: 'Node.js', state: node ? 'ok' : 'missing', detail: process.versions.node, ...(node ? {} : { fix: 'BreezeMatic needs version 22.5 or newer.', link: 'https://nodejs.org' }) },
    ffmpeg,
    ffprobe,
    { id: 'folders', label: 'Folders it can write to', state: locked.length === 0 ? 'ok' : 'missing', detail: locked.length === 0 ? 'All of them' : locked.map((dir) => path.relative(ROOT, dir) || dir).join(', '), ...(locked.length === 0 ? {} : { fix: 'Move BreezeMatic to a folder you own, such as one inside Documents.' }) },
    ...(free === null ? [] : [{ id: 'disk', label: 'Free disk space', state: free >= 3 ? 'ok' as const : 'missing' as const, detail: `${Math.round(free)} GB free`, ...(free >= 3 ? {} : { fix: 'Free up at least 3 GB. The first video downloads about 1 GB.' }) }]),
  ];

  const models = path.join(ROOT, 'assets', 'models');
  const download = (id: string, label: string, here: boolean, size: string): HealthItem => ({ id, label, state: here ? 'ok' : 'later', detail: here ? 'Downloaded' : `Downloads by itself when first needed, ${size}` });
  const downloads: HealthItem[] = [
    download('chrome', 'Video drawing engine', holds(path.join(ROOT, 'node_modules', '.remotion', 'chrome-headless-shell'), 20 * MB), 'about 100 MB'),
    download('voice', 'Free voices', holds(path.join(models, ...env.KOKORO_MODEL.split('/')), 20 * MB), 'about 310 MB'),
    download('timing', 'Word timing', fs.existsSync(whisperExecutable()) && holds(whisperDirs.models, 20 * MB), `the ${MODELS.align.model} model`),
    download('pictures', 'Picture checker', holds(path.join(models, 'Xenova', 'clip-vit-base-patch32'), 20 * MB), 'about 150 MB'),
    download('cutouts', 'Subject cut-outs', holds(path.join(models, 'onnx-community', 'BiRefNet_lite-ONNX'), 20 * MB), 'about 210 MB'),
  ];

  const wrongId = env.CLOUDFLARE_ACCOUNT_ID !== undefined && !isAccountId(env.CLOUDFLARE_ACCOUNT_ID);
  const tracks = fs.existsSync(assetDirs.music) ? fs.readdirSync(assetDirs.music).filter((name) => /\.(mp3|wav|m4a|flac|ogg)$/i.test(name)).length : 0;
  const optional: HealthItem[] = [
    { id: 'internet', label: 'Internet', state: online ? 'ok' : 'off', detail: online ? 'Connected' : 'Not connected, so no pictures can be found', ...(online ? {} : { fix: 'Connect to the internet before making a video that uses real pictures.' }) },
    { id: 'ai', label: 'AI key', state: hasModel() ? 'ok' : 'off', detail: hasModel() ? 'Set up' : 'Writes scripts and picks better pictures', ...(hasModel() ? {} : { fix: 'Add a Gemini, Claude or OpenAI key. Gemini has a free allowance.', link: '#/settings/keys' }) },
    { id: 'drawing', label: 'Illustrations', state: canDrawPanels() && !wrongId ? 'ok' : 'off', detail: canDrawPanels() && !wrongId ? (drawers().includes('cloudflare') ? 'Set up, free' : 'Set up, each picture costs a little') : wrongId ? 'The saved Cloudflare account ID is not an account ID' : 'The Illustrations style is locked without a key', ...(canDrawPanels() && !wrongId ? {} : { fix: wrongId ? 'Copy the 32-character account ID from the Workers AI page in Cloudflare and save it again.' : 'Add a free Cloudflare key, a Gemini key or a fal.ai key.', link: '#/settings/keys' }) },
    { id: 'claude', label: 'Claude Code', state: claude === null ? 'off' : 'ok', detail: claude === 'app' ? 'Installed, in the Claude app' : claude === 'terminal' ? 'Installed, in the terminal' : 'Makes new styles with their own animation', ...(claude === null ? { fix: 'Install the Claude app and sign in.', link: 'https://claude.com/download' } : {}) },
    { id: 'music', label: 'Your own music', state: tracks > 0 ? 'ok' : 'off', detail: tracks > 0 ? `${tracks} track${tracks === 1 ? '' : 's'}` : 'None added, so the built-in moods are used' },
    { id: 'contact', label: 'Faster picture search', state: env.CONTACT_URL !== undefined ? 'ok' : 'off', detail: env.CONTACT_URL !== undefined ? 'Set up' : 'Wikimedia answers more quickly when an app says who runs it', ...(env.CONTACT_URL !== undefined ? {} : { fix: 'Put CONTACT_URL= and a public web page of yours in the .env file. The picture archives will see that address.' }) },
  ];

  return { ready: needed.every((item) => item.state === 'ok'), groups: [{ id: 'needed', items: needed }, { id: 'downloads', items: downloads }, { id: 'optional', items: optional }] };
}
