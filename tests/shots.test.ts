import { describe, expect, it } from 'vitest';
import { captionsFile, claudePrompt, durationMs, editsSchema, findShot, ShotsError, startsOf, type ShotsProject } from '../src/stages/shots.js';

const shot = (id: string, name: string, frames: number): ShotsProject['shots'][number] => ({
  id, name, frames, take: `${id}-first`, made: '', ask: null,
  takes: [{ id: `${id}-first`, file: 'a.mp4', still: false, from: 0, frames, by: 'start', note: '', at: 0 }],
});
const project: ShotsProject = {
  version: 1, slug: 'test', title: 'Test', fps: 60, width: 1920, height: 1080,
  shots: [shot('s01', 'One', 90), shot('s02', 'Two', 219), shot('s03', 'Three', 60)],
  captions: [{ text: 'Hello', startMs: 1260, endMs: 3_661_005 }],
  captionScale: 1, captionsOn: true,
  audio: { voice: null, music: null, mix: null, voiceDb: 0, musicDb: 0 },
};

describe('shots', () => {
  it('puts the shots end to end', () => {
    expect(startsOf(project)).toEqual([0, 90, 309]);
    expect(durationMs(project)).toBe(6150);
  });
  it('finds a shot by its number or its id', () => {
    expect(findShot(project, '2').name).toBe('Two');
    expect(findShot(project, 's03').name).toBe('Three');
    expect(() => findShot(project, '0')).toThrow(ShotsError);
    expect(() => findShot(project, '4')).toThrow('this video has 3');
  });
  it('writes captions as a subtitle file', () => {
    expect(captionsFile(project)).toBe('1\n00:00:01,260 --> 01:01:01,005\nHello\n');
  });
  it('tells Claude the exact length and which shot to replace', () => {
    const words = claudePrompt(project, project.shots[1]!, 'Slower');
    expect(words).toContain('exactly 219 frames at 60 fps, 1920x1080');
    expect(words).toContain('pnpm cli shots put test 2');
    expect(words).toContain('Slower');
  });
  it('refuses levels and sizes the editor does not offer', () => {
    expect(editsSchema.safeParse({ musicDb: 500 }).success).toBe(false);
    expect(editsSchema.safeParse({ captionScale: 40 }).success).toBe(false);
    expect(editsSchema.safeParse({ musicDb: -6 }).success).toBe(true);
  });
});
