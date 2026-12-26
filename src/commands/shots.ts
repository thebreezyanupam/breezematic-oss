import path from 'node:path';
import { env } from '../config.js';
import { out } from '../log.js';
import { ROOT } from '../config.js';
import { table } from '../report.js';
import {
  addTake,
  chosen,
  createShots,
  findShot,
  loadShots,
  mediaPath,
  shotsVideo,
  startsOf,
  updateVideo,
  type ShotsProject,
} from '../stages/shots.js';

/** The shots of a video, from the command line. This is how Claude puts its film into the editor. */

const clock = (seconds: number): string => `${Math.floor(seconds / 60)}:${(seconds % 60).toFixed(2).padStart(5, '0')}`;
const editor = (slug: string): string => `http://localhost:${env.BREEZEMATIC_APP_PORT}/editor?slug=${slug}`;

async function join(slug: string): Promise<void> {
  const { made, ms } = await updateVideo(slug, ({ done, total, joining }) => { if (joining) out(`${done} of ${total} shots made, joining`); });
  out(`video       ${path.relative(ROOT, shotsVideo(slug))} (${made} made again, ${(ms / 1000).toFixed(1)}s)`);
  out(`editor      ${editor(slug)}`);
}

export async function shotsNewCommand(slug: string, manifest: string): Promise<number> {
  const project = await createShots(slug, path.resolve(manifest));
  out(`${project.shots.length} shots copied into work/${slug}`);
  await join(slug);
  return 0;
}

export function shotsListCommand(slug: string): number {
  const project = loadShots(slug);
  const starts = startsOf(project);
  out(`${project.title}, ${project.width}x${project.height} at ${project.fps} fps`);
  out(table(['shot', 'name', 'starts', 'frames', 'versions', 'asked for'], project.shots.map((shot, i) => [
    String(i + 1), shot.name, clock(starts[i]! / project.fps), String(shot.frames), String(shot.takes.length), shot.ask?.text ?? '',
  ])));
  return 0;
}

const spoken = (project: ShotsProject, from: number, to: number): string[] =>
  project.captions.filter((each) => each.endMs / 1000 > from && each.startMs / 1000 < to).map((each) => `  ${clock(each.startMs / 1000)}  ${each.text}`);

export function shotsShowCommand(slug: string, which: string): number {
  const project = loadShots(slug);
  const shot = findShot(project, which);
  const i = project.shots.indexOf(shot);
  const from = startsOf(project)[i]! / project.fps;
  const to = from + shot.frames / project.fps;
  const take = chosen(shot);
  out(`shot        ${i + 1} of ${project.shots.length}, ${shot.name}`);
  out(`time        ${clock(from)} to ${clock(to)}`);
  out(`needs       exactly ${shot.frames} frames at ${project.fps} fps, ${project.width}x${project.height}, no captions, no sound`);
  out(`film now    ${mediaPath(slug, take.file)}${take.still ? '' : `, frames ${take.from} to ${take.from + shot.frames - 1}`}`);
  if (shot.ask) out(`asked for   ${shot.ask.text}`);
  if (shot.made) out(`how it was made\n  ${shot.made.replaceAll('\n', '\n  ')}`);
  out(`versions\n${shot.takes.map((each, n) => `  ${n + 1}  ${each.note || 'first version'}${each.id === take.id ? ' (in use)' : ''}`).join('\n')}`);
  const words = spoken(project, from, to);
  if (words.length) out(`spoken here\n${words.join('\n')}`);
  return 0;
}

export async function shotsPutCommand(slug: string, which: string, file: string, options: { note?: string; made?: string; from?: number }): Promise<number> {
  const { shot, take } = await addTake(slug, which, path.resolve(file), { by: 'claude', ...options });
  if (!take.still && take.frames < shot.frames) out(`careful: the clip has ${take.frames} frames and the shot is ${shot.frames}, so its last frame is held`);
  await join(slug);
  return 0;
}

export async function shotsExportCommand(slug: string): Promise<number> {
  await join(slug);
  return 0;
}
