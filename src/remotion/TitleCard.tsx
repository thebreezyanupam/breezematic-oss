import { AbsoluteFill, interpolate, useCurrentFrame, useVideoConfig } from 'remotion';
import type { BeatSheet } from '../schema.js';
import { ACCENT_FONT_FAMILY, DISPLAY_FONT_FAMILY, FONT_FAMILY, HAND_FONT_FAMILY, SERIF_FONT_FAMILY } from './font.js';

/** How long the opening title stays up. Long enough to read twice, gone before it is in the way. */
export const TITLE_MS = 3_200;

type Dress = { family: string; weight: number; upper: boolean; ink: string; card: string | null; tilt: number; tracking: string; top: number; size: number };
const PLAIN: Dress = { family: DISPLAY_FONT_FAMILY, weight: 800, upper: true, ink: '#ffffff', card: null, tilt: 0, tracking: '-0.03em', top: 210, size: 108 };
const DRESS: Partial<Record<BeatSheet['meta']['mode'], Dress>> = {
  documentary: { ...PLAIN, card: '#0b0b0d', top: 110, size: 78 },
  whiteboard: { family: HAND_FONT_FAMILY, weight: 700, upper: false, ink: '#1d1d1f', card: '#ffe27a', tilt: -1.6, tracking: '0', top: 170, size: 124 },
  painted: { family: HAND_FONT_FAMILY, weight: 700, upper: false, ink: '#1f1a17', card: '#fbf6ea', tilt: -1, tracking: '0', top: 170, size: 124 },
  storybook: { family: ACCENT_FONT_FAMILY, weight: 400, upper: false, ink: '#1c1714', card: '#fdf8ee', tilt: 0, tracking: '-0.01em', top: 190, size: 108 },
};

const sizeFor = (title: string, most: number, least: number): number => Math.max(least, Math.min(most, most * Math.sqrt(22 / Math.max(22, title.length))));

/**
 * The title of a short, when it has one.
 *
 * The archive look has an empty band above its frame, so the title lives there
 * for the whole video. Everywhere else it opens the video and gets out of the
 * way. The documentary drops its own title in full, and only needs this one
 * when there was no room in the script for the drop.
 */
export const TitleCard: React.FC<{ sheet: BeatSheet; fontFamily: string }> = ({ sheet, fontFamily }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const { title, mode } = sheet.meta;
  if (title === '' || (mode === 'documentary' && (sheet.reel?.drop ?? null) !== null)) return null;
  // A title in another script needs the face that has its letters.
  const family = (own: string): string => (fontFamily === FONT_FAMILY ? own : fontFamily);

  if (mode === 'archive') {
    return (
      <div style={{ position: 'absolute', left: 70, right: 70, top: 190, height: 400, display: 'flex', alignItems: 'center', justifyContent: 'center', opacity: interpolate(frame, [0, 10], [0, 1], { extrapolateRight: 'clamp' }) }}>
        <div style={{ fontFamily: family(SERIF_FONT_FAMILY), fontWeight: 900, fontSize: sizeFor(title, 96, 54), lineHeight: 1.06, color: '#f6ecd9', textAlign: 'center', textWrap: 'balance' }}>{title}</div>
      </div>
    );
  }

  const last = (TITLE_MS / 1000) * fps;
  if (frame >= last) return null;
  const dress = DRESS[mode] ?? PLAIN;
  const arrive = interpolate(frame, [0, 9], [0, 1], { extrapolateRight: 'clamp', easing: (t) => 1 - (1 - t) ** 3 });
  const leave = interpolate(frame, [last - 9, last], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
  return (
    <AbsoluteFill style={{ pointerEvents: 'none' }}>
      <div style={{ position: 'absolute', left: 80, right: 80, top: dress.top, display: 'flex', justifyContent: 'center', opacity: arrive * (1 - leave), transform: `translateY(${(1 - arrive) * -50 - leave * 40}px) rotate(${dress.tilt}deg)` }}>
        <div
          style={{
            fontFamily: family(dress.family), fontWeight: dress.weight, fontSize: sizeFor(title, dress.size, 54), lineHeight: 1.04, letterSpacing: dress.tracking, color: dress.ink, textAlign: 'center', textWrap: 'balance',
            textTransform: dress.upper ? 'uppercase' : 'none',
            ...(dress.card === null ? { textShadow: '0 4px 30px rgba(0,0,0,0.85), 0 0 8px rgba(0,0,0,0.6)' } : { background: dress.card, padding: '26px 48px 30px', borderRadius: 10, boxShadow: '0 18px 44px rgba(0,0,0,0.26)' }),
          }}
        >
          {title}
        </div>
      </div>
    </AbsoluteFill>
  );
};
