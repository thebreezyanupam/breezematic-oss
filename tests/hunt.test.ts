import sharp from 'sharp';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { waitFor } from '../src/polite.js';
import { steadyStretch } from '../src/stages/archiveclip.js';
import { huntPictures, lend, place } from '../src/stages/picturehunt.js';
import type { Candidate } from '../src/stages/picturematch.js';
import type { ModelRequest } from '../src/providers/model.js';

const asked: ModelRequest[] = [];
const answers: ((request: ModelRequest) => unknown)[] = [];
vi.mock('../src/providers/model.js', () => ({
  generate: async (request: ModelRequest) => {
    asked.push(request);
    return { text: JSON.stringify(answers.shift()!(request)), model: 'm', inputTokens: 0, outputTokens: 0 };
  },
}));
vi.mock('../src/providers/clip.js', () => ({ clip: async () => ({ text: async (all: string[]) => all.map(() => [1, 0]) }), similarity: () => 0.5, CLIP_MODEL: 'none' }));
vi.mock('../src/cache.js', () => ({ cache: { json: async (_kind: string, _key: unknown, make: () => Promise<unknown>) => ({ value: await make(), hit: false }) } }));

const photo = (name: string, film = false): Candidate => ({
  file: '', title: `${name}.jpg`, author: 'a', licence: 'CC0', source: 's', thumb: `https://x/${name}`,
  ...(film ? { clip: { url: 'u', durationSec: 20, height: 720, atSec: 10 } } : {}),
});
const line = (n: number, search: number[]) => ({ line: n, see: `thing ${n}`, search, old: false });
/** A picture's number in the last row that offers it: every row may offer anything that was found. */
const numberOf = (request: ModelRequest, name: string): number => Number([...request.prompt.matchAll(new RegExp(`(\\d+) \\(${name}\\)`, 'g'))].at(-1)![1]);
const firstOf = (request: ModelRequest, name: string): number => Number(new RegExp(`(\\d+) \\(${name}\\)`).exec(request.prompt)![1]);

describe('huntPictures', () => {
  beforeEach(() => { asked.length = 0; answers.length = 0; });
  const run = async (library: Record<string, Candidate[]>, beatTexts: string[]) => {
    const tile = await sharp({ create: { width: 40, height: 30, channels: 3, background: '#888' } }).jpeg().toBuffer();
    return await huntPictures({
      topic: 'Bees', script: beatTexts.join(' '), beatTexts, clips: true,
      searchFor: async (query) => library[query] ?? [], thumbnail: async () => tile, vector: async () => [1, 0],
    });
  };

  it('shows the model what was found and keeps what it chose for each line', async () => {
    answers.push(
      () => ({ searches: ['comb', 'hive'], lines: [line(1, [1]), line(2, [2])] }),
      (request) => ({ lines: [{ line: 1, best: [{ number: firstOf(request, 'comb2'), score: 9 }], again: '' }, { line: 2, best: [{ number: numberOf(request, 'hive1'), score: 8 }], again: '' }] }),
    );
    const { lines } = await run({ comb: [photo('comb1'), photo('comb2')], hive: [photo('hive1', true)] }, ['On the comb.', 'In the hive.']);
    expect(lines.map((each) => each.map((pick) => pick.candidate.title))).toEqual([['comb2.jpg'], ['hive1.jpg']]);
    expect(asked[1]!.images).toHaveLength(1);
    expect((await sharp(asked[1]!.images![0]!.bytes).metadata()).width).toBe(1800);
  });

  it('ignores a number that belongs to another line, and searches once more when nothing is right', async () => {
    answers.push(
      () => ({ searches: ['comb', 'hive'], lines: [line(1, [1]), line(2, [2])] }),
      (request) => ({ lines: [{ line: 1, best: [{ number: numberOf(request, 'hive1'), score: 10 }], again: 'honey bee comb' }, { line: 2, best: [{ number: numberOf(request, 'hive1'), score: 8 }], again: '' }] }),
      (request) => ({ lines: [{ line: 1, best: [{ number: numberOf(request, 'better'), score: 9 }], again: '' }] }),
    );
    const { lines } = await run({ comb: [photo('comb1')], hive: [photo('hive1')], 'honey bee comb': [photo('better')] }, ['On the comb.', 'In the hive.']);
    expect(lines[0]!.map((pick) => pick.candidate.title)).toEqual(['better.jpg']);
    expect(asked).toHaveLength(3);
  });
});

describe('place', () => {
  it('gives a picture to the line it suits best and finds the other line its second choice', () => {
    expect(place([[{ id: 'a', score: 7 }, { id: 'b', score: 6 }], [{ id: 'a', score: 9 }]])).toEqual(['b', 'a']);
  });
  it('leaves a line empty rather than repeat the picture beside it or use a wrong one', () => {
    expect(place([[{ id: 'a', score: 9 }], [{ id: 'a', score: 8 }, { id: 'c', score: 3 }], [{ id: 'a', score: 7 }]])).toEqual(['a', null, 'a']);
  });
});

describe('lend', () => {
  it('breaks up a long run of empty lines with a picture that was right elsewhere', () => {
    expect(lend(['a', null, null, null, 'b'], [[{ id: 'a', score: 9 }], [], [], [], [{ id: 'b', score: 8 }]])).toEqual(['a', null, null, 'a', 'b']);
  });
  it('leaves single gaps alone and never lends a doubtful picture', () => {
    expect(lend(['a', null, 'b'], [[{ id: 'a', score: 9 }], [], [{ id: 'b', score: 9 }]])).toEqual(['a', null, 'b']);
    expect(lend(['a', null, null], [[{ id: 'a', score: 5 }], [], []])).toEqual(['a', null, null]);
  });
});

describe('steadyStretch', () => {
  it('stays inside the shot the still came from', () => {
    const start = steadyStretch([4, 9], 14, 3, 6)!;
    expect(start).toBeGreaterThan(4);
    expect(start + 3).toBeLessThan(9);
  });
  it('takes another shot when that one is too short, and none when all are', () => {
    expect(steadyStretch([4, 6], 14, 3, 5)).toBeGreaterThan(6);
    expect(steadyStretch([2, 4, 6], 8, 3, 5)).toBeNull();
  });
});

describe('waitFor', () => {
  it('lets ten through in a minute and holds the eleventh until the first is old enough', () => {
    const times = Array.from({ length: 10 }, (_, i) => i * 1000);
    expect(waitFor(times.slice(0, 9), 9_500)).toBe(0);
    expect(waitFor(times, 10_000)).toBe(51_000);
  });
});
