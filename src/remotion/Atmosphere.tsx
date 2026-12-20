import { AbsoluteFill } from 'remotion';
import type { BeatSheet, EffectName } from '../schema.js';
import { ShaderField } from './effects/ShaderField.js';

type Wash = { base: string; colours: readonly string[]; blend: 'screen' | 'multiply'; most: number };

/**
 * On a dark look the field adds light, so its ground is black. On paper it
 * takes light away, so its ground is white. Either way, where the field is
 * empty the picture underneath is untouched.
 */
const WASH: Partial<Record<BeatSheet['meta']['mode'], Wash>> = {
  documentary: { base: '#000000', colours: ['#ff5a6e', '#5aa8ff', '#ffc46b'], blend: 'screen', most: 0.95 },
  archive: { base: '#000000', colours: ['#ffb45a', '#e8605a', '#7fc0d0'], blend: 'screen', most: 0.9 },
  painted: { base: '#ffffff', colours: ['#f0b48c', '#9cc4d6', '#d6a3c0'], blend: 'multiply', most: 0.8 },
};

/** The dead channel is nearly white all over, so it needs far less to be seen. */
const STATIC = 0.3;

/** A moving field laid over a whole video: clouds, a gradient, static and the rest. */
export const Atmosphere: React.FC<{ sheet: BeatSheet }> = ({ sheet }) => {
  const { mode, effect, effectStrength, seed } = sheet.meta;
  const wash = WASH[mode];
  if (effectStrength === 0 || wash === undefined) return null;
  const blend = effect === 'static' && wash.blend === 'multiply' ? 'soft-light' : wash.blend;
  return (
    <AbsoluteFill style={{ opacity: effectStrength * wash.most * (effect === 'static' ? (blend === 'screen' ? STATIC : 1) : 1), mixBlendMode: blend, pointerEvents: 'none' }}>
      <ShaderField effect={effect satisfies EffectName} base={wash.base} colours={wash.colours} seed={seed % 1000} />
    </AbsoluteFill>
  );
};
