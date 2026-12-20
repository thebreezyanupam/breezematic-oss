import { describe, expect, it } from 'vitest';
import type { BeatImage, BeatSheet } from '../src/schema.js';
import { captionOf, heroOf, tailOf } from '../src/stages/archiveplan.js';
import { GAP_MS, archiveHits, archiveMusicGain, archiveSounds } from '../src/stages/archivesound.js';

const words = (line: string): string[] => line.split(' ');
const image = (title: string, source = 'https://commons.wikimedia.org/wiki/File:x.jpg'): BeatImage => ({ title, source }) as unknown as BeatImage;

describe('heroOf', () => {
  it('takes a number before any word', () => {
    expect(heroOf(words('The wave stood 25 feet high.'), new Map())).toEqual({ text: '25', from: 3, to: 3 });
  });
  it('otherwise takes the word the line lands on, without its punctuation', () => {
    expect(heroOf(words('They did not fix the tank.'), new Map())).toEqual({ text: 'TANK', from: 5, to: 5 });
  });
  it('finds nothing in a line of small words', () => {
    expect(heroOf(words('and it was the'), new Map())).toBeNull();
  });
});

describe('tailOf', () => {
  it('hangs the last word, with the one before it when the last is small', () => {
    expect(tailOf(words('Nobody saw the bomb.'))).toBe(3);
    expect(tailOf(words('Everyone had seen it.'))).toBe(2);
  });
});

describe('captionOf', () => {
  it('uses a title that reads like one', () => {
    expect(captionOf(image('Boston_Back_Bay_reflection.jpg'))).toBe('BOSTON BACK BAY REFLECTION');
  });
  it('leaves out camera file names and pictures with no page', () => {
    expect(captionOf(image('DSC 20220113.jpg'))).toBe('');
    expect(captionOf(image('Boston Back Bay reflection', 'mine.jpg'))).toBe('');
    expect(captionOf(null)).toBe('');
  });
});

const shot = (move: string, text: string, atMs: number | null) => ({ move, text, atMs, hud: false, label: '', lines: [] });
const sheet = {
  meta: { seed: 5, durationMs: 9_000 },
  beats: [
    { id: 'b1', startMs: 0, endMs: 2_000, shot: shot('set', 'OPEN', 400) },
    { id: 'b2', startMs: 2_000, endMs: 4_000, shot: shot('copy', '', null) },
    { id: 'b3', startMs: 4_000, endMs: 6_000, shot: shot('slab', 'JOKE', 5_000) },
    { id: 'b4', startMs: 6_000, endMs: 9_000, shot: shot('hang', 'seen it?', 7_000) },
  ],
} as unknown as BeatSheet;

describe('the archive sound', () => {
  it('hits only where a huge word lands', () => {
    expect(archiveHits(sheet).map((hit) => hit.atMs)).toEqual([400, 5_000, 7_000]);
  });
  it('makes the same sounds every time, none before the video', () => {
    const sounds = archiveSounds(sheet);
    expect(sounds.every((sound) => sound.atMs >= 0 && sound.samples.length > 0)).toBe(true);
    expect(archiveSounds(sheet)[0]!.samples).toEqual(sounds[0]!.samples);
  });
  it('keeps its hits well apart when only the big moments are wanted', () => {
    const big = archiveSounds({ ...sheet, meta: { ...sheet.meta, sfxAmount: 'big' } } as BeatSheet);
    const booms = (sounds: typeof big) => sounds.filter((sound) => sound.db === -6).map((sound) => sound.atMs);
    expect(booms(archiveSounds(sheet))).toEqual([400, 5_000, 7_000]);
    expect(booms(big)).toEqual([400]);
  });
  it('holds the music down in the gap and lets it back on the hit', () => {
    const gain = archiveMusicGain(sheet, 9_000);
    expect(gain(5_000 - GAP_MS / 2)).toBeLessThan(gain(5_000) * 0.3);
    expect(gain(5_000)).toBeGreaterThan(0);
  });
});
