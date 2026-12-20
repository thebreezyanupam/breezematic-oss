import { cache } from '../cache.js';
import { rngFor } from '../rng.js';
import { SFX_CUES, type SfxCue } from '../schema.js';
import { SFX_LEAD_MS } from '../config.js';
import type { SfxLibrary } from '../sfx.js';
import { decay, hiss, join, make, tone, writeStereo } from './reelsound.js';

/**
 * The four cues, made here, for a computer with no samples of its own.
 *
 * A fresh copy of the app has an empty sound-effects folder, and a switch that
 * turns on silence is worse than no switch. Three of each, so a cue that fires
 * on every cut does not repeat itself. Samples in assets/sfx still win.
 */
const VERSION = 1;
const VARIANTS = 3;

/** Each is loudest where the cue says the moment is: at its lead, or at once. */
const MADE: Record<SfxCue, (variant: number) => Float32Array> = {
  whoosh: (variant) => {
    const rng = rngFor(variant, 'made-whoosh');
    const ms = SFX_LEAD_MS.whoosh + 160;
    const peak = SFX_LEAD_MS.whoosh / ms;
    return hiss(ms, rng, () => 260 + variant * 120, (p) => 900 + (3_600 + variant * 700) * Math.min(1, p / peak), (p) => (p < peak ? (p / peak) ** 2.2 : ((1 - p) / (1 - peak)) ** 2) * 1.6);
  },
  impact: (variant) => join([0, tone(62 + variant * 9, 260, 7)], [0, hiss(60, rngFor(variant, 'made-impact'), () => 120, () => 1_500, decay(7))]),
  riser: (variant) => {
    const ms = SFX_LEAD_MS.riser;
    const rng = rngFor(variant, 'made-riser');
    const air = hiss(ms, rng, (p) => 200 + 500 * p, (p) => 700 + 5_000 * p * p, (p) => p ** 2.2 * Math.min(1, (1 - p) * 40));
    const note = make(ms, (t, p) => Math.sin(2 * Math.PI * (70 + variant * 8 + 60 * p) * t) * p ** 1.8 * Math.min(1, (1 - p) * 40) * 0.5);
    return air.map((value, i) => value + note[i]!);
  },
  click: (variant) => join([0, hiss(16, rngFor(variant, 'made-click'), () => 1_400 + variant * 300, () => 6_000, decay(6))], [0, tone(1_250 + variant * 160, 26, 9)]),
};

export async function withMadeSounds(library: SfxLibrary, needed: readonly SfxCue[]): Promise<SfxLibrary> {
  const samples = { ...library.samples };
  for (const cue of SFX_CUES) {
    if (samples[cue].length > 0 || !needed.includes(cue)) continue;
    samples[cue] = await Promise.all(Array.from({ length: VARIANTS }, async (_, variant) => {
      const { path } = await cache.file('sfx-made', { v: VERSION, cue, variant }, '.wav', async (destination) => {
        const sound = MADE[cue](variant);
        const loudest = sound.reduce((most, value) => Math.max(most, Math.abs(value)), 0.001);
        const even = sound.map((value) => (value / loudest) * 0.8);
        writeStereo(destination, [even, even]);
      });
      return path;
    }));
  }
  return { ...library, samples };
}
