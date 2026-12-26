import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { AUDIO, dirs, workDir } from '../config.js';
import { ffmpeg, ffprobe } from '../ffmpeg.js';
import { readJson, stableStringify, writeJsonAtomic } from '../json.js';
import { log } from '../log.js';
import { measureLoudness } from '../loudness.js';

/**
 * A video kept as its shots.
 *
 * Every shot is a finished piece of film on disk, captions and all, encoded
 * with one set of settings. The whole video is those pieces laid end to end
 * without encoding them again, so changing one shot costs that shot and a few
 * seconds of copying, however long the video is.
 *
 *   work/<slug>/shots.json     the shots, their versions, captions and levels
 *   work/<slug>/media/         every clip, picture and sound it uses
 *   work/<slug>/parts/         the finished pieces, named by what is in them
 *   out/<slug>.mp4             the video
 *
 * The film itself can come from anywhere. Claude makes shots outside this
 * project and puts them in with `pnpm cli shots` (docs/SHOTS.md).
 */

const captionSchema = z
  .object({ startMs: z.number().min(0), endMs: z.number(), text: z.string().trim().min(1).max(300) })
  .refine((each) => each.endMs > each.startMs, 'a caption ends before it starts');

const takeSchema = z.object({
  id: z.string(),
  /** In media/. Several shots may share one file, each from its own frame. */
  file: z.string(),
  still: z.boolean().default(false),
  /** Where in the file it starts, and how much film there is from there, in the video's frames. */
  from: z.number().int().min(0),
  frames: z.number().int().min(1),
  by: z.enum(['claude', 'you', 'start']),
  note: z.string().default(''),
  at: z.number(),
});

const shotSchema = z.object({
  id: z.string(),
  name: z.string(),
  frames: z.number().int().min(1),
  takes: z.array(takeSchema).min(1),
  take: z.string(),
  /** How it was made, for whoever makes it again. */
  made: z.string().default(''),
  /** What Claude has been asked to change, until a new version arrives. */
  ask: z.object({ text: z.string(), at: z.number() }).nullable().default(null),
});

export const captionSize = { min: 0.6, max: 2 } as const;
export const soundLevel = { min: -24, max: 12 } as const;
const level = z.number().min(soundLevel.min).max(soundLevel.max);

const projectSchema = z.object({
  version: z.literal(1),
  slug: z.string(),
  title: z.string(),
  fps: z.number().int().min(1).max(120),
  width: z.number().int().min(2),
  height: z.number().int().min(2),
  shots: z.array(shotSchema).min(1),
  captions: z.array(captionSchema),
  captionScale: z.number().min(captionSize.min).max(captionSize.max).default(1),
  captionsOn: z.boolean().default(true),
  audio: z.object({
    voice: z.string().nullable(),
    music: z.string().nullable(),
    /** The finished mix, used as it is while neither level has been moved. */
    mix: z.string().nullable(),
    voiceDb: level.default(0),
    musicDb: level.default(0),
  }),
});

export type Shot = z.infer<typeof shotSchema>;
export type Take = z.infer<typeof takeSchema>;
export type ShotsProject = z.infer<typeof projectSchema>;

/** Everything a person changes in the editor. The versions themselves are only ever added to. */
export const editsSchema = z
  .object({
    takes: z.record(z.string()),
    captions: z.array(captionSchema),
    captionScale: z.number().min(captionSize.min).max(captionSize.max),
    captionsOn: z.boolean(),
    voiceDb: level,
    musicDb: level,
  })
  .partial();
export type Edits = z.infer<typeof editsSchema>;

/** A mistake in what was asked for, worded for the person who asked. */
export class ShotsError extends Error {}

const projectFile = (slug: string): string => path.join(workDir(slug), 'shots.json');
const mediaDir = (slug: string): string => path.join(workDir(slug), 'media');
const partsDir = (slug: string): string => path.join(workDir(slug), 'parts');
const madeFile = (slug: string): string => path.join(partsDir(slug), 'made.json');
export const shotsVideo = (slug: string): string => path.join(dirs.out, `${slug}.mp4`);
export const mediaPath = (slug: string, file: string): string => path.join(mediaDir(slug), path.basename(file));

export const hasShots = (slug: string): boolean => fs.existsSync(projectFile(slug));
export function loadShots(slug: string): ShotsProject {
  if (!hasShots(slug)) throw new ShotsError(`there is no video made of shots called "${slug}"`);
  return projectSchema.parse(readJson(projectFile(slug)));
}

export const totalFrames = (project: ShotsProject): number => project.shots.reduce((sum, shot) => sum + shot.frames, 0);
export const durationMs = (project: ShotsProject): number => Math.round((totalFrames(project) / project.fps) * 1000);
export const chosen = (shot: Shot): Take => shot.takes.find((take) => take.id === shot.take) ?? shot.takes[0]!;
export function startsOf(project: ShotsProject): number[] {
  let at = 0;
  return project.shots.map((shot) => (at += shot.frames) - shot.frames);
}

/* ------------------------------------------------------------------ changes */

const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
/**
 * The app and the command line can both be changing one video, so whoever is
 * writing holds a folder that only one of them can make. One left behind by a
 * program that died is taken over.
 */
async function hold<T>(lock: string, staleMs: number, work: () => Promise<T> | T): Promise<T> {
  fs.mkdirSync(path.dirname(lock), { recursive: true });
  for (;;) {
    try {
      fs.mkdirSync(lock);
      break;
    } catch (error) {
      const { code } = error as NodeJS.ErrnoException;
      if (code !== 'EEXIST' && code !== 'EPERM') throw error;
      const age = Date.now() - (fs.statSync(lock, { throwIfNoEntry: false })?.mtimeMs ?? Date.now());
      if (age > staleMs) fs.rmSync(lock, { recursive: true, force: true });
      else await pause(60);
    }
  }
  const beat = setInterval(() => { try { fs.utimesSync(lock, new Date(), new Date()); } catch { /* it is about to be let go */ } }, 2_000);
  try {
    return await work();
  } finally {
    clearInterval(beat);
    fs.rmSync(lock, { recursive: true, force: true });
  }
}

export function changeShots(slug: string, change: (project: ShotsProject) => void): Promise<ShotsProject> {
  return hold(path.join(workDir(slug), 'shots.lock'), 15_000, () => {
    const project = loadShots(slug);
    change(project);
    const next = projectSchema.parse(project);
    writeJsonAtomic(projectFile(slug), next);
    return next;
  });
}

export function applyEdits(slug: string, edits: Edits): Promise<ShotsProject> {
  return changeShots(slug, (project) => {
    for (const [id, take] of Object.entries(edits.takes ?? {})) {
      const shot = project.shots.find((each) => each.id === id);
      if (shot?.takes.some((each) => each.id === take)) shot.take = take;
    }
    if (edits.captions) project.captions = [...edits.captions].sort((a, b) => a.startMs - b.startMs);
    if (edits.captionScale !== undefined) project.captionScale = edits.captionScale;
    if (edits.captionsOn !== undefined) project.captionsOn = edits.captionsOn;
    if (edits.voiceDb !== undefined) project.audio.voiceDb = edits.voiceDb;
    if (edits.musicDb !== undefined) project.audio.musicDb = edits.musicDb;
  });
}

const STILL = /\.(png|jpe?g|webp)$/i;
const CLIP = /\.(mp4|mov|webm|mkv|m4v)$/i;

/** A file, copied in under a name taken from what is in it, so the same film is kept once. */
async function keep(slug: string, file: string): Promise<string> {
  if (!fs.existsSync(file)) throw new ShotsError(`there is no file at ${file}`);
  const hash = crypto.createHash('sha256');
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk as Buffer);
  const name = `${hash.digest('hex').slice(0, 20)}${path.extname(file).toLowerCase()}`;
  const target = mediaPath(slug, name);
  if (!fs.existsSync(target)) {
    fs.mkdirSync(mediaDir(slug), { recursive: true });
    const partial = `${target}.${process.pid}.partial`;
    fs.copyFileSync(file, partial);
    fs.renameSync(partial, target);
  }
  return name;
}

/** How many of the video's frames a clip fills. */
async function filmFrames(file: string, fps: number): Promise<number> {
  const { stdout } = await ffprobe(['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=duration:format=duration', '-of', 'json', file]).catch(() => ({ stdout: '{}' }));
  const found = JSON.parse(stdout) as { streams?: { duration?: string }[]; format?: { duration?: string } };
  const seconds = Number(found.streams?.[0]?.duration ?? (found.streams?.length ? found.format?.duration : NaN));
  if (!Number.isFinite(seconds) || seconds <= 0) throw new ShotsError(`${path.basename(file)} is not a video or picture this can read`);
  return Math.max(1, Math.round(seconds * fps));
}

/** A shot by its number, counted from 1, or by its id. */
export function findShot(project: ShotsProject, which: string): Shot {
  const shot = project.shots.find((each) => each.id === which) ?? (/^\d+$/.test(which) ? project.shots[Number(which) - 1] : undefined);
  if (!shot) throw new ShotsError(`there is no shot ${which}; this video has ${project.shots.length}`);
  return shot;
}

/** A new version of one shot, which the video uses from now on. The older ones stay. */
export async function addTake(
  slug: string, which: string, file: string,
  about: { by: Take['by']; note?: string; from?: number; made?: string },
): Promise<{ project: ShotsProject; shot: Shot; take: Take }> {
  const { fps } = loadShots(slug);
  const still = STILL.test(file);
  if (!still && !CLIP.test(file)) throw new ShotsError('use a video (MP4, MOV, WebM) or a picture (PNG, JPG)');
  const from = about.from ?? 0;
  const frames = still ? 1 : (await filmFrames(file, fps)) - from;
  if (frames < 1) throw new ShotsError(`${path.basename(file)} is over before frame ${from}`);
  const name = await keep(slug, file);
  const take: Take = { id: crypto.randomBytes(4).toString('hex'), file: name, still, from, frames, by: about.by, note: about.note ?? '', at: Date.now() };
  let id = '';
  const project = await changeShots(slug, (next) => {
    const shot = findShot(next, which);
    shot.takes.push(take);
    shot.take = take.id;
    shot.ask = null;
    if (about.made) shot.made = about.made;
    ({ id } = shot);
  });
  return { project, shot: findShot(project, id), take };
}

export function askFor(slug: string, which: string, text: string | null): Promise<ShotsProject> {
  return changeShots(slug, (project) => { findShot(project, which).ask = text === null ? null : { text, at: Date.now() }; });
}

/* ---------------------------------------------------------------- a new one */

const manifestSchema = z.object({
  title: z.string().trim().min(1),
  fps: z.number().int().min(1).max(120),
  width: z.number().int().min(2).multipleOf(2),
  height: z.number().int().min(2).multipleOf(2),
  captions: z.array(captionSchema).default([]),
  audio: z.object({ voice: z.string().optional(), music: z.string().optional(), mix: z.string().optional() }).strict().default({}),
  shots: z
    .array(z.object({
      name: z.string().trim().min(1),
      file: z.string(),
      /** The first frame of the file to use, and how many frames the shot lasts. */
      from: z.number().int().min(0).default(0),
      frames: z.number().int().min(1).optional(),
      made: z.string().default(''),
    }).strict())
    .min(1),
}).strict();

/** Makes a video out of finished clips and sound. Everything is copied in; the originals are left alone. */
export async function createShots(slug: string, manifestFile: string): Promise<ShotsProject> {
  if (fs.existsSync(workDir(slug))) throw new ShotsError(`there is already a video called "${slug}"`);
  const parsed = manifestSchema.safeParse(readJson(manifestFile));
  if (!parsed.success) throw new ShotsError(parsed.error.issues.map((issue) => `${issue.path.join('.') || 'the file'}: ${issue.message}`).join('\n'));
  const manifest = parsed.data;
  const here = (file: string): string => path.resolve(path.dirname(manifestFile), file);
  try {
    const kept = new Map<string, { name: string; frames: number }>();
    const shots: Shot[] = [];
    for (const [i, each] of manifest.shots.entries()) {
      const file = here(each.file);
      const still = STILL.test(file);
      let known = kept.get(file);
      if (!known) kept.set(file, (known = { name: await keep(slug, file), frames: still ? 1 : await filmFrames(file, manifest.fps) }));
      const frames = each.frames ?? (still ? 0 : known.frames - each.from);
      if (frames < 1) throw new ShotsError(`shot ${i + 1} (${each.name}) needs a number of frames`);
      const id = `s${String(i + 1).padStart(2, '0')}`;
      const take: Take = { id: `${id}-first`, file: known.name, still, from: each.from, frames: still ? 1 : Math.max(1, Math.min(frames, known.frames - each.from)), by: 'start', note: '', at: Date.now() };
      shots.push({ id, name: each.name, frames, takes: [take], take: take.id, made: each.made, ask: null });
    }
    const sound = async (file?: string): Promise<string | null> => (file === undefined ? null : keep(slug, here(file)));
    const project = projectSchema.parse({
      version: 1, slug, title: manifest.title, fps: manifest.fps, width: manifest.width, height: manifest.height, shots, captions: manifest.captions,
      audio: { voice: await sound(manifest.audio.voice), music: await sound(manifest.audio.music), mix: await sound(manifest.audio.mix) },
    });
    writeJsonAtomic(projectFile(slug), project);
    return project;
  } catch (error) {
    // Half a video would be listed as one, and its name would be taken.
    fs.rmSync(workDir(slug), { recursive: true, force: true });
    throw error;
  }
}

/* ---------------------------------------------------------- the finished parts */

/** Change this when the encoding below changes: pieces made differently cannot be joined. */
const ENCODING = 1;
const hash = (value: unknown): string => crypto.createHash('sha256').update(stableStringify(value)).digest('hex').slice(0, 24);

type Part = { key: string; file: string; shot: Shot; captions: { from: number; to: number; text: string }[] };

function partsOf(project: ShotsProject): Part[] {
  const starts = startsOf(project);
  const { fps, width, height, captionScale } = project;
  return project.shots.map((shot, i) => {
    const from = starts[i]! / fps;
    const to = from + shot.frames / fps;
    const captions = !project.captionsOn ? [] : project.captions
      .filter((each) => each.startMs / 1000 < to && each.endMs / 1000 > from)
      // Timed from the start of the shot, so a caption can begin before it.
      .map((each) => ({ from: Number((each.startMs / 1000 - from).toFixed(3)), to: Number((each.endMs / 1000 - from).toFixed(3)), text: each.text }));
    const { file, from: first, still } = chosen(shot);
    const key = hash([ENCODING, fps, width, height, shot.frames, file, first, still, captions, captions.length ? captionScale : 0]);
    return { key, file: path.join(partsDir(project.slug), `${key}.mp4`), shot, captions };
  });
}

const FONTS = ['C:/Windows/Fonts/bahnschrift.ttf', '/System/Library/Fonts/Helvetica.ttc'];
/** For a filter's option: quoted, with what a quote does not protect taken care of. */
export const filterText = (text: string): string => `'${text.replaceAll('\\', '').replaceAll("'", '’').replaceAll(':', '\\:')}'`;

/** Lines no wider than the picture, broken between words. */
export function wrapCaption(text: string, letters: number): string[] {
  const lines: string[] = [];
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const last = lines.at(-1);
    if (last !== undefined && `${last} ${word}`.length <= letters) lines[lines.length - 1] = `${last} ${word}`;
    else lines.push(word);
  }
  return lines;
}

function captionFilters(project: ShotsProject, captions: Part['captions']): string[] {
  const short = Math.min(project.width, project.height);
  const upright = project.height > project.width;
  const size = Math.round(short * (upright ? 0.052 : 0.0325) * project.captionScale);
  const edge = Math.max(1, Math.round(size / 12));
  const font = FONTS.find((file) => fs.existsSync(file));
  // The middle of the last line, clear of the buttons an app lays over an upright video.
  const base = Math.round(project.height * (upright ? 0.78 : 0.926));
  return captions.flatMap(({ from, to, text }) => {
    const lines = wrapCaption(text, Math.floor((project.width * 0.88) / (size * 0.52)));
    return lines.map((line, i) => {
      const y = base - Math.round((lines.length - 1 - i) * size * 1.3);
      return `drawtext=${font ? `fontfile=${filterText(font)}` : 'font=Sans'}:expansion=none:text=${filterText(line)}:fontsize=${size}:fontcolor=white:` +
        `borderw=${edge}:bordercolor=black@0.8:shadowcolor=black@0.55:shadowx=0:shadowy=${edge}:x=(w-text_w)/2:y=${y}-ascent/2:` +
        `alpha='max(0,min(1,min((t-(${from}))/0.13,(${to}-t)/0.10)))':enable='between(t,${from},${to})'`;
    });
  });
}

async function makePart(project: ShotsProject, { file, shot, captions }: Part): Promise<void> {
  const { fps, width, height } = project;
  const take = chosen(shot);
  const source = mediaPath(project.slug, take.file);
  // Half a frame early, so rounding never lands on the frame after.
  const seek = Math.max(0, (take.from - 0.5) / fps);
  const filters = [
    'setpts=PTS-STARTPTS', `fps=${fps}`,
    `scale=${width}:${height}:force_original_aspect_ratio=increase:flags=lanczos${take.still ? ':out_color_matrix=bt709:out_range=tv' : ''}`,
    `crop=${width}:${height}`, 'setsar=1', 'format=yuv420p',
    // Film shorter than its shot holds on its last frame.
    'tpad=stop=-1:stop_mode=clone', 'setpts=PTS-STARTPTS',
    ...captionFilters(project, captions),
  ];
  // Kept as .mp4 at the end, which is how ffmpeg knows what to write.
  const partial = `${file.slice(0, -4)}.${process.pid}.partial.mp4`;
  try {
    await ffmpeg([
      ...(take.still ? ['-loop', '1', '-framerate', String(fps)] : ['-ss', seek.toFixed(5)]), '-i', source,
      '-map', '0:v:0', '-vf', filters.join(','), '-frames:v', String(shot.frames), '-an',
      '-c:v', 'libx264', '-preset', 'fast', '-crf', '16', '-profile:v', 'high', '-pix_fmt', 'yuv420p', '-g', String(fps * 2), '-flags', '+cgop',
      '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv',
      '-video_track_timescale', String(fps * 1000), partial,
    ]);
    fs.renameSync(partial, file);
  } finally {
    fs.rmSync(partial, { force: true });
  }
}

/* -------------------------------------------------------------------- sound */

const soundKey = ({ audio, ...project }: ShotsProject): string => hash([ENCODING, audio, totalFrames({ ...project, audio }), project.fps]);

async function makeSound(project: ShotsProject): Promise<string | null> {
  const { voice, music, mix, voiceDb, musicDb } = project.audio;
  const file = path.join(partsDir(project.slug), `${soundKey(project)}.m4a`);
  if (fs.existsSync(file)) return file;
  const media = (name: string): string => mediaPath(project.slug, name);
  const seconds = (totalFrames(project) / project.fps).toFixed(5);
  const finish = async (inputs: string[], filter: string): Promise<string> => {
    const partial = `${file.slice(0, -4)}.${process.pid}.partial.m4a`;
    try {
      await ffmpeg([...inputs, '-filter_complex', `${filter},apad[out]`, '-map', '[out]', '-t', seconds, '-ac', '2', '-ar', String(AUDIO.sampleRate), '-c:a', 'aac', '-b:a', '224k', partial]);
      fs.renameSync(partial, file);
    } finally {
      fs.rmSync(partial, { force: true });
    }
    return file;
  };
  if (mix !== null && voiceDb === 0 && musicDb === 0) return finish(['-i', media(mix)], '[0:a]anull');
  const tracks = [...(voice === null ? [] : [[voice, voiceDb] as const]), ...(music === null ? [] : [[music, musicDb] as const])];
  if (tracks.length === 0) return mix === null ? null : finish(['-i', media(mix)], '[0:a]anull');
  const inputs = tracks.flatMap(([name]) => ['-i', media(name)]);
  const sum = `${tracks.map(([, db], i) => `[${i}:a]aformat=channel_layouts=stereo,volume=${db}dB[t${i}]`).join(';')};${tracks.map((_, i) => `[t${i}]`).join('')}amix=inputs=${tracks.length}:normalize=0:duration=longest`;
  const raw = path.join(partsDir(project.slug), `sum.${process.pid}.wav`);
  try {
    await ffmpeg([...inputs, '-filter_complex', `${sum}[out]`, '-map', '[out]', '-ar', String(AUDIO.sampleRate), '-c:a', 'pcm_f32le', raw]);
    // One gain for the whole video: the balance that was chosen is the balance that is heard.
    const { integratedLufs } = await measureLoudness(raw, { lufs: AUDIO.masterLufs, truePeakDb: AUDIO.truePeakDb });
    return await finish(['-i', raw], `[0:a]volume=${(AUDIO.masterLufs - integratedLufs).toFixed(2)}dB,alimiter=limit=0.82:level=false`);
  } finally {
    fs.rmSync(raw, { force: true });
  }
}

/* ----------------------------------------------------------------- the video */

const videoKey = (project: ShotsProject): string => hash([partsOf(project).map((part) => part.key), soundKey(project)]);
function madeKey(slug: string): string | null {
  try {
    return fs.existsSync(shotsVideo(slug)) ? (readJson(madeFile(slug)) as { key: string }).key : null;
  } catch {
    return null;
  }
}
/** Which version of the video is on disk, and whether it shows the project as it now is. */
export const videoState = (project: ShotsProject): { made: string | null; behind: boolean } => {
  const made = madeKey(project.slug);
  return { made, behind: made !== videoKey(project) };
};
/** The shots whose finished piece still has to be made. */
export const waiting = (project: ShotsProject): string[] => partsOf(project).filter((part) => !fs.existsSync(part.file)).map((part) => part.shot.id);

export type Progress = { done: number; total: number; joining: boolean };

/** Makes the pieces that changed and joins the video again. Nothing else is encoded. */
export function updateVideo(slug: string, onProgress: (progress: Progress) => void = () => {}): Promise<{ project: ShotsProject; made: number; ms: number }> {
  return hold(path.join(workDir(slug), 'video.lock'), 15_000, async () => {
    const started = Date.now();
    const project = loadShots(slug);
    fs.mkdirSync(partsDir(slug), { recursive: true });
    fs.mkdirSync(dirs.out, { recursive: true });
    if (!videoState(project).behind) return { project, made: 0, ms: 0 };
    const parts = partsOf(project);
    const missing = [...new Map(parts.filter((part) => !fs.existsSync(part.file)).map((part) => [part.key, part])).values()];
    let done = 0;
    const report = (joining = false): void => onProgress({ done, total: missing.length, joining });
    report();
    const queue = [...missing];
    const worker = async (): Promise<void> => {
      for (let part = queue.shift(); part; part = queue.shift()) {
        await makePart(project, part);
        done += 1;
        report();
      }
    };
    const [sound] = await Promise.all([makeSound(project), worker(), worker(), worker()]);
    report(true);
    const list = path.join(partsDir(slug), 'join.txt');
    fs.writeFileSync(list, `ffconcat version 1.0\n${parts.map((part) => `file ${path.basename(part.file)}\nduration ${(part.shot.frames / project.fps).toFixed(6)}`).join('\n')}\n`, 'utf8');
    const partial = path.join(dirs.out, `${slug}.${process.pid}.partial.mp4`);
    try {
      await ffmpeg(['-f', 'concat', '-safe', '0', '-i', list, ...(sound === null ? [] : ['-i', sound]), '-map', '0:v', ...(sound === null ? [] : ['-map', '1:a']), '-c', 'copy', '-movflags', '+faststart', partial]);
      await swapIn(partial, shotsVideo(slug));
    } finally {
      fs.rmSync(partial, { force: true });
    }
    writeJsonAtomic(madeFile(slug), { key: videoKey(project) });
    tidy(slug, new Set([...parts.map((part) => path.basename(part.file)), ...(sound === null ? [] : [path.basename(sound)])]));
    const ms = Date.now() - started;
    log.info(`shots: ${missing.length} of ${parts.length} made, video joined, ${(ms / 1000).toFixed(1)}s`);
    return { project, made: missing.length, ms };
  });
}

/**
 * Windows will not replace a file that a browser is still reading, but it will let the old one be renamed out of
 * the way: whoever is reading it carries on, and the name is free for the new video.
 */
async function swapIn(from: string, to: string): Promise<void> {
  const old = `${to.slice(0, -4)}.${process.pid}.old.mp4`;
  for (let tries = 0; ; tries++) {
    try {
      fs.rmSync(old, { force: true });
      if (fs.existsSync(to)) fs.renameSync(to, old);
      fs.renameSync(from, to);
      break;
    } catch (error) {
      if (!fs.existsSync(to) && fs.existsSync(old)) fs.renameSync(old, to);
      if (tries >= 20) throw error;
      await pause(150);
    }
  }
  try {
    fs.rmSync(old, { force: true });
  } catch {
    // Still being read: the next update clears it.
  }
}

/** Pieces nothing has used for a week. Until then an undo finds them ready. */
function tidy(slug: string, used: ReadonlySet<string>): void {
  const old = Date.now() - 7 * 86_400_000;
  for (const name of fs.readdirSync(partsDir(slug))) {
    if (!/\.(mp4|m4a)$/.test(name) || used.has(name)) continue;
    const file = path.join(partsDir(slug), name);
    if (fs.statSync(file).mtimeMs < old) fs.rmSync(file, { force: true });
  }
}

/** A picture of one version of a shot, for choosing between them. */
export async function takePicture(slug: string, which: string, takeId: string): Promise<string> {
  const project = loadShots(slug);
  const shot = findShot(project, which);
  const take = shot.takes.find((each) => each.id === takeId);
  if (!take) throw new ShotsError('that version is not there');
  const file = path.join(partsDir(slug), `${hash([take.file, take.from, shot.frames])}.jpg`);
  if (!fs.existsSync(file)) {
    fs.mkdirSync(partsDir(slug), { recursive: true });
    const middle = (take.from + Math.floor(Math.min(take.frames, shot.frames) * 0.6)) / project.fps;
    await ffmpeg([...(take.still ? [] : ['-ss', middle.toFixed(3)]), '-i', mediaPath(slug, take.file), '-frames:v', '1', '-vf', 'scale=480:-2', '-q:v', '4', file]);
  }
  return file;
}

/** The captions as a file, for uploading beside the video. */
export function captionsFile(project: ShotsProject): string {
  const time = (ms: number): string => {
    const at = Math.round(ms);
    const two = (value: number): string => String(value).padStart(2, '0');
    return `${two(Math.floor(at / 3_600_000))}:${two(Math.floor(at / 60_000) % 60)}:${two(Math.floor(at / 1000) % 60)},${String(at % 1000).padStart(3, '0')}`;
  };
  return project.captions.map((each, i) => `${i + 1}\n${time(each.startMs)} --> ${time(each.endMs)}\n${each.text}\n`).join('\n');
}

/* ------------------------------------------------------------------- Claude */

/** What Claude is told, so the shot it makes fits the hole it goes in. */
export function claudePrompt(project: ShotsProject, shot: Shot, wish: string): string {
  const number = project.shots.indexOf(shot) + 1;
  const start = startsOf(project)[number - 1]! / project.fps;
  const clock = (seconds: number): string => `${Math.floor(seconds / 60)}:${(seconds % 60).toFixed(1).padStart(4, '0')}`;
  return [
    `Change one shot of my video "${project.title}" in this BreezeMatic project: shot ${number}, "${shot.name}", from ${clock(start)} to ${clock(start + shot.frames / project.fps)}.`,
    `What I want: ${wish}`,
    `Run \`pnpm cli shots show ${project.slug} ${number}\` first. It says what is spoken there, how the shot was made and where its film is.`,
    `Make a new clip of exactly ${shot.frames} frames at ${project.fps} fps, ${project.width}x${project.height}, without captions or sound: the editor adds both. Look at its frames yourself before you put it in.`,
    `Then run \`pnpm cli shots put ${project.slug} ${number} <the clip> --note "<what changed, in a few words>"\`. It joins the video again by itself. Leave every other shot as it is. docs/SHOTS.md has the rest.`,
  ].join('\n\n');
}

/* ----------------------------------------------------------------- the lanes */

const PEAKS_PER_SECOND = 25;
/** How loud the voice and the music are along the video, for drawing them: 0 to 1, twenty-five a second. */
export async function soundPeaks(project: ShotsProject): Promise<{ perSecond: number; voice: number[]; music: number[] }> {
  const read = async (name: string | null): Promise<number[]> => {
    if (name === null) return [];
    const file = path.join(partsDir(project.slug), `${path.parse(name).name}.peaks.json`);
    if (fs.existsSync(file)) return readJson(file) as number[];
    fs.mkdirSync(partsDir(project.slug), { recursive: true });
    const rate = 8_000;
    const raw = path.join(partsDir(project.slug), `${path.parse(name).name}.${process.pid}.raw`);
    try {
      await ffmpeg(['-i', mediaPath(project.slug, name), '-ac', '1', '-ar', String(rate), '-f', 's16le', raw]);
      const bytes = fs.readFileSync(raw);
      const step = (rate / PEAKS_PER_SECOND) * 2;
      const peaks: number[] = [];
      for (let at = 0; at + step <= bytes.length; at += step) {
        let most = 0;
        for (let i = at; i < at + step; i += 2) most = Math.max(most, Math.abs(bytes.readInt16LE(i)));
        peaks.push(Math.round((most / 32_768) * 1000) / 1000);
      }
      writeJsonAtomic(file, peaks);
      return peaks;
    } finally {
      fs.rmSync(raw, { force: true });
    }
  };
  const [voice, music] = await Promise.all([read(project.audio.voice ?? (project.audio.music === null ? project.audio.mix : null)), read(project.audio.music)]);
  return { perSecond: PEAKS_PER_SECOND, voice, music };
}
