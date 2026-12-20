import { describe, expect, it } from 'vitest';
import { clearNotes, addNote, engines, setEngines, takeNotes } from '../src/engines.js';
import { isAccountId, nextAllowance } from '../src/providers/cloudflare.js';
import { estimateRun } from '../src/spend.js';
import { heroOf } from '../src/stages/archiveplan.js';
import { holdHeroes } from '../src/stages/reel.js';
import { expected, type EtaJob } from '../src/app/eta.js';

describe('who does the picture work', () => {
  it('goes back to the usual for whatever was not chosen', () => {
    setEngines({ maker: 'gemini', checker: 'device' });
    expect(engines()).toEqual({ maker: 'gemini', finder: 'ai', checker: 'device' });
    setEngines({});
    expect(engines()).toEqual({ maker: 'auto', finder: 'ai', checker: 'ai' });
  });
  it('says a thing once', () => {
    clearNotes();
    addNote('a'); addNote('a');
    expect(takeNotes()).toEqual(['a']);
  });
});

describe('an account ID', () => {
  it('is 32 letters and digits, and nothing else that starts like a key', () => {
    expect(isAccountId('0123456789abcdef0123456789abcdef')).toBe(true);
    expect(isAccountId('cfk_0123456789abcdef0123456789abcdef')).toBe(false);
    expect(isAccountId(undefined)).toBe(false);
  });
});

describe('what drawing will cost', () => {
  const run = { kind: 'make', mode: 'archive', beats: 20, usdPerImage: 0.003, defaultImages: 6 };
  const pictures = (maker?: string): number => estimateRun({ ...run, ...(maker ? { maker } : {}) }).parts.filter((part) => part.kind === 'pictures').reduce((sum, part) => sum + part.usd, 0);
  it('counts every picture Gemini draws, and nothing for free ones', () => {
    expect(pictures('gemini')).toBeCloseTo(0.78);
    expect(pictures('cloudflare')).toBe(0);
    expect(pictures()).toBe(0);
  });
});

describe('the huge letters', () => {
  const shot = (move: string, text: string, atMs: number | null) => ({ move, text, atMs });
  it('stay for about a second after they land', () => {
    const beats = [{ startMs: 0, endMs: 2_810 }, { startMs: 2_810, endMs: 5_500 }];
    const shots = [shot('set', 'TOUCH', 2_520), shot('copy', '', null)];
    holdHeroes(beats, shots);
    expect(beats[0]!.endMs - shots[0]!.atMs!).toBeGreaterThanOrEqual(1_000);
    expect(beats[1]!.startMs).toBe(beats[0]!.endMs);
  });
  it('never take the next shot\'s own moment, or what already has time', () => {
    const beats = [{ startMs: 0, endMs: 2_000 }, { startMs: 2_000, endMs: 4_000 }];
    const shots = [shot('set', 'ONE', 1_800), shot('slab', 'TWO', 2_300)];
    holdHeroes(beats, shots);
    expect(beats[1]!.startMs).toBeLessThanOrEqual(2_150);
    const calm = [{ startMs: 0, endMs: 3_000 }];
    const early = [shot('set', 'ONE', 1_000)];
    holdHeroes(calm, early);
    expect(early[0]!.atMs).toBe(1_000);
  });
  it('prefer a word with room after it', () => {
    const words = 'The barrier stops any contact'.split(' ');
    expect(heroOf(words, new Map())?.text).toBe('CONTACT');
    expect(heroOf(words, new Map(), (at) => (at === 4 ? 300 : 1_500))?.text).toBe('BARRIER');
  });
});

describe('the estimate', () => {
  it('forgets how slow an older version was', () => {
    const job: EtaJob = { kind: 'make', look: 'archive', engine: 'kokoro', words: 100, writes: false };
    const past = (plan: number) => ({ ...job, steps: { plan } });
    expect(expected(job, [past(640_000), past(780_000), past(75_000)]).get('plan')).toBeCloseTo(75_000);
  });
});

describe('the free allowance', () => {
  it('starts again at the next midnight UTC, at the end of a month too', () => {
    expect(nextAllowance(new Date('2026-12-31T23:59:00Z')).toISOString()).toBe('2027-01-01T00:00:00.000Z');
    expect(nextAllowance(new Date('2026-12-20T00:00:00Z')).toISOString()).toBe('2026-12-21T00:00:00.000Z');
  });
});
