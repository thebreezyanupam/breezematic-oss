import { REEL } from '../../reel.js';
import { SERIF_FONT_FAMILY } from '../font.js';

/**
 * The archive look is shot widescreen and sits in the middle of the tall
 * frame, so everything in it is laid out on a 1600 by 900 stage.
 */
export const STAGE = { width: 1600, height: 900, scale: 1080 / 1600, top: (1920 - 900 * (1080 / 1600)) / 2 } as const;

export const ARCHIVE = { paper: '#dfe9e8', ink: '#0d0e10', red: '#d6222a', charcoal: '#0b0b0d', cream: '#f6ecd9', black: REEL.black } as const;

export const clamp = (value: number, from = 0, to = 1): number => Math.min(to, Math.max(from, value));
/** Fast, then settling: everything here arrives like something with weight. */
export const settle = (value: number): number => 1 - (1 - clamp(value)) ** 4;

/** A pendulum let go at its widest, losing a little to the air each way. */
export const swing = (seconds: number, reach: number, speed = 11.5, loss = 4.6): number =>
  seconds < 0 ? 0 : reach * Math.exp(-loss * seconds) * Math.cos(speed * seconds);

export type Face = { css: string; family: string; weight: number; italic: boolean; size: number; tracking: number };

/** The word that matters is set in heavy capitals, the rest in a quiet italic. */
export function faceOf(key: boolean, size: number, latin: string | null): Face {
  const family = latin ?? SERIF_FONT_FAMILY;
  // A script with no italics or capitals keeps its own letters and changes weight alone.
  const weight = latin === null ? (key ? 900 : 400) : key ? 700 : 400;
  const italic = !key && latin === null;
  const px = size * (key ? 1.2 : 1.24);
  return { css: `${italic ? 'italic ' : ''}${weight} ${px}px ${family}`, family, weight, italic, size: px, tracking: key ? px * 0.025 : 0 };
}

let measurer: CanvasRenderingContext2D | null = null;
export function measure(text: string, face: Face): number {
  measurer ??= document.createElement('canvas').getContext('2d');
  if (measurer === null) return text.length * face.size * 0.55;
  measurer.font = face.css;
  return measurer.measureText(text).width + face.tracking * text.length;
}
