import { describe, expect, it, vi } from 'vitest';
import type { Beat } from '../src/schema.js';
import { OVERLAP, framings, leanFrom, zoomAt } from '../src/remotion/reel/camera.js';

// The fonts are put on the page as it loads, and there is no page here.
vi.mock('../src/remotion/font.js', () => ({ FONT_FAMILY: 'a', MONO_FONT_FAMILY: 'a', DISPLAY_FONT_FAMILY: 'a', ACCENT_FONT_FAMILY: 'a', LABEL_FONT_FAMILY: 'a', SERIF_FONT_FAMILY: 'a', HAND_FONT_FAMILY: 'a' }));

const beat = (file: string, startMs: number, accentMs: number | null, tint = 'red'): Beat =>
  ({
    startMs, endMs: startMs + 2000, background: { image: { file } },
    shot: { move: 'photo', cutout: null, subject: null, tint, lines: accentMs === null ? [] : [{ accent: 0, words: [{ startMs: accentMs }] }] },
  }) as unknown as Beat;

describe('the reel camera', () => {
  it('only ever moves in, and never by a visible step', () => {
    const lean = leanFrom(beat('a', 0, 600), beat('a', 0, 600).shot!, 60);
    expect(lean).toBe(18);
    for (let frame = 1; frame <= 60; frame++) {
      const step = zoomAt(frame, 1.06, lean) - zoomAt(frame - 1, 1.06, lean);
      expect(step).toBeGreaterThan(0);
      expect(step).toBeLessThan(0.01);
    }
  });

  it('carries on from where it was when the next shot is the same picture', () => {
    const beats = [beat('a', 0, 600), beat('a', 2000, null, 'blue'), beat('b', 4000, null)];
    const [first, second, third] = framings(beats, [60, 60, 60]);
    expect(second!.start).toBeCloseTo(zoomAt(60, first!.start, leanFrom(beats[0]!, beats[0]!.shot!, 60)));
    expect(second).toMatchObject({ played: 60, tint: 'red' });
    expect(third).toMatchObject({ played: 0, start: first!.start });
  });

  it('does not start a lean the shot has no time to finish', () => {
    expect(leanFrom(beat('a', 0, 1700), beat('a', 0, 1700).shot!, 60)).toBeNull();
  });

  it('keeps the old shot moving under a slide or a dissolve only', () => {
    expect(Object.entries(OVERLAP).filter(([, frames]) => frames > 0).map(([name]) => name).sort()).toEqual(['dissolve', 'slide']);
  });
});
